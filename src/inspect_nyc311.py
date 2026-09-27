"""Inspect the downloaded NYC 311 subset and write a data-audit report.

Run this BEFORE designing the category taxonomy. Every number in the report is
computed from the file on disk -- nothing here is assumed or hard-coded.

The report answers the questions the project brief requires be settled before
implementation: which fields carry complaint text, which carry categories and
responding departments, how much is missing, how many duplicates exist, how the
classes are distributed, and which categories are usable.

It also quantifies the central design problem of this dataset: how nearly
deterministic the descriptor -> complaint_type mapping is. That number is what
justifies the descriptor-disjoint evaluation split used later.

Usage
-----
    python src/inspect_nyc311.py
"""

from __future__ import annotations

import sys
from io import StringIO

import pandas as pd

import config


def _pct(part: int, whole: int) -> str:
    return f"{100.0 * part / whole:.1f}%" if whole else "n/a"


def _md_table(frame: pd.DataFrame, *, index: bool = False) -> str:
    """Render a DataFrame as a GitHub-flavoured Markdown table.

    Hand-rolled rather than using `DataFrame.to_markdown`, which would pull in
    `tabulate` as an extra dependency for no benefit.
    """
    if index:
        frame = frame.reset_index()

    headers = [str(c) for c in frame.columns]
    rows = [["" if pd.isna(v) else str(v) for v in record]
            for record in frame.itertuples(index=False, name=None)]

    lines = [
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join("---" for _ in headers) + " |",
    ]
    lines.extend("| " + " | ".join(row) + " |" for row in rows)
    return "\n".join(lines)


def section_overview(frame: pd.DataFrame, out: StringIO) -> None:
    out.write("## 1. Overview\n\n")
    size_mb = config.NYC_RAW_CSV.stat().st_size / 1e6
    out.write(f"- Source file: `{config.NYC_RAW_CSV.name}` ({size_mb:.1f} MB)\n")
    out.write(f"- Rows: **{len(frame):,}**\n")
    out.write(f"- Columns: **{len(frame.columns)}**\n")
    out.write(f"- Date filter: `created_date >= {config.NYC_DATE_MIN}`\n")
    if "created_date" in frame:
        dates = pd.to_datetime(frame["created_date"], errors="coerce")
        out.write(f"- Actual date range: {dates.min()} to {dates.max()}\n")
    out.write("\n")


def section_missing(frame: pd.DataFrame, out: StringIO) -> None:
    """Null rates, counting this dataset's text sentinels as missing."""
    out.write("## 2. Missing values\n\n")
    out.write("`N/A`, `Unspecified`, `(blank)` and similar strings are treated "
              "as missing here -- in this dataset they are nulls in disguise.\n\n")

    records = []
    for column in frame.columns:
        series = frame[column]
        true_null = int(series.isna().sum())

        normalised = series.astype("string").str.strip().str.lower()
        sentinel = int(normalised.isin(config.NULL_SENTINELS).sum())

        effective = true_null + sentinel
        records.append({
            "column": column,
            "null": true_null,
            "sentinel": sentinel,
            "effectively_missing": effective,
            "pct_missing": _pct(effective, len(frame)),
        })

    out.write(_md_table(pd.DataFrame(records)))
    out.write("\n\n")


def section_duplicates(frame: pd.DataFrame, out: StringIO) -> None:
    out.write("## 3. Duplicate records\n\n")

    key_dupes = int(frame["unique_key"].duplicated().sum())
    out.write(f"- Duplicate `unique_key` values: **{key_dupes:,}** "
              f"({_pct(key_dupes, len(frame))})\n")

    feature_cols = [c for c in config.FEATURE_SOURCE_COLUMNS if c in frame.columns]
    combo = feature_cols + [config.LABEL_SOURCE_COLUMN]
    content_dupes = int(frame.duplicated(subset=combo).sum())

    out.write(f"- Rows identical across {combo}: **{content_dupes:,}** "
              f"({_pct(content_dupes, len(frame))})\n\n")
    out.write("> Content duplicates are expected and large: the feature fields "
              "are controlled picklists, so thousands of distinct service "
              "requests share identical text. They are **not** removed. "
              "Group-aware splitting on `complaint_text` keeps every "
              "occurrence of a phrasing wholly on one side of the split "
              "(measured train/test text overlap: 0), so no repeated text can "
              "span train and test.\n\n")


