"""Repeated grouped cross-validation of the four classifiers. EVALUATION ONLY.

Nothing here touches models/primary/complaint_pipeline.joblib or any other
saved model. Every fit is made on a cross-validation fold, scored on its
held-out fold, and discarded.

Design
------
  * 5 folds x 5 seeds = 25 train/test partitions of the prepared dataset.
  * Folds are grouped by `descriptor_group`: every row of a descriptor lands in
    exactly one fold, so no descriptor (and therefore no complaint text; each
    normalised text belongs to exactly one descriptor group) is ever seen in
    training and scored in testing. This is the split-B regime repeated.
  * The assignment of the 440 descriptor groups to folds is randomised by the
    seed: groups are shuffled, then each is placed in the fold that currently
    holds the fewest rows (keeps folds balanced), then repaired so that every
    category keeps at least one group in every training fold. sklearn's
    StratifiedGroupKFold was NOT used because with this data its folds are
    99.6% identical across seeds (its greedy assignment is decided by group
    sizes; the seed only breaks ties), which would make the repetition
    meaningless.
  * Models, hyperparameters, TF-IDF settings and the model random_state are
    exactly those of train_models.build_models() / make_pipeline(); the seed
    changes only the partition.
  * Each fold is checked with train_models.verify_split (raises on any text or
    descriptor overlap) and scored with evaluate_models.compute_metrics.

Because small categories rest on few descriptor groups (Graffiti & Vandalism
has 3), some test folds contain no rows of a category. compute_metrics then
averages macro scores over the classes present in that fold's truth or
predictions; the per-run record stores how many categories each fold's test
side holds so this can be seen.

Outputs
-------
    reports/metrics/repeated_cv_parts/seed<k>.csv   one row per fold x model (written as runs complete; resumable)
    reports/metrics/repeated_cv__runs.csv           all 100 runs merged
    reports/metrics/repeated_cv.csv                 per-model summary (mean, sd, min, max, first-place counts)
    reports/metrics/repeated_cv.json                summary + rankings + paired Linear SVM vs Logistic Regression
    reports/metrics/repeated_cv.md                  readable report

Usage
-----
    python src/repeated_cv.py                 # all seeds sequentially, then aggregate
    python src/repeated_cv.py --seed 43       # one seed (parts are safe to run in parallel processes)
    python src/repeated_cv.py --aggregate     # merge the parts and write the summary artifacts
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

SEEDS = (42, 43, 44, 45, 46)
N_FOLDS = 5
MODELS = tuple(evaluate_models.MODEL_LABELS)      # logistic_regression, decision_tree, random_forest, linear_svm
METRICS = ("accuracy", "f1_macro")
PAIR = ("linear_svm", "logistic_regression")       # first minus second

PARTS_DIR = config.REPORTS_METRICS / "repeated_cv_parts"
OUT_RUNS = config.REPORTS_METRICS / "repeated_cv__runs.csv"
OUT_SUMMARY = config.REPORTS_METRICS / "repeated_cv.csv"
OUT_JSON = config.REPORTS_METRICS / "repeated_cv.json"
OUT_MD = config.REPORTS_METRICS / "repeated_cv.md"


# ---------------------------------------------------------------------------
# Fold assignment
# ---------------------------------------------------------------------------

def assign_folds(frame: pd.DataFrame, seed: int, n_folds: int = N_FOLDS) -> np.ndarray:
    """Fold id per row. Groups (descriptor_group) are never split.

    1. shuffle the groups with the seed;
    2. place each group, in that order, into the fold with the fewest rows;
    3. repair: if all groups of a category sit in one fold (so the other
       training folds would never see that category), move that category's
       smallest group to the least-populated other fold.
    Deterministic for a given seed.
    """
    rng = np.random.default_rng(seed)
    sizes = frame.groupby("descriptor_group").size()
    groups = list(sizes.index)
    order = rng.permutation(len(groups))
    fold_of: dict[str, int] = {}
    fold_rows = np.zeros(n_folds, dtype=int)
    for i in order:
        g = groups[i]
        k = int(np.argmin(fold_rows))
        fold_of[g] = k
        fold_rows[k] += int(sizes[g])

    category_groups = frame.groupby("category")["descriptor_group"].unique()
    for category, cat_groups in category_groups.items():
        folds_used = {fold_of[g] for g in cat_groups}
        if len(folds_used) == 1 and n_folds > 1:
            only = next(iter(folds_used))
            smallest = min(cat_groups, key=lambda g: int(sizes[g]))
            others = [k for k in range(n_folds) if k != only]
            target = min(others, key=lambda k: fold_rows[k])
            fold_rows[only] -= int(sizes[smallest])
            fold_rows[target] += int(sizes[smallest])
            fold_of[smallest] = target

    return frame["descriptor_group"].map(fold_of).to_numpy()


# ---------------------------------------------------------------------------
# One seed
# ---------------------------------------------------------------------------

def run_seed(frame: pd.DataFrame, seed: int, part_path) -> pd.DataFrame:
    """Fit and score every model on every fold of one seed. Appends each run
    to `part_path` as soon as it finishes and skips runs already recorded."""
    done = pd.read_csv(part_path) if part_path.exists() else pd.DataFrame()
    finished = set(zip(done["fold"], done["model"])) if not done.empty else set()
    folds = assign_folds(frame, seed)
    categories = sorted(frame["category"].unique())
    records = [] if done.empty else done.to_dict(orient="records")

    for fold in range(N_FOLDS):
        test = frame[folds == fold].copy()
        train = frame[folds != fold].copy()
        manifest = train_models.verify_split(f"seed{seed}_fold{fold}", train, test)
        assert manifest["complaint_text_overlap"] == 0 and manifest["descriptor_overlap"] == 0
        cats_train = int(train["category"].nunique()); cats_test = int(test["category"].nunique())
        assert cats_train == len(categories), f"seed {seed} fold {fold}: category missing from training"
        for model in MODELS:
            if (fold, model) in finished:
                continue
            pipeline = train_models.make_pipeline(train_models.build_models()[model])
            started = time.perf_counter()
            pipeline.fit(train["complaint_text"], train["category"])
            fit_seconds = time.perf_counter() - started
            predicted = pipeline.predict(test["complaint_text"])
            metrics = evaluate_models.compute_metrics(test["category"], predicted)
            record = {
                "seed": seed, "fold": fold, "model": model,
                "n_train": int(len(train)), "n_test": int(len(test)),
                "train_groups": int(train["descriptor_group"].nunique()),
                "test_groups": int(test["descriptor_group"].nunique()),
                "categories_in_train": cats_train, "categories_in_test": cats_test,
                **{k: round(float(v), 4) for k, v in metrics.items()},
                "fit_seconds": round(fit_seconds, 2),
                "finished_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            }
            records.append(record)
            pd.DataFrame(records).to_csv(part_path, index=False)
            print(f"seed {seed} fold {fold} {model:<20} acc {metrics['accuracy']:.4f} "
                  f"macro-F1 {metrics['f1_macro']:.4f} ({fit_seconds:.0f} s; test cats {cats_test})", flush=True)
            del pipeline
    return pd.DataFrame(records)


# ---------------------------------------------------------------------------
# Aggregation
# ---------------------------------------------------------------------------

def first_place_counts(runs: pd.DataFrame, metric: str) -> pd.Series:
    """How many of the (seed, fold) runs each model wins on `metric`.
    Ties (equal to 4 dp) count for every tied model."""
    counts = pd.Series(0, index=list(MODELS), dtype=int)
    for _, run in runs.groupby(["seed", "fold"]):
        best = run[metric].max()
        for model in run.loc[run[metric] == best, "model"]:
            counts[model] += 1
    return counts


def mean_rank(runs: pd.DataFrame, metric: str) -> pd.Series:
    ranks = runs.groupby(["seed", "fold"])[metric].rank(ascending=False, method="min")
    return runs.assign(rank=ranks).groupby("model")["rank"].mean().reindex(list(MODELS))


def summarise(runs: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for model in MODELS:
        sub = runs[runs["model"] == model]
        row = {"model": model, "model_label": evaluate_models.MODEL_LABELS[model], "runs": int(len(sub))}
        for metric in METRICS:
            row[f"{metric}_mean"] = round(float(sub[metric].mean()), 4)
            row[f"{metric}_sd"] = round(float(sub[metric].std(ddof=1)), 4)
            row[f"{metric}_min"] = round(float(sub[metric].min()), 4)
            row[f"{metric}_max"] = round(float(sub[metric].max()), 4)
        row["fit_seconds_mean"] = round(float(sub["fit_seconds"].mean()), 1)
        rows.append(row)
    table = pd.DataFrame(rows).set_index("model")
    for metric in METRICS:
        table[f"{metric}_first_places"] = first_place_counts(runs, metric)
        table[f"{metric}_mean_rank"] = mean_rank(runs, metric).round(2)
    return table.reset_index()


def paired(runs: pd.DataFrame, first: str, second: str) -> dict:
    a = runs[runs["model"] == first].set_index(["seed", "fold"]).sort_index()
    b = runs[runs["model"] == second].set_index(["seed", "fold"]).sort_index()
    out = {"difference": f"{first} minus {second}", "runs": int(len(a))}
    for metric in METRICS:
        d = (a[metric] - b[metric]).to_numpy()
        out[metric] = {
            "mean": round(float(d.mean()), 4), "sd": round(float(d.std(ddof=1)), 4),
            "min": round(float(d.min()), 4), "max": round(float(d.max()), 4),
            "runs_first_higher": int((d > 0).sum()), "runs_tied": int((d == 0).sum()),
            "runs_second_higher": int((d < 0).sum()),
            "percentile_2_5": round(float(np.percentile(d, 2.5)), 4),
            "percentile_97_5": round(float(np.percentile(d, 97.5)), 4),
            "per_seed_mean": {int(s): round(float(v), 4) for s, v in (a[metric] - b[metric]).groupby(level="seed").mean().items()},
        }
    return out


def aggregate() -> int:
    parts = sorted(PARTS_DIR.glob("seed*.csv"))
    if not parts:
        print(f"ERROR: no parts in {PARTS_DIR}", file=sys.stderr)
        return 1
    runs = pd.concat([pd.read_csv(p) for p in parts], ignore_index=True)
    expected = len(SEEDS) * N_FOLDS * len(MODELS)
    complete = len(runs) == expected
    runs = runs.sort_values(["seed", "fold", "model"]).reset_index(drop=True)
    runs.to_csv(OUT_RUNS, index=False)
    summary = summarise(runs)
    summary.to_csv(OUT_SUMMARY, index=False)
    pair = paired(runs, *PAIR)

    # per-seed rankings (mean over the seed's folds)
    per_seed = (runs.groupby(["seed", "model"])[list(METRICS)].mean().reset_index())
    seed_rankings = {}
    for seed, sub in per_seed.groupby("seed"):
        seed_rankings[int(seed)] = {
            metric: list(sub.sort_values(metric, ascending=False)["model"]) for metric in METRICS
        }
    coverage = runs.groupby(["seed", "fold"])["categories_in_test"].first()

    comparison_path = config.REPORTS_METRICS / "model_comparison.csv"
    bootstrap_path = config.REPORTS_METRICS / "bootstrap_ci.csv"
    split_b = pd.read_csv(comparison_path).set_index(["split", "model"]) if comparison_path.exists() else None
    boot = pd.read_csv(bootstrap_path).set_index(["split", "model", "metric"]) if bootstrap_path.exists() else None

    result = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "design": {"n_folds": N_FOLDS, "seeds": list(SEEDS), "grouping": "descriptor_group",
                   "fold_assignment": "seeded shuffle + greedy row balance + category repair (see module docstring)",
                   "models": list(MODELS), "model_random_state": config.SEED,
                   "metric_function": "evaluate_models.compute_metrics"},
        "complete": complete, "runs_recorded": int(len(runs)), "runs_expected": expected,
        "descriptor_groups_total": int(runs["train_groups"].iloc[0] + runs["test_groups"].iloc[0]),
        "test_folds_missing_a_category": int((coverage < 10).sum()),
        "summary": summary.to_dict(orient="records"),
        "per_seed_rankings": seed_rankings,
        "paired": pair,
    }
    OUT_JSON.write_text(json.dumps(result, indent=2), encoding="utf-8")

    # ---- markdown ----
    md = ["# Repeated grouped cross-validation -- NYC 311 (primary dataset)", "",
          f"Generated by `src/repeated_cv.py` ({result['created_at_utc']}). **Evaluation only**: every "
          "fit is made on a cross-validation fold and discarded; the deployed pipeline is untouched.", "",
          f"Design: {N_FOLDS} folds x {len(SEEDS)} seeds ({', '.join(map(str, SEEDS))}) = "
          f"{len(SEEDS) * N_FOLDS} partitions of the 203,000 prepared rows, grouped by `descriptor_group` "
          f"({result['descriptor_groups_total']} groups; no descriptor and no complaint text ever spans "
          "train and test -- verified per fold by `train_models.verify_split`). The seed randomises which "
          "groups share a fold (see the module docstring for why sklearn's StratifiedGroupKFold was not "
          "used). Models, hyperparameters and TF-IDF settings are those of `train_models.py`; metrics "
          f"come from `evaluate_models.compute_metrics`. {'All' if complete else 'ONLY'} "
          f"{len(runs)} of {expected} runs recorded.", "",
          "## Results over the 25 partitions", "",
          "| Model | Accuracy mean ± sd | min – max | Macro-F1 mean ± sd | min – max | First places (acc / F1) | Mean rank (acc / F1) | Fit s |",
          "|---|---|---|---|---|---|---|---|"]
    for r in summary.itertuples():
        md.append(f"| {r.model_label} | {r.accuracy_mean:.4f} ± {r.accuracy_sd:.4f} | {r.accuracy_min:.4f} – {r.accuracy_max:.4f} | "
                  f"{r.f1_macro_mean:.4f} ± {r.f1_macro_sd:.4f} | {r.f1_macro_min:.4f} – {r.f1_macro_max:.4f} | "
                  f"{r.accuracy_first_places} / {r.f1_macro_first_places} | {r.accuracy_mean_rank:.2f} / {r.f1_macro_mean_rank:.2f} | {r.fit_seconds_mean:.0f} |")
    md += ["", f"Test folds in which at least one category has no rows: {result['test_folds_missing_a_category']} of "
           f"{len(coverage)} (macro scores there average over the classes present).", "",
           "## Per-seed ranking by macro-F1 (mean over the seed's 5 folds)", "", "| Seed | 1st | 2nd | 3rd | 4th |", "|---|---|---|---|---|"]
    for seed, rk in seed_rankings.items():
        md.append(f"| {seed} | " + " | ".join(evaluate_models.MODEL_LABELS[m] for m in rk["f1_macro"]) + " |")
    md += ["", f"## Paired: {evaluate_models.MODEL_LABELS[PAIR[0]]} minus {evaluate_models.MODEL_LABELS[PAIR[1]]}, same fold", "",
           "| Metric | Mean | SD | Min | Max | Runs SVM higher / tied / LR higher | 2.5th–97.5th pct of the 25 differences |",
           "|---|---|---|---|---|---|---|"]
    for metric in METRICS:
        p = pair[metric]
        md.append(f"| {metric} | {p['mean']:+.4f} | {p['sd']:.4f} | {p['min']:+.4f} | {p['max']:+.4f} | "
                  f"{p['runs_first_higher']} / {p['runs_tied']} / {p['runs_second_higher']} | "
                  f"[{p['percentile_2_5']:+.4f}, {p['percentile_97_5']:+.4f}] |")
    md += ["", "The 25 differences are not independent observations: they come from 5 re-partitions of the "
           "same 440 descriptor groups, so the percentile range is descriptive, not a confidence interval.", ""]
    if split_b is not None:
        md += ["## Comparison with the single split B and its bootstrap interval", "",
               "| Model | Split B accuracy | CV accuracy mean ± sd | Split B macro-F1 | Bootstrap 95% CI (split B) | CV macro-F1 mean ± sd |",
               "|---|---|---|---|---|---|"]
        for r in summary.itertuples():
            sb = split_b.loc[("descriptor_disjoint", r.model)]
            ci = ""
            if boot is not None:
                b = boot.loc[("descriptor_disjoint", r.model, "f1_macro")]
                ci = f"[{b.ci_low:.4f}, {b.ci_high:.4f}]"
            md.append(f"| {r.model_label} | {sb.accuracy:.4f} | {r.accuracy_mean:.4f} ± {r.accuracy_sd:.4f} | "
                      f"{sb.f1_macro:.4f} | {ci} | {r.f1_macro_mean:.4f} ± {r.f1_macro_sd:.4f} |")
        md.append("")
    md += ["## Method notes", "",
           "* Fold assignment: groups shuffled by the seed, each placed in the fold with the fewest rows, "
           "then repaired so every category keeps a group in every training fold. Folds are therefore "
           "balanced in rows, not stratified by class.",
           "* `first places` counts the runs a model wins on the metric (ties at 4 dp count for each tied model); "
           "`mean rank` averages the model's rank (1 = best) over the 25 runs.",
           "* The model `random_state` is the project seed (42) in every run; only the partition changes.", ""]
    OUT_MD.write_text("\n".join(md), encoding="utf-8")
    print(summary.to_string(index=False))
    print(f"\npaired {PAIR[0]} - {PAIR[1]}: " + "; ".join(
        f"{m} mean {pair[m]['mean']:+.4f} sd {pair[m]['sd']:.4f} wins {pair[m]['runs_first_higher']}/{pair['runs']}" for m in METRICS))
    print(f"\nWrote {OUT_RUNS}\nWrote {OUT_SUMMARY}\nWrote {OUT_JSON}\nWrote {OUT_MD}")
    return 0 if complete else 2


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=None, help="run one seed only")
    parser.add_argument("--aggregate", action="store_true", help="merge parts and write the summary")
    args = parser.parse_args()
    if args.aggregate:
        return aggregate()
    if not config.NYC_CLEAN_CSV.exists():
        print(f"ERROR: {config.NYC_CLEAN_CSV} not found.", file=sys.stderr)
        return 1
    config.ensure_directories()
    PARTS_DIR.mkdir(parents=True, exist_ok=True)
    frame = pd.read_csv(config.NYC_CLEAN_CSV)
    frame["complaint_text"] = frame["complaint_text"].astype(str)
    frame["descriptor_group"] = frame["descriptor_group"].fillna("__missing__").astype(str)
    seeds = [args.seed] if args.seed is not None else list(SEEDS)
    for seed in seeds:
        run_seed(frame, seed, PARTS_DIR / f"seed{seed}.csv")
    if args.seed is None:
        return aggregate()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
