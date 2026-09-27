"""Evaluate every trained model and produce the comparison artifacts.

Reads the predictions written by train_models.py and produces, for each
(split, model) pair:

  * accuracy, precision, recall, F1 -- macro AND weighted
  * a full per-class classification report
  * a confusion matrix figure (counts and row-normalised)

plus a single comparison table across all models and both splits, and an
analysis of the dominant misclassification patterns.

Macro and weighted averages are both reported because the categories are
imbalanced. Macro treats every category equally and so exposes poor
performance on small classes that weighted averaging would hide. Selecting on
accuracy alone is explicitly avoided.

Usage
-----
    python src/evaluate_models.py
"""

from __future__ import annotations

import json
import sys
from io import StringIO

import matplotlib
matplotlib.use("Agg")  # headless: write files, never open a window

import matplotlib.pyplot as plt
import pandas as pd
from sklearn.metrics import (
    ConfusionMatrixDisplay,
    accuracy_score,
    classification_report,
    confusion_matrix,
    precision_recall_fscore_support,
)

import config

PREDICTIONS = config.MODELS_PRIMARY / "predictions__all.csv"

MODEL_LABELS = {
    "logistic_regression": "Logistic Regression",
    "decision_tree": "Decision Tree",
    "random_forest": "Random Forest",
    "linear_svm": "Linear SVM",
}

SPLIT_LABELS = {
    # Split A is grouped on the complaint text, not stratified at random: with
    # only ~1,400 distinct phrasings (1,412 in the 203,000-row modelling
    # dataset) a random split would put identical text on both sides and
    # measure memorisation.
    "standard": "A - text-grouped hold-out",
    "descriptor_disjoint": "B - descriptor-disjoint",
}


def compute_metrics(y_true, y_pred) -> dict:
    macro = precision_recall_fscore_support(
        y_true, y_pred, average="macro", zero_division=0
    )
    weighted = precision_recall_fscore_support(
        y_true, y_pred, average="weighted", zero_division=0
    )
    return {
        "accuracy": accuracy_score(y_true, y_pred),
        "precision_macro": macro[0],
        "recall_macro": macro[1],
        "f1_macro": macro[2],
        "precision_weighted": weighted[0],
        "recall_weighted": weighted[1],
        "f1_weighted": weighted[2],
    }


def plot_confusion(y_true, y_pred, labels, title: str, path) -> None:
    """Write a two-panel confusion matrix: raw counts and row-normalised."""
    figure, axes = plt.subplots(1, 2, figsize=(22, 9))

    for axis, normalize, panel in (
        (axes[0], None, "Counts"),
        (axes[1], "true", "Row-normalised (recall per class)"),
    ):
        matrix = confusion_matrix(y_true, y_pred, labels=labels, normalize=normalize)
        display = ConfusionMatrixDisplay(matrix, display_labels=labels)
        display.plot(
            ax=axis,
            cmap="Blues",
            colorbar=False,
            xticks_rotation=45,
            values_format=".2f" if normalize else "d",
        )
        axis.set_title(panel, fontsize=12)
        axis.tick_params(axis="both", labelsize=9)
        for label in axis.get_xticklabels():
            label.set_horizontalalignment("right")

    figure.suptitle(title, fontsize=14, y=0.99)
    figure.tight_layout()
    figure.savefig(path, dpi=130, bbox_inches="tight")
    plt.close(figure)


def top_confusions(y_true, y_pred, labels, limit: int = 8) -> pd.DataFrame:
    """The largest off-diagonal cells -- i.e. the real error modes."""
    matrix = confusion_matrix(y_true, y_pred, labels=labels)
    records = []
    for i, actual in enumerate(labels):
        row_total = matrix[i].sum()
        for j, predicted in enumerate(labels):
            if i == j or matrix[i, j] == 0:
                continue
            records.append({
                "actual": actual,
                "predicted": predicted,
                "count": int(matrix[i, j]),
                "pct_of_actual_class": round(
                    100.0 * matrix[i, j] / row_total, 1
                ) if row_total else 0.0,
            })

    if not records:
        return pd.DataFrame(columns=["actual", "predicted", "count",
                                     "pct_of_actual_class"])

    return (pd.DataFrame(records)
            .sort_values("count", ascending=False)
            .head(limit)
            .reset_index(drop=True))


def md_table(frame: pd.DataFrame) -> str:
    headers = [str(c) for c in frame.columns]
    rows = [["" if pd.isna(v) else str(v) for v in rec]
            for rec in frame.itertuples(index=False, name=None)]
    lines = ["| " + " | ".join(headers) + " |",
             "| " + " | ".join("---" for _ in headers) + " |"]
    lines.extend("| " + " | ".join(r) + " |" for r in rows)
    return "\n".join(lines)