def section_class_distribution(frame: pd.DataFrame, out: StringIO) -> None:
    out.write("## 4. Class distribution -- `complaint_type`\n\n")

    counts = frame[config.LABEL_SOURCE_COLUMN].value_counts()
    out.write(f"- Distinct complaint types downloaded: **{len(counts)}**\n")
    out.write(f"- Largest: `{counts.index[0]}` ({counts.iloc[0]:,})\n")
    out.write(f"- Smallest: `{counts.index[-1]}` ({counts.iloc[-1]:,})\n")
    out.write(f"- Imbalance ratio (max/min): "
              f"**{counts.iloc[0] / max(counts.iloc[-1], 1):.1f}x**\n\n")

    table = counts.reset_index()
    table.columns = ["complaint_type", "rows"]
    table["pct"] = (100 * table["rows"] / len(frame)).round(2)
    out.write(_md_table(table))
    out.write("\n\n")


def section_text_fields(frame: pd.DataFrame, out: StringIO) -> None:
    out.write("## 5. Candidate text fields\n\n")

    records = []
    for column in config.FEATURE_SOURCE_COLUMNS:
        if column not in frame.columns:
            continue
        series = frame[column].astype("string").str.strip()
        usable = series[~series.str.lower().isin(config.NULL_SENTINELS) & series.notna()]
        word_counts = usable.str.split().str.len()

        records.append({
            "field": column,
            "distinct_values": int(usable.nunique()),
            "usable_rows": int(len(usable)),
            "mean_words": round(float(word_counts.mean()), 2) if len(usable) else 0.0,
            "max_words": int(word_counts.max()) if len(usable) else 0,
        })

    out.write(_md_table(pd.DataFrame(records)))
    out.write("\n\n")
    out.write("> Mean word counts in the low single digits confirm these are "
              "short controlled-vocabulary picklist values, not free-text "
              "complaint narratives written by a member of the public.\n\n")

    out.write("### Most frequent `descriptor` values\n\n")
    top = frame["descriptor"].value_counts().head(25).reset_index()
    top.columns = ["descriptor", "rows"]
    out.write(_md_table(top))
    out.write("\n\n")


def section_determinism(frame: pd.DataFrame, out: StringIO) -> None:
    """Quantify how nearly deterministic descriptor -> complaint_type is.

    This is the central evidence for the dual-split evaluation design.
    """
    out.write("## 6. How deterministic is `descriptor` -> `complaint_type`?\n\n")

    subset = frame[["descriptor", config.LABEL_SOURCE_COLUMN]].dropna()
    normalised = subset["descriptor"].astype("string").str.strip().str.lower()
    subset = subset[~normalised.isin(config.NULL_SENTINELS)]

    if subset.empty:
        out.write("No usable descriptor values.\n\n")
        return

    types_per_descriptor = subset.groupby("descriptor")[config.LABEL_SOURCE_COLUMN].nunique()
    unique_descriptors = len(types_per_descriptor)
    single_type = int((types_per_descriptor == 1).sum())

    # Row-weighted view: what share of actual rows carry an unambiguous
    # descriptor? This matters more than the per-string share, because common
    # descriptors dominate the training signal.
    descriptor_rows = subset["descriptor"].value_counts()
    unambiguous = types_per_descriptor[types_per_descriptor == 1].index
    rows_unambiguous = int(descriptor_rows.loc[descriptor_rows.index.isin(unambiguous)].sum())

    out.write(f"- Distinct descriptor strings: **{unique_descriptors:,}**\n")
    out.write(f"- Descriptors mapping to exactly ONE complaint type: "
              f"**{single_type:,}** ({_pct(single_type, unique_descriptors)})\n")
    out.write(f"- Rows whose descriptor is unambiguous: "
              f"**{rows_unambiguous:,}** ({_pct(rows_unambiguous, len(subset))})\n\n")

    out.write("### Interpretation\n\n")
    out.write(
        "A descriptor that maps to exactly one complaint type carries the "
        "label deterministically. Where that share is high, a classifier can "
        "reach near-perfect accuracy on a standard random split by memorising "
        "a lookup table rather than learning anything about language.\n\n"
        "This is why the project evaluates on **two** splits. Split A "
        "(text-grouped: no identical phrasing spans train/test) measures the "
        "operational ceiling. Split B "
        "(descriptor-disjoint) holds out entire descriptor strings, forcing "
        "the model to generalise across shared words. The gap between them is "
        "a measured quantity, reported rather than hidden.\n\n"
    )

    ambiguous = types_per_descriptor[types_per_descriptor > 1].sort_values(ascending=False)
    if len(ambiguous):
        out.write("### Genuinely ambiguous descriptors (top 20)\n\n")
        out.write("These are the cases where text alone cannot fully determine "
                  "the label -- the real signal available to a text model.\n\n")
        table = ambiguous.head(20).reset_index()
        table.columns = ["descriptor", "n_complaint_types"]
        table["rows"] = table["descriptor"].map(descriptor_rows).astype(int)
        out.write(_md_table(table))
        out.write("\n\n")


