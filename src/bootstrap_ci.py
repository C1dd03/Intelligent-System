"""Group bootstrap confidence intervals for the held-out evaluation.

Why groups, not rows
--------------------
The test sets are not made of independent rows. Split A holds 39,487 rows but
only 283 distinct complaint texts; split B holds 59,016 rows but only 88
descriptor groups. Every row in a group shares the same text (A) or the same
descriptor (B), so it also shares the same prediction. An ordinary row-level
bootstrap would treat those near-copies as independent observations and give
intervals that are far too narrow.

The resampling unit here is therefore the group. One bootstrap replicate draws
G groups with replacement from the G groups in the test set and keeps every
row of each drawn group, as many times as the group was drawn (a cluster
bootstrap). Split A resamples distinct complaint texts; split B resamples
descriptor groups, the unit the split itself was made on.

What is computed
----------------
For every (split, model): accuracy and macro-F1 on each of N_RESAMPLES
replicates, scored with the same tested `evaluate_models.compute_metrics`
that produced the reported comparison table, and the 2.5th / 97.5th
percentiles of those replicate scores as a 95% interval. Within a split the
same replicate (the same drawn groups) is used for all four models, so
differences between models are paired.

Paired comparison: Linear SVM minus Logistic Regression on split B, the
selection split, for macro-F1 (the selection metric) and accuracy, each with
its 95% percentile interval and the share of replicates in which the
difference is positive.

Nothing is retrained and no model is loaded. The inputs are the recorded
held-out predictions (models/primary/predictions__<split>.csv) aligned row
for row to the reproduced split, which the script verifies before scoring.

Outputs
-------
    reports/metrics/bootstrap_ci.csv     one row per (split, model, metric)
    reports/metrics/bootstrap_ci.json    the same, plus the paired comparison
    reports/metrics/bootstrap_ci.md      readable summary

Usage
-----
    python src/bootstrap_ci.py
    python src/bootstrap_ci.py --resamples 2000
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone

import numpy as np
import pandas as pd

import config
import evaluate_models
import train_models

N_RESAMPLES = 2_000
CONFIDENCE_LEVEL = 0.95

# split name -> (function that reproduces the split, column that is the
# resampling unit). Both functions are the ones train_models.py used.
SPLITS = {
    "standard": (train_models.split_standard, "complaint_text"),
    "descriptor_disjoint": (train_models.split_descriptor_disjoint, "descriptor_group"),
}
METRICS = ("accuracy", "f1_macro")

PAIRED_SPLIT = "descriptor_disjoint"
PAIRED_MODELS = ("linear_svm", "logistic_regression")   # first minus second

COMPARISON = config.REPORTS_METRICS / "model_comparison.csv"
OUT_CSV = config.REPORTS_METRICS / "bootstrap_ci.csv"
OUT_JSON = config.REPORTS_METRICS / "bootstrap_ci.json"
OUT_MD = config.REPORTS_METRICS / "bootstrap_ci.md"


# ---------------------------------------------------------------------------
# Inputs
# ---------------------------------------------------------------------------

def load_prepared_frame() -> pd.DataFrame:
    """The prepared dataset exactly as train_models.py consumed it."""
    frame = pd.read_csv(config.NYC_CLEAN_CSV)
    frame["complaint_text"] = frame["complaint_text"].astype(str)
    frame["descriptor_group"] = frame["descriptor_group"].fillna("__missing__").astype(str)
    return frame


def align_predictions(
    split: str, test: pd.DataFrame,
) -> tuple[list[str], dict[str, tuple[np.ndarray, np.ndarray]]]:
    """Recorded predictions for `split`, aligned row for row to the reproduced
    test frame, with categories encoded as integer codes.

    The encoding is one-to-one, so every metric is identical to the string
    version; it only makes scoring ~20x faster, which matters over thousands
    of replicates. Raises if any model's recorded y_true differs from the
    reproduced split, because then the predictions could not be paired with
    the groups.
    """
    recorded = pd.read_csv(config.MODELS_PRIMARY / f"predictions__{split}.csv")
    categories = sorted(set(recorded["y_true"]) | set(recorded["y_pred"]))
    code = {category: i for i, category in enumerate(categories)}
    expected = test["category"].tolist()

    aligned = {}
    for model, rows in recorded.groupby("model", sort=False):
        if rows["y_true"].tolist() != expected:
            raise AssertionError(
                f"{split}/{model}: recorded y_true does not match the reproduced split"
            )
        aligned[model] = (
            rows["y_true"].map(code).to_numpy(),
            rows["y_pred"].map(code).to_numpy(),
        )
    return categories, aligned


# ---------------------------------------------------------------------------
# Resampling
# ---------------------------------------------------------------------------

def group_rows(units: pd.Series) -> list[np.ndarray]:
    """Row positions of every resampling unit, in order of first appearance."""
    codes, _ = pd.factorize(units, sort=False)
    order = np.argsort(codes, kind="stable")
    boundaries = np.flatnonzero(np.diff(codes[order])) + 1
    return np.split(order, boundaries)


def draw_groups(rng: np.random.Generator, n_groups: int, n_resamples: int) -> np.ndarray:
    """n_resamples draws, each of n_groups group ids taken with replacement."""
    return rng.integers(0, n_groups, size=(n_resamples, n_groups))


def replicate_rows(rows_by_group: list[np.ndarray], draw: np.ndarray) -> np.ndarray:
    """Row positions making up one replicate: every row of every drawn group,
    a group appearing as many times as it was drawn."""
    return np.concatenate([rows_by_group[g] for g in draw])


def bootstrap_split(
    aligned: dict[str, tuple[np.ndarray, np.ndarray]],
    rows_by_group: list[np.ndarray],
    draws: np.ndarray,
    log_every: int = 0,
) -> dict[str, dict[str, np.ndarray]]:
    """Replicate scores for every model, on the SAME replicates."""
    stats = {model: {metric: np.empty(len(draws)) for metric in METRICS}
             for model in aligned}
    started = time.perf_counter()
    for i, draw in enumerate(draws):
        idx = replicate_rows(rows_by_group, draw)
        for model, (y_true, y_pred) in aligned.items():
            metrics = evaluate_models.compute_metrics(y_true[idx], y_pred[idx])
            for metric in METRICS:
                stats[model][metric][i] = metrics[metric]
        if log_every and (i + 1) % log_every == 0:
            print(f"    {i + 1:>5,} / {len(draws):,} replicates "
                  f"({time.perf_counter() - started:.0f} s)")
    return stats


def percentile_interval(values, level: float = CONFIDENCE_LEVEL) -> tuple[float, float]:
    tail = 100 * (1 - level) / 2
    low, high = np.percentile(values, [tail, 100 - tail])
    return float(low), float(high)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def _fmt(value: float) -> str:
    return f"{value:.4f}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resamples", type=int, default=N_RESAMPLES,
                        help=f"bootstrap replicates per split (default {N_RESAMPLES})")
    args = parser.parse_args()

    for required in (config.NYC_CLEAN_CSV, COMPARISON, *[
        config.MODELS_PRIMARY / f"predictions__{split}.csv" for split in SPLITS
    ]):
        if not required.exists():
            print(f"ERROR: {required} not found.", file=sys.stderr)
            return 1

    config.ensure_directories()
    frame = load_prepared_frame()
    comparison = pd.read_csv(COMPARISON).set_index(["split", "model"])
    rng = np.random.default_rng(config.SEED)

    print(f"Group bootstrap: {args.resamples:,} replicates per split, "
          f"{CONFIDENCE_LEVEL:.0%} percentile intervals, seed {config.SEED}\n")

    records = []
    replicate_stats: dict[str, dict[str, dict[str, np.ndarray]]] = {}
    split_info: dict[str, dict] = {}

    for split, (split_function, unit) in SPLITS.items():
        _, test = split_function(frame)
        categories, aligned = align_predictions(split, test)
        rows_by_group = group_rows(test[unit].reset_index(drop=True))
        n_groups = len(rows_by_group)
        print(f"{split}: {len(test):,} test rows, {n_groups:,} resampling units "
              f"({unit}), {len(aligned)} models, alignment verified")

        draws = draw_groups(rng, n_groups, args.resamples)
        stats = bootstrap_split(aligned, rows_by_group, draws, log_every=500)
        replicate_stats[split] = stats
        split_info[split] = {
            "group_unit": unit,
            "n_groups": int(n_groups),
            "n_test_rows": int(len(test)),
            "categories": categories,
        }

        for model, (y_true, y_pred) in aligned.items():
            point = evaluate_models.compute_metrics(y_true, y_pred)
            for metric in METRICS:
                # Guard: the point estimate must be the reported number.
                reported = float(comparison.loc[(split, model), metric])
                if round(point[metric], 4) != reported:
                    raise AssertionError(
                        f"{split}/{model}/{metric}: recomputed {point[metric]:.4f} "
                        f"!= reported {reported:.4f}"
                    )
                low, high = percentile_interval(stats[model][metric])
                records.append({
                    "split": split,
                    "model": model,
                    "model_label": evaluate_models.MODEL_LABELS.get(model, model),
                    "metric": metric,
                    "point_estimate": reported,
                    "ci_low": round(low, 4),
                    "ci_high": round(high, 4),
                    "ci_width": round(high - low, 4),
                    "bootstrap_mean": round(float(np.mean(stats[model][metric])), 4),
                    "bootstrap_sd": round(float(np.std(stats[model][metric], ddof=1)), 4),
                    "n_resamples": int(args.resamples),
                    "group_unit": unit,
                    "n_groups": int(n_groups),
                    "n_test_rows": int(len(test)),
                })
        print()

    results = pd.DataFrame(records)
    results.to_csv(OUT_CSV, index=False)

    # ---- paired comparison on the selection split ----
    first, second = PAIRED_MODELS
    paired = {}
    for metric in METRICS:
        diff = (replicate_stats[PAIRED_SPLIT][first][metric]
                - replicate_stats[PAIRED_SPLIT][second][metric])
        point = (float(comparison.loc[(PAIRED_SPLIT, first), metric])
                 - float(comparison.loc[(PAIRED_SPLIT, second), metric]))
        low, high = percentile_interval(diff)
        paired[metric] = {
            "point_difference": round(point, 4),
            "ci_low": round(low, 4),
            "ci_high": round(high, 4),
            "share_of_replicates_positive": round(float((diff > 0).mean()), 4),
            "interval_excludes_zero": bool(low > 0 or high < 0),
        }

    summary = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "method": (
            "cluster (group) percentile bootstrap: draw n_groups groups with "
            "replacement, keep every row of each drawn group; the same "
            "replicate scores all models within a split"
        ),
        "seed": config.SEED,
        "n_resamples": int(args.resamples),
        "confidence_level": CONFIDENCE_LEVEL,
        "scored_with": "evaluate_models.compute_metrics on the recorded predictions",
        "splits": split_info,
        "intervals": records,
        "paired_comparison": {
            "split": PAIRED_SPLIT,
            "difference": f"{first} minus {second}",
            "metrics": paired,
        },
    }
    OUT_JSON.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    # ---- Markdown ----
    lines = [
        "# Group bootstrap confidence intervals -- NYC 311 (primary dataset)",
        "",
        f"Generated by `src/bootstrap_ci.py` ({summary['created_at_utc']}). "
        "Nothing is retrained: the inputs are the recorded held-out predictions "
        "(`models/primary/predictions__<split>.csv`), aligned row for row to "
        f"the reproduced splits (seed {config.SEED}) and scored with the same "
        "`evaluate_models.compute_metrics` that produced `model_comparison.csv`.",
        "",
        "## Method",
        "",
        "The test sets are made of repeated phrasings, not independent rows, so "
        "the resampling unit is the group: every row of a drawn group is kept, "
        "as many times as the group was drawn (cluster bootstrap). Split A "
        "resamples distinct complaint texts; split B resamples descriptor "
        "groups, the unit the split was made on. "
        f"{args.resamples:,} replicates per split; the interval is the "
        f"{100 * (1 - CONFIDENCE_LEVEL) / 2:g}th to "
        f"{100 - 100 * (1 - CONFIDENCE_LEVEL) / 2:g}th percentile of the replicate "
        "scores. Within a split the same replicate scores all four models, so "
        "the paired comparison below uses matched resamples.",
        "",
    ]
    for split in SPLITS:
        info = split_info[split]
        lines += [
            f"## Split {evaluate_models.SPLIT_LABELS.get(split, split)}",
            "",
            f"Unit: {info['group_unit']} -- {info['n_groups']:,} units, "
            f"{info['n_test_rows']:,} rows.",
            "",
            "| Model | Accuracy | 95% CI | Macro-F1 | 95% CI |",
            "|---|---|---|---|---|",
        ]
        subset = results[results["split"] == split].set_index(["model", "metric"])
        for model in evaluate_models.MODEL_LABELS:
            if (model, "accuracy") not in subset.index:
                continue
            acc = subset.loc[(model, "accuracy")]
            f1 = subset.loc[(model, "f1_macro")]
            lines.append(
                f"| {evaluate_models.MODEL_LABELS[model]} | {_fmt(acc['point_estimate'])} | "
                f"[{_fmt(acc['ci_low'])}, {_fmt(acc['ci_high'])}] | "
                f"{_fmt(f1['point_estimate'])} | "
                f"[{_fmt(f1['ci_low'])}, {_fmt(f1['ci_high'])}] |"
            )
        lines.append("")

    lines += [
        f"## Paired comparison on split {evaluate_models.SPLIT_LABELS.get(PAIRED_SPLIT, PAIRED_SPLIT)}",
        "",
        f"{evaluate_models.MODEL_LABELS[first]} minus "
        f"{evaluate_models.MODEL_LABELS[second]}, same resampled groups.",
        "",
        "| Metric | Point difference | 95% CI | Share of replicates > 0 | Interval excludes 0 |",
        "|---|---|---|---|---|",
    ]
    for metric in METRICS:
        p = paired[metric]
        lines.append(
            f"| {metric} | {p['point_difference']:+.4f} | "
            f"[{p['ci_low']:+.4f}, {p['ci_high']:+.4f}] | "
            f"{p['share_of_replicates_positive']:.1%} | "
            f"{'yes' if p['interval_excludes_zero'] else 'no'} |"
        )
    lines.append("")
    OUT_MD.write_text("\n".join(lines), encoding="utf-8")

    # ---- console summary ----
    print("Intervals (point [95% CI]):")
    for split in SPLITS:
        print(f"  {split}")
        subset = results[results["split"] == split].set_index(["model", "metric"])
        for model in evaluate_models.MODEL_LABELS:
            if (model, "accuracy") not in subset.index:
                continue
            acc = subset.loc[(model, "accuracy")]
            f1 = subset.loc[(model, "f1_macro")]
            print(f"    {evaluate_models.MODEL_LABELS[model]:<20} "
                  f"acc {_fmt(acc['point_estimate'])} [{_fmt(acc['ci_low'])}, {_fmt(acc['ci_high'])}]   "
                  f"macro-F1 {_fmt(f1['point_estimate'])} [{_fmt(f1['ci_low'])}, {_fmt(f1['ci_high'])}]")
    print(f"\nPaired, {PAIRED_SPLIT}: {first} minus {second}")
    for metric, p in paired.items():
        print(f"    {metric:<9} {p['point_difference']:+.4f} "
              f"[{p['ci_low']:+.4f}, {p['ci_high']:+.4f}]  "
              f"positive in {p['share_of_replicates_positive']:.1%} of replicates; "
              f"interval excludes 0: {p['interval_excludes_zero']}")

    print(f"\nWrote {OUT_CSV}\nWrote {OUT_JSON}\nWrote {OUT_MD}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
