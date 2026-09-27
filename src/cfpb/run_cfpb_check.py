"""Secondary check: run the SAME pipeline on genuine consumer prose.

Purpose
-------
The primary corpus (NYC 311) contains no citizen-written narrative -- its text
is controlled-vocabulary picklist values averaging under three words. That
limits what the primary results can demonstrate about text classification.

This script runs the identical pipeline -- same preprocessing, same TF-IDF
settings, same four classifiers, same metrics -- on an archived CFPB corpus of
real consumer-written complaints averaging ~225 words after deduplication
(~222 on the raw 8,104-row snapshot). If the method works
there, the method is sound; the primary corpus's ceiling is a property of its
data, not of the approach.

STRICT SEPARATION
-----------------
This is a DIFFERENT DATASET in a DIFFERENT DOMAIN with DIFFERENT LABELS.

  * The two corpora are never merged.
  * They never share a vectorizer, a model or a routing table.
  * Artifacts go to models/cfpb/ and reports named cfpb_*.
  * NYC 311 remains the primary research dataset.

Only ONE split is used here. The primary track's descriptor-disjoint split
exists to defeat memorisation of a closed picklist vocabulary; consumer
narratives are unique free text, so that split has no analogue and forcing one
would be meaningless.

Usage
-----
    python src/cfpb/run_cfpb_check.py
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from io import StringIO
from pathlib import Path

import joblib
import matplotlib
matplotlib.use("Agg")

import matplotlib.pyplot as plt
import pandas as pd
from sklearn.metrics import (
    ConfusionMatrixDisplay,
    accuracy_score,
    classification_report,
    confusion_matrix,
    precision_recall_fscore_support,
)
from sklearn.model_selection import train_test_split

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import cfpb_categories  # noqa: E402
import config  # noqa: E402
import preprocessing  # noqa: E402
import train_models  # noqa: E402

TEXT_COLUMN = "text"
PRODUCT_COLUMN = "product_raw"

MODEL_LABELS = {
    "logistic_regression": "Logistic Regression",
    "decision_tree": "Decision Tree",
    "random_forest": "Random Forest",
    "linear_svm": "Linear SVM",
}


def md_table(frame: pd.DataFrame) -> str:
    headers = [str(c) for c in frame.columns]
    rows = [["" if pd.isna(v) else str(v) for v in rec]
            for rec in frame.itertuples(index=False, name=None)]
    lines = ["| " + " | ".join(headers) + " |",
             "| " + " | ".join("---" for _ in headers) + " |"]
    lines.extend("| " + " | ".join(r) + " |" for r in rows)
    return "\n".join(lines)


def prepare() -> pd.DataFrame:
    if not config.CFPB_RAW_CSV.exists():
        raise FileNotFoundError(
            f"{config.CFPB_RAW_CSV} not found. Run download_cfpb.py first."
        )

    frame = pd.read_csv(config.CFPB_RAW_CSV, low_memory=False)
    print(f"Loaded {len(frame):,} raw rows")

    frame["category"] = frame[PRODUCT_COLUMN].map(cfpb_categories.map_product)

    unmapped = sorted(set(
        frame.loc[frame["category"].isna(), PRODUCT_COLUMN].dropna().unique()
    ))
    if unmapped:
        print(f"  WARNING unmapped products (dropped): {unmapped}")
    frame = frame[frame["category"].notna()].copy()

    # Exactly the same normaliser the primary track uses.
    frame["complaint_text"] = preprocessing.normalize_series(frame[TEXT_COLUMN])
    frame = frame[preprocessing.is_usable(frame["complaint_text"])].copy()

    before = len(frame)

    # Deduplicate on the TEXT ALONE, not on (text, category).
    #
    # A handful of narratives are filed under more than one product. Keying on
    # the pair would keep both copies, and the same text could then land on
    # opposite sides of the split -- the exact leakage this project guards
    # against. Keying on the text guarantees one row per narrative.
    ambiguous = frame.groupby("complaint_text")["category"].nunique()
    ambiguous = ambiguous[ambiguous > 1]
    if len(ambiguous):
        print(f"  {len(ambiguous)} narratives appear under multiple products "
              f"(keeping first occurrence of each)")

    frame = frame.drop_duplicates(subset=["complaint_text"])
    if len(frame) < before:
        print(f"  removed {before - len(frame):,} duplicate narratives "
              f"({before:,} -> {len(frame):,})")

    thin = frame["category"].value_counts()
    thin = thin[thin < config.CFPB_MIN_ROWS_PER_PRODUCT]
    if len(thin):
        print(f"  dropping {len(thin)} categories under "
              f"{config.CFPB_MIN_ROWS_PER_PRODUCT}: {list(thin.index)}")
        frame = frame[~frame["category"].isin(thin.index)]

    frame.to_csv(config.CFPB_CLEAN_CSV, index=False, encoding="utf-8")
    print(f"  wrote {len(frame):,} rows -> {config.CFPB_CLEAN_CSV}")
    return frame


def main() -> int:
    config.ensure_directories()

    try:
        frame = prepare()
    except FileNotFoundError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    words = frame["complaint_text"].str.split().str.len()
    print(f"\n{len(frame):,} narratives, {frame['category'].nunique()} categories")
    print(f"Narrative length: mean {words.mean():.0f} words, "
          f"median {words.median():.0f}")
    print("\nCategory distribution:")
    for name, n in frame["category"].value_counts().items():
        print(f"  {name:<26} {n:>6,}")

    # Narratives are unique free text, so a stratified split cannot put
    # identical text on both sides. Verified below rather than assumed.
    train, test = train_test_split(
        frame,
        test_size=config.TEST_SIZE,
        random_state=config.SEED,
        stratify=frame["category"],
    )
    overlap = set(train["complaint_text"]) & set(test["complaint_text"])
    if overlap:
        raise AssertionError(f"{len(overlap)} narratives span train/test")
    print(f"\nSplit: train {len(train):,} / test {len(test):,}, "
          f"text overlap {len(overlap)}")

    labels = sorted(frame["category"].unique())
    rows = []
    confusion_notes = {}

    print("\nTraining (same pipeline, same TF-IDF settings as primary):")
    for model_name, classifier in train_models.build_models().items():
        pipeline = train_models.make_pipeline(classifier)
        pipeline.fit(train["complaint_text"], train["category"])
        predicted = pipeline.predict(test["complaint_text"])

        macro = precision_recall_fscore_support(
            test["category"], predicted, average="macro", zero_division=0)
        weighted = precision_recall_fscore_support(
            test["category"], predicted, average="weighted", zero_division=0)

        rows.append({
            "model": model_name,
            "model_label": MODEL_LABELS.get(model_name, model_name),
            "n_test": len(test),
            "accuracy": round(accuracy_score(test["category"], predicted), 4),
            "precision_macro": round(macro[0], 4),
            "recall_macro": round(macro[1], 4),
            "f1_macro": round(macro[2], 4),
            "precision_weighted": round(weighted[0], 4),
            "recall_weighted": round(weighted[1], 4),
            "f1_weighted": round(weighted[2], 4),
            "vocabulary": len(pipeline.named_steps["tfidf"].vocabulary_),
        })

        joblib.dump(pipeline, config.MODELS_CFPB / f"cfpb__{model_name}.joblib")

        (config.REPORTS_METRICS /
         f"cfpb_classification_report__{model_name}.txt").write_text(
            f"CFPB secondary check -- {MODEL_LABELS.get(model_name, model_name)}\n"
            f"Archived snapshot; CFPB ceased publishing narratives 2026-08-14.\n"
            f"Test rows: {len(test):,}\n\n"
            + classification_report(test["category"], predicted,
                                    labels=labels, zero_division=0, digits=4),
            encoding="utf-8")

        figure, axis = plt.subplots(figsize=(11, 9))
        ConfusionMatrixDisplay(
            confusion_matrix(test["category"], predicted, labels=labels),
            display_labels=labels,
        ).plot(ax=axis, cmap="Blues", colorbar=False, xticks_rotation=45)
        axis.set_title(f"CFPB secondary check -- "
                       f"{MODEL_LABELS.get(model_name, model_name)}")
        for label in axis.get_xticklabels():
            label.set_horizontalalignment("right")
        figure.tight_layout()
        figure.savefig(config.REPORTS_FIGURES / f"cfpb_confusion__{model_name}.png",
                       dpi=130, bbox_inches="tight")
        plt.close(figure)

        matrix = confusion_matrix(test["category"], predicted, labels=labels)
        records = []
        for i, actual in enumerate(labels):
            total = matrix[i].sum()
            for j, pred in enumerate(labels):
                if i != j and matrix[i, j]:
                    records.append({
                        "actual": actual, "predicted": pred,
                        "count": int(matrix[i, j]),
                        "pct_of_actual_class": round(100 * matrix[i, j] / total, 1)
                        if total else 0.0,
                    })
        confusion_notes[model_name] = (
            pd.DataFrame(records).sort_values("count", ascending=False)
            .head(6).reset_index(drop=True) if records else pd.DataFrame()
        )

        print(f"  {MODEL_LABELS.get(model_name, model_name):<22} "
              f"acc {rows[-1]['accuracy']:.4f}  "
              f"macro-F1 {rows[-1]['f1_macro']:.4f}")

    comparison = pd.DataFrame(rows)
    comparison.to_csv(config.REPORTS_METRICS / "cfpb_comparison.csv", index=False)

    # ---------------- report ----------------
    out = StringIO()
    out.write("# CFPB Secondary Check -- genuine consumer prose\n\n")
    out.write("**This is the SECONDARY dataset.** Different domain (financial "
              "services), different labels, different routing table. It is "
              "never merged with NYC 311 and never shares a vectorizer or "
              "model. NYC 311 remains the primary research dataset.\n\n")
    out.write("## Why this check exists\n\n")
    out.write("NYC 311 contains no citizen-written narrative -- its text is "
              "controlled-vocabulary picklist values averaging under three "
              "words. This corpus is real consumer prose "
              f"(mean {words.mean():.0f} words, median {words.median():.0f}), "
              "so it tests the same pipeline on the kind of input the system "
              "is ultimately meant to handle.\n\n")
    out.write("## Provenance -- archived snapshot\n\n")
    out.write("The CFPB **ceased publishing consumer complaint narratives on "
              "14 August 2026**. Verified directly: of six search-API "
              "parameter combinations, five returned HTTP 200 with the same "
              "15 fields and no narrative (the sixth, "
              "`field=complaint_what_happened`, returned HTTP 400); its CSV "
              "export and the 345 MB bulk export return the same 15 columns "
              "with no narrative field. "
              "Per-route HTTP statuses and field lists are recorded in "
              "`reports/metrics/cfpb_access_probe.json`; the bulk-export check "
              "was performed by the earlier downloader's gate on 2026-09-20 "
              "(console output not persisted). This "
              "check therefore uses a **pre-cessation archived snapshot** "
              "(`liri-uzh/cfpb-complaints-mini`, HuggingFace). The underlying "
              "data is a US federal government work in the public domain. It "
              "does **not** represent the current contents of the live CFPB "
              "database.\n\n")
    out.write("## Method\n\n")
    out.write(f"Identical to the primary track: same `preprocessing.py`, same "
              f"TF-IDF settings, same four classifiers, same metrics, same "
              f"seed ({config.SEED}). Single stratified "
              f"{int((1 - config.TEST_SIZE) * 100)}/"
              f"{int(config.TEST_SIZE * 100)} split -- narratives are unique "
              f"free text, so the primary track's descriptor-disjoint split "
              f"has no analogue here. Train/test text overlap was verified to "
              f"be zero.\n\n")
    out.write(f"- Rows: **{len(frame):,}**\n")
    out.write(f"- Categories: **{frame['category'].nunique()}**\n")
    out.write(f"- Train / test: {len(train):,} / {len(test):,}\n\n")

    out.write("## Results\n\n")
    table = comparison[["model_label", "accuracy", "precision_macro",
                        "recall_macro", "f1_macro", "f1_weighted",
                        "vocabulary"]].rename(columns={
        "model_label": "Model", "accuracy": "Accuracy",
        "precision_macro": "Precision (macro)", "recall_macro": "Recall (macro)",
        "f1_macro": "F1 (macro)", "f1_weighted": "F1 (wtd)",
        "vocabulary": "TF-IDF terms"})
    out.write(md_table(table))
    out.write("\n\n")

    out.write("## Dominant misclassification patterns\n\n")
    for model_name, note in confusion_notes.items():
        if note.empty:
            continue
        out.write(f"### {MODEL_LABELS.get(model_name, model_name)}\n\n")
        out.write(md_table(note))
        out.write("\n\n")

    out.write("## Routing\n\n")
    out.write("A separate, project-defined routing table maps these categories "
              "to financial-services departments. As in the primary system, "
              "routing is an ordinary lookup consulted only after the model "
              "has predicted:\n\n")
    routing_table = pd.DataFrame(
        [{"Category": c, "Department": cfpb_categories.route(c)}
         for c in labels])
    out.write(md_table(routing_table))
    out.write("\n\nThese department names are **project-defined** and are not "
              "the structure of the CFPB or of any financial institution.\n")

    (config.REPORTS_METRICS / "cfpb_comparison.md").write_text(
        out.getvalue(), encoding="utf-8")

    (config.REPORTS_METRICS / "cfpb_comparison.json").write_text(json.dumps({
        "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "role": "secondary validation corpus; never merged with NYC 311",
        "provenance": "archived pre-2026-08-14 snapshot; CFPB ceased "
                      "publishing narratives on that date",
        "rows": int(len(frame)),
        "categories": labels,
        "mean_narrative_words": float(round(words.mean(), 1)),
        "results": comparison.to_dict(orient="records"),
    }, indent=2), encoding="utf-8")

    print(f"\nWrote -> {config.REPORTS_METRICS / 'cfpb_comparison.md'}")
    print(f"Wrote -> {config.REPORTS_METRICS / 'cfpb_comparison.csv'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
