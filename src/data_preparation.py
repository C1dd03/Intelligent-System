"""Turn the raw NYC 311 download into the modelling dataset.

Pipeline
--------
    raw csv
      -> map complaint_type to a service category (drop unmapped/excluded)
      -> build complaint_text from the picklist text fields ONLY
      -> drop rows whose text is unusable
      -> measure text duplication (rows KEPT; per-phrasing frequency recorded)
      -> cap per category, drop under-populated categories
      -> processed csv

Why duplicates are measured but not dropped
-------------------------------------------
The feature fields are controlled picklists, so the same complaint_text recurs
across thousands of distinct service requests: 306,000 mapped rows contain
only ~1,481 distinct phrasings. If those copies were split at random,
identical text would land in both train and test and the reported score would
be inflated by memorisation -- exactly the leakage the brief forbids.

Global deduplication was implemented first and then rejected on measurement:
it leaves ~1,481 rows with the smallest category at ~10, far too small and too
skewed for stable macro-averaged metrics.

The requirement -- duplicate records must not span train and test -- is met
instead by GROUP-AWARE SPLITTING in train_models.py (GroupShuffleSplit on
complaint_text), which keeps every occurrence of a phrasing wholly on one side.
That preserves realistic class frequencies and a usable dataset size while
giving the same guarantee (measured train/test text overlap: 0 on both splits).
Each phrasing's frequency is recorded in `source_row_count` for analysis.

Leakage controls enforced here
------------------------------
  * complaint_text is built ONLY from config.FEATURE_SOURCE_COLUMNS. The build
    is asserted, not assumed.
  * complaint_type, agency, agency_name and resolution_description never reach
    the feature column. They are carried in clearly-named `*_raw` columns for
    routing validation only.
  * No identical complaint_text spans train/test -- enforced downstream by
    train_models.verify_split, which raises rather than warns.

Usage
-----
    python src/data_preparation.py
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone

import pandas as pd

import category_mapping
import config
import preprocessing


def load_raw() -> pd.DataFrame:
    if not config.NYC_RAW_CSV.exists():
        raise FileNotFoundError(
            f"{config.NYC_RAW_CSV} not found. Run download_nyc311.py first."
        )
    frame = pd.read_csv(config.NYC_RAW_CSV, low_memory=False)
    print(f"Loaded {len(frame):,} raw rows")
    return frame


def assign_categories(frame: pd.DataFrame, stats: dict) -> pd.DataFrame:
    """Map complaint_type -> category, reporting what was dropped and why."""
    raw_types = set(frame[config.LABEL_SOURCE_COLUMN].dropna().unique())

    frame = frame.copy()
    frame["category"] = frame[config.LABEL_SOURCE_COLUMN].map(
        category_mapping.map_complaint_type
    )

    mapped = frame["category"].notna()

    # Separate "excluded on purpose" from "not in the table at all". The second
    # group needs human review -- it must never vanish silently.
    unmapped_types = sorted(
        t for t in raw_types
        if category_mapping.map_complaint_type(t) is None
        and not category_mapping.is_excluded(t)
    )
    excluded_types = sorted(t for t in raw_types if category_mapping.is_excluded(t))

    stats["raw_complaint_types"] = len(raw_types)
    stats["excluded_types"] = excluded_types
    stats["unmapped_types"] = unmapped_types
    stats["rows_dropped_no_category"] = int((~mapped).sum())

    print(f"  {len(raw_types)} distinct complaint types in the raw data")
    print(f"  {len(excluded_types)} excluded by design, "
          f"{len(unmapped_types)} unmapped")

    if unmapped_types:
        print("  UNMAPPED (review these -- they are being dropped):")
        for t in unmapped_types:
            count = int((frame[config.LABEL_SOURCE_COLUMN] == t).sum())
            print(f"    - {t}  ({count:,} rows)")

    kept = frame[mapped].copy()
    print(f"  {len(kept):,} rows carry a category "
          f"({len(frame) - len(kept):,} dropped)")
    return kept


def build_text(frame: pd.DataFrame, stats: dict) -> pd.DataFrame:
    """Construct complaint_text from the permitted source columns only."""
    # Hard guard: the feature build must not touch a leaky column.
    forbidden = set(config.LEAKY_COLUMNS) & set(config.FEATURE_SOURCE_COLUMNS)
    if forbidden:
        raise AssertionError(
            f"Leaky columns configured as features: {sorted(forbidden)}"
        )

    frame = frame.copy()
    frame["complaint_text"] = preprocessing.combine_fields(
        frame, config.FEATURE_SOURCE_COLUMNS
    )

    usable = preprocessing.is_usable(frame["complaint_text"])
    stats["rows_dropped_empty_text"] = int((~usable).sum())
    print(f"  {int((~usable).sum()):,} rows dropped for empty/unusable text")

    return frame[usable].copy()


def measure_duplication(frame: pd.DataFrame, stats: dict) -> pd.DataFrame:
    """Record how repetitive the text is, and attach its frequency.

    Rows are NOT dropped here. Why not:

    The feature fields are controlled picklists, so 306,000 mapped service
    requests contain only about 1,500 distinct (complaint_text, category)
    pairs. Collapsing to those unique phrasings would leave roughly 1,500
    training rows with one category down at ~10 -- far too small and too skewed
    for stable macro-averaged metrics.

    The brief's requirement is that duplicate records must not appear in both
    training and testing. That is satisfied by GROUP-AWARE SPLITTING on the
    complaint text (see train_models.py), which keeps every occurrence of a
    given phrasing wholly on one side of the split. This preserves realistic
    class frequencies and a usable dataset size while giving the same
    no-leakage guarantee.

    The unique-text count is recorded here because it is a genuine limitation
    of this corpus and is reported as such.
    """
    unique_pairs = frame.drop_duplicates(subset=["complaint_text", "category"])
    unique_texts = frame["complaint_text"].nunique()

    stats["total_rows"] = int(len(frame))
    stats["unique_complaint_texts"] = int(unique_texts)
    stats["unique_text_category_pairs"] = int(len(unique_pairs))
    stats["mean_repetitions_per_text"] = round(len(frame) / max(unique_texts, 1), 1)

    print(f"  {len(frame):,} rows contain only {unique_texts:,} distinct "
          f"complaint texts")
    print(f"  (mean {len(frame) / max(unique_texts, 1):.0f} repetitions per "
          f"phrasing -- controlled vocabulary)")
    print("  Rows are KEPT; group-aware splitting prevents any text from "
          "spanning train/test")

    # Attach each phrasing's frequency for analysis and reporting.
    counts = frame["complaint_text"].value_counts().rename("source_row_count")
    frame = frame.merge(counts, left_on="complaint_text", right_index=True,
                        how="left")

    # A phrasing mapping to several categories is genuine ambiguity, not an
    # error -- it is the irreducible difficulty of the task.
    pairs_per_text = unique_pairs.groupby("complaint_text").size()
    ambiguous = pairs_per_text[pairs_per_text > 1]
    stats["ambiguous_texts"] = int(len(ambiguous))
    if len(ambiguous):
        affected = int(frame["complaint_text"].isin(ambiguous.index).sum())
        print(f"  {len(ambiguous):,} phrasings map to more than one category "
              f"({affected:,} rows) -- irreducible ambiguity, kept")

    return frame


def balance_categories(frame: pd.DataFrame, stats: dict) -> pd.DataFrame:
    """Drop thin categories, then cap the large ones."""
    counts = frame["category"].value_counts()

    too_small = counts[counts < config.MIN_ROWS_PER_CATEGORY]
    if len(too_small):
        print(f"  Dropping {len(too_small)} categories below "
              f"{config.MIN_ROWS_PER_CATEGORY} rows:")
        for name, n in too_small.items():
            print(f"    - {name} ({n:,})")
        frame = frame[~frame["category"].isin(too_small.index)].copy()

    stats["categories_dropped_too_small"] = {
        str(k): int(v) for k, v in too_small.items()
    }

    # Shuffle once with a fixed seed, then take the first N of each category.
    # Equivalent to per-group sampling but avoids groupby.apply, which is both
    # slower and deprecated for operations that touch the grouping column.
    capped = (frame.sample(frac=1.0, random_state=config.SEED)
              .groupby("category", group_keys=False)
              .head(config.MAX_ROWS_PER_CATEGORY))

    if len(capped) < len(frame):
        print(f"  Capped to {config.MAX_ROWS_PER_CATEGORY:,}/category: "
              f"{len(frame):,} -> {len(capped):,}")

    return capped.reset_index(drop=True)


def verify_no_leakage(frame: pd.DataFrame) -> None:
    """Structural check that no forbidden field reached complaint_text."""
    # The strong guarantee is structural: complaint_text was built only from
    # FEATURE_SOURCE_COLUMNS. Re-derive it and assert equality.
    rebuilt = preprocessing.combine_fields(frame, config.FEATURE_SOURCE_COLUMNS)
    if not rebuilt.equals(frame["complaint_text"]):
        raise AssertionError(
            "complaint_text does not match a rebuild from the permitted "
            "source columns -- something else contaminated the feature."
        )

    # No label-bearing column may be a copy of the feature column. This runs
    # before the *_raw rename, so the leaky columns still carry their original
    # names (complaint_type, agency, agency_name).
    #
    # Both sides are cast to pandas StringDtype before comparing. complaint_text
    # is StringDtype (preprocessing.normalize_series casts it), and a plain
    # `.astype(str)` yields object dtype -- and Series.equals returns False on
    # any dtype mismatch, which would silently make this guard dead code.
    # Element-wise equality with NA treated as "not equal" is used instead.
    for column in config.LEAKY_COLUMNS:
        if column not in frame.columns:
            continue
        candidate = frame[column].astype("string").str.strip().str.lower()
        same = (candidate == frame["complaint_text"]).fillna(False)
        if len(frame) and bool(same.all()):
            raise AssertionError(
                f"{column} is identical to complaint_text -- the label would "
                f"be inside the feature"
            )

    print("  Leakage check passed: complaint_text derives only from "
          f"{config.FEATURE_SOURCE_COLUMNS}")


def main() -> int:
    config.ensure_directories()
    stats: dict = {}

    frame = load_raw()

    print("\nAssigning categories ...")
    frame = assign_categories(frame, stats)

    print("\nBuilding complaint_text ...")
    frame = build_text(frame, stats)

    print("\nMeasuring text duplication ...")
    frame = measure_duplication(frame, stats)

    print("\nBalancing categories ...")
    frame = balance_categories(frame, stats)

    # Verify BEFORE renaming, while the original source columns still exist --
    # the check rebuilds complaint_text from them.
    print("\nVerifying ...")
    verify_no_leakage(frame)

    # Rename carried-through columns so their role is unmistakable in the file.
    frame = frame.rename(columns={
        config.LABEL_SOURCE_COLUMN: "complaint_type_raw",
        "agency": "agency_raw",
        "agency_name": "agency_name_raw",
        "descriptor": "descriptor_group",
    })

    output_columns = [
        "complaint_text",       # THE feature
        "category",             # THE label
        "descriptor_group",     # grouping key for the descriptor-disjoint split
        "source_row_count",     # original frequency, for analysis
        "complaint_type_raw",   # routing validation only -- never a feature
        "agency_raw",
        "agency_name_raw",
    ]
    output_columns = [c for c in output_columns if c in frame.columns]
    frame = frame[output_columns]

    frame.to_csv(config.NYC_CLEAN_CSV, index=False, encoding="utf-8")
    print(f"\nWrote {len(frame):,} rows -> {config.NYC_CLEAN_CSV}")

    print("\nFinal category distribution:")
    distribution = frame["category"].value_counts()
    for name, n in distribution.items():
        share = 100 * n / len(frame)
        print(f"  {name:<28} {n:>7,}  ({share:5.1f}%)")

    stats.update({
        "prepared_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "final_rows": int(len(frame)),
        "final_categories": {str(k): int(v) for k, v in distribution.items()},
        "feature_source_columns": config.FEATURE_SOURCE_COLUMNS,
        "label_source_column": config.LABEL_SOURCE_COLUMN,
        "excluded_from_features": config.LEAKY_COLUMNS,
        "seed": config.SEED,
    })
    report = config.REPORTS_METRICS / "data_preparation_stats.json"
    report.write_text(json.dumps(stats, indent=2), encoding="utf-8")
    print(f"Wrote preparation stats -> {report}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