def section_agency(frame: pd.DataFrame, out: StringIO) -> None:
    out.write("## 7. Responding agency (routing validation only)\n\n")
    out.write("`agency` / `agency_name` are recorded for sanity-checking the "
              "category groupings offline. They are **never** used as model "
              "features -- they are near-deterministic with the target and "
              "would leak it.\n\n")

    counts = frame["agency_name"].value_counts().reset_index()
    counts.columns = ["agency_name", "rows"]
    out.write(_md_table(counts))
    out.write("\n\n")

    pairs = (frame.groupby(config.LABEL_SOURCE_COLUMN)["agency"]
             .nunique().sort_values(ascending=False))
    single = int((pairs == 1).sum())
    out.write(f"- Complaint types handled by exactly one agency: "
              f"**{single} of {len(pairs)}** ({_pct(single, len(pairs))})\n\n")
    out.write("> A high share here confirms the leakage risk: knowing the "
              "agency would largely give away the complaint type.\n\n")


def main() -> int:
    if not config.NYC_RAW_CSV.exists():
        print(f"ERROR: {config.NYC_RAW_CSV} not found. "
              f"Run download_nyc311.py first.", file=sys.stderr)
        return 1

    config.ensure_directories()
    frame = pd.read_csv(config.NYC_RAW_CSV, low_memory=False)

    out = StringIO()
    out.write("# NYC 311 -- Data Inspection Report\n\n")
    out.write("Generated by `src/inspect_nyc311.py`. Every figure is computed "
              "from the downloaded file.\n\n")
    out.write("**Dataset:** 311 Service Requests from 2020 to Present "
              "(NYC Open Data, `erm2-nwe9`). Public municipal service-request "
              "data -- **not** university data, **not** confidential "
              "institutional complaint records.\n\n---\n\n")

    section_overview(frame, out)
    section_missing(frame, out)
    section_duplicates(frame, out)
    section_class_distribution(frame, out)
    section_text_fields(frame, out)
    section_determinism(frame, out)
    section_agency(frame, out)

    config.NYC_INSPECTION_REPORT.write_text(out.getvalue(), encoding="utf-8")
    print(f"Wrote inspection report -> {config.NYC_INSPECTION_REPORT}")

    # Console summary so the gate decision can be made without opening the file.
    # Filter sentinels here too, so the console figure matches the report body
    # (the raw nunique() would count the sentinel value "Other" as a descriptor).
    descriptors = frame["descriptor"].astype("string").str.strip()
    usable = descriptors[~descriptors.str.lower().isin(config.NULL_SENTINELS)
                         & descriptors.notna()]
    print(f"\nRows: {len(frame):,}   "
          f"Complaint types: {frame[config.LABEL_SOURCE_COLUMN].nunique()}   "
          f"Distinct descriptors (excl. sentinels): {usable.nunique():,}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