def main() -> int:
    if not PREDICTIONS.exists():
        print(f"ERROR: {PREDICTIONS} not found. Run train_models.py first.",
              file=sys.stderr)
        return 1

    config.ensure_directories()
    predictions = pd.read_csv(PREDICTIONS)
    labels = sorted(predictions["y_true"].unique())

    print(f"Evaluating {predictions['model'].nunique()} models across "
          f"{predictions['split'].nunique()} splits, {len(labels)} categories\n")

    rows = []
    confusion_notes = {}

    for (split, model), group in predictions.groupby(["split", "model"], sort=False):
        y_true, y_pred = group["y_true"], group["y_pred"]
        metrics = compute_metrics(y_true, y_pred)

        rows.append({
            "split": split,
            "model": model,
            "model_label": MODEL_LABELS.get(model, model),
            "n_test": len(group),
            **{k: round(v, 4) for k, v in metrics.items()},
            "fit_seconds": float(group["fit_seconds"].iloc[0]),
        })

        stem = f"{split}__{model}"

        report = classification_report(
            y_true, y_pred, labels=labels, zero_division=0, digits=4
        )
        (config.REPORTS_METRICS / f"classification_report__{stem}.txt").write_text(
            f"Split : {SPLIT_LABELS.get(split, split)}\n"
            f"Model : {MODEL_LABELS.get(model, model)}\n"
            f"Test rows: {len(group):,}\n\n{report}",
            encoding="utf-8",
        )

        plot_confusion(
            y_true, y_pred, labels,
            title=f"{MODEL_LABELS.get(model, model)}  |  "
                  f"{SPLIT_LABELS.get(split, split)}",
            path=config.REPORTS_FIGURES / f"confusion_matrix__{stem}.png",
        )

        confusion_notes[stem] = top_confusions(y_true, y_pred, labels)

        print(f"  {split:<20} {MODEL_LABELS.get(model, model):<22} "
              f"acc {metrics['accuracy']:.4f}  macro-F1 {metrics['f1_macro']:.4f}")

    comparison = pd.DataFrame(rows)
    comparison.to_csv(config.REPORTS_METRICS / "model_comparison.csv", index=False)

    # ---------------- Markdown summary ----------------
    out = StringIO()
    out.write("# Model Comparison -- NYC 311 (primary dataset)\n\n")
    out.write("Generated by `src/evaluate_models.py`. Every figure below is "
              "produced by an executed training run; none is estimated.\n\n")

    for split in comparison["split"].unique():
        subset = comparison[comparison["split"] == split].copy()
        out.write(f"## Split {SPLIT_LABELS.get(split, split)}\n\n")

        table = subset[[
            "model_label", "n_test", "accuracy",
            "precision_macro", "recall_macro", "f1_macro",
            "precision_weighted", "recall_weighted", "f1_weighted",
            "fit_seconds",
        ]].rename(columns={
            "model_label": "Model", "n_test": "Test rows",
            "accuracy": "Accuracy",
            "precision_macro": "Precision (macro)",
            "recall_macro": "Recall (macro)",
            "f1_macro": "F1 (macro)",
            "precision_weighted": "Precision (wtd)",
            "recall_weighted": "Recall (wtd)",
            "f1_weighted": "F1 (wtd)",
            "fit_seconds": "Fit (s)",
        })
        out.write(md_table(table))
        out.write("\n\n")

    # ---------------- The A-vs-B gap ----------------
    if comparison["split"].nunique() == 2:
        pivot = comparison.pivot(index="model_label", columns="split",
                                 values="f1_macro")
        if {"standard", "descriptor_disjoint"} <= set(pivot.columns):
            pivot = pivot.reset_index()
            pivot["generalisation_gap"] = (
                pivot["standard"] - pivot["descriptor_disjoint"]
            ).round(4)
            pivot = pivot.rename(columns={
                "model_label": "Model",
                "standard": "F1 macro (A)",
                "descriptor_disjoint": "F1 macro (B)",
                "generalisation_gap": "Gap (A - B)",
            })
            out.write("## Generalisation gap\n\n")
            out.write("The drop from split A to split B is the cost of "
                      "removing memorisable text. A large gap means the model "
                      "was largely recognising descriptor strings it had "
                      "already seen rather than learning the vocabulary.\n\n")
            out.write(md_table(pivot))
            out.write("\n\n")

    # ---------------- Error analysis ----------------
    out.write("## Dominant misclassification patterns\n\n")
    for stem, table in confusion_notes.items():
        if table.empty:
            continue
        split, model = stem.split("__", 1)
        out.write(f"### {MODEL_LABELS.get(model, model)} "
                  f"-- {SPLIT_LABELS.get(split, split)}\n\n")
        out.write(md_table(table))
        out.write("\n\n")

    (config.REPORTS_METRICS / "model_comparison.md").write_text(
        out.getvalue(), encoding="utf-8"
    )

    summary = {
        "labels": labels,
        "results": comparison.to_dict(orient="records"),
    }
    (config.REPORTS_METRICS / "model_comparison.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )

    print(f"\nWrote comparison table  -> "
          f"{config.REPORTS_METRICS / 'model_comparison.csv'}")
    print(f"Wrote summary           -> "
          f"{config.REPORTS_METRICS / 'model_comparison.md'}")
    print(f"Wrote confusion figures -> {config.REPORTS_FIGURES}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
