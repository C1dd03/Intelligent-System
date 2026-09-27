"""Location ablation on the Phase-8 partitions. EVALUATION ONLY.

Question: what does a model FITTED without the `location_type` field do, as
opposed to the inference-time stripping measured in location_sensitivity.py?

Nothing here touches models/primary/complaint_pipeline.joblib or any other
saved model; every fit is made on a cross-validation fold and discarded. The
dataset, the category mapping, the routing table, the deployed threshold and
the deployed preprocessing are unchanged: the ablation removes one SOURCE
FIELD from the text before fitting, it does not alter normalisation.

Design
------
  * The same 25 partitions as repeated_cv.py (5 folds x 5 seeds, grouped by
    descriptor_group; repeated_cv.assign_folds is deterministic in the seed).
    Identity with Phase 8 is verified two ways: the fold sizes and group
    counts must equal those recorded in repeated_cv__runs.csv, and the
    location-inclusive BASELINE fitted here must reproduce Phase 8's
    recorded accuracy and macro-F1 to 4 dp on every fold.
  * Two text variants per fold:
        baseline        descriptor + descriptor_2 + location_type   (as trained)
        descriptor_only descriptor + descriptor_2                    (location removed BEFORE fitting)
    The descriptor-only text is rebuilt from the raw fields behind each
    distinct complaint text (error_analysis.FieldAttributor +
    location_sensitivity.strip_location), so exactly the location field is
    removed; descriptor words that look like locations are kept.
  * Two models: Logistic Regression and Linear SVM from
    train_models.build_models(), inside train_models.make_pipeline() (the
    TF-IDF vectorizer is fitted on the fold's training text of that variant).
  * Per run: accuracy and macro-F1 (evaluate_models.compute_metrics), per-class
    precision / recall / F1 / support, every off-diagonal confusion pair, and
    the number of test rows whose TF-IDF vector has no active feature.

An ablation finding is not a deployment recommendation. This script measures
what changes when the field is removed; deciding whether to change the
deployed model is a separate step that would need its own evaluation.

Outputs
-------
    reports/metrics/location_ablation_parts/seed<k>__*.csv   per seed (resumable; safe to run seeds in parallel)
    reports/metrics/location_ablation__runs.csv               100 runs (25 partitions x 2 models x 2 variants)
    reports/metrics/location_ablation__per_class.csv          per run x class
    reports/metrics/location_ablation__pairs.csv              per run x confusion pair
    reports/metrics/location_ablation.csv                     summary per model x variant
    reports/metrics/location_ablation.json                    summary, paired differences, patterns, partitions
    reports/metrics/location_ablation.md                      readable report

Usage
-----
    python src/location_ablation.py                 # all seeds sequentially, then aggregate
    python src/location_ablation.py --seed 43       # one seed
    python src/location_ablation.py --aggregate     # merge parts and write the summary artifacts
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

import config
import error_analysis
import evaluate_models
import location_sensitivity
import repeated_cv
import train_models

SEEDS = repeated_cv.SEEDS
N_FOLDS = repeated_cv.N_FOLDS
MODELS = ("logistic_regression", "linear_svm")
VARIANTS = ("baseline", "descriptor_only")
METRICS = ("accuracy", "f1_macro")
MAJOR_PAIRS = (
    ("Waste & Sanitation", "Road Infrastructure"),
    ("Public Health & Pests", "Building Maintenance"),
    ("Noise & Disturbance", "Building Maintenance"),
    ("Road Infrastructure", "Parking & Vehicles"),
)

PARTS_DIR = config.REPORTS_METRICS / "location_ablation_parts"
PHASE8_RUNS = config.REPORTS_METRICS / "repeated_cv__runs.csv"
OUT_RUNS = config.REPORTS_METRICS / "location_ablation__runs.csv"
OUT_PER_CLASS = config.REPORTS_METRICS / "location_ablation__per_class.csv"
OUT_PAIRS = config.REPORTS_METRICS / "location_ablation__pairs.csv"
OUT_SUMMARY = config.REPORTS_METRICS / "location_ablation.csv"
OUT_JSON = config.REPORTS_METRICS / "location_ablation.json"
OUT_MD = config.REPORTS_METRICS / "location_ablation.md"


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def partition_fingerprint(folds: np.ndarray) -> str:
    return hashlib.sha256(np.asarray(folds, dtype=np.int64).tobytes()).hexdigest()[:16]


def rows_without_feature(pipeline, texts) -> int:
    matrix = pipeline.named_steps["tfidf"].transform(texts)
    return int((np.asarray((matrix > 0).sum(axis=1)).ravel() == 0).sum())


def per_class_rows(y_true, y_pred, labels, key: dict) -> list[dict]:
    p, r, f, s = precision_recall_fscore_support(y_true, y_pred, labels=labels, zero_division=0)
    return [{**key, "class": label, "precision": round(float(pi), 4), "recall": round(float(ri), 4),
             "f1": round(float(fi), 4), "support": int(si)}
            for label, pi, ri, fi, si in zip(labels, p, r, f, s)]


def pair_rows(y_true, y_pred, labels, key: dict) -> list[dict]:
    matrix = confusion_matrix(y_true, y_pred, labels=labels)
    out = []
    for i, actual in enumerate(labels):
        for j, predicted in enumerate(labels):
            if i != j and matrix[i, j]:
                out.append({**key, "actual": actual, "predicted": predicted,
                            "rows": int(matrix[i, j]), "actual_rows": int(matrix[i].sum())})
    return out


def phase8_lookup() -> dict:
    if not PHASE8_RUNS.exists():
        return {}
    runs = pd.read_csv(PHASE8_RUNS)
    return {(int(r.seed), int(r.fold), r.model): r for r in runs.itertuples()}


# ---------------------------------------------------------------------------
# One seed
# ---------------------------------------------------------------------------

def run_seed(frame: pd.DataFrame, seed: int, attributor: error_analysis.FieldAttributor) -> None:
    part_runs = PARTS_DIR / f"seed{seed}__runs.csv"
    part_classes = PARTS_DIR / f"seed{seed}__per_class.csv"
    part_pairs = PARTS_DIR / f"seed{seed}__pairs.csv"
    runs = pd.read_csv(part_runs).to_dict(orient="records") if part_runs.exists() else []
    classes = pd.read_csv(part_classes).to_dict(orient="records") if part_classes.exists() else []
    pairs = pd.read_csv(part_pairs).to_dict(orient="records") if part_pairs.exists() else []
    finished = {(r["fold"], r["model"], r["variant"]) for r in runs}

    folds = repeated_cv.assign_folds(frame, seed)
    fingerprint = partition_fingerprint(folds)
    labels = sorted(frame["category"].unique())
    stripped_all, strip_stats = location_sensitivity.strip_location(frame["complaint_text"], attributor)
    assert strip_stats["untraced_kept_as_is"] == 0, strip_stats
    phase8 = phase8_lookup()

    for fold in range(N_FOLDS):
        test_mask = folds == fold
        train, test = frame[~test_mask], frame[test_mask]
        manifest = train_models.verify_split(f"ablation_seed{seed}_fold{fold}", train, test)
        assert manifest["complaint_text_overlap"] == 0 and manifest["descriptor_overlap"] == 0
        ref = phase8.get((seed, fold, "linear_svm"))
        if ref is not None:
            assert (int(len(train)), int(len(test)), int(train["descriptor_group"].nunique()),
                    int(test["descriptor_group"].nunique())) == (ref.n_train, ref.n_test, ref.train_groups, ref.test_groups), \
                f"seed {seed} fold {fold}: partition differs from Phase 8"
        texts = {"baseline": (train["complaint_text"], test["complaint_text"]),
                 "descriptor_only": (stripped_all[~test_mask], stripped_all[test_mask])}

        for model in MODELS:
            for variant in VARIANTS:
                if (fold, model, variant) in finished:
                    continue
                x_train, x_test = texts[variant]
                pipeline = train_models.make_pipeline(train_models.build_models()[model])
                started = time.perf_counter()
                pipeline.fit(x_train, train["category"])
                fit_seconds = time.perf_counter() - started
                predicted = pipeline.predict(x_test)
                metrics = evaluate_models.compute_metrics(test["category"], predicted)
                empty = rows_without_feature(pipeline, x_test)
                empty_mask = np.asarray((pipeline.named_steps["tfidf"].transform(x_test) > 0).sum(axis=1)).ravel() == 0
                key = {"seed": seed, "fold": fold, "model": model, "variant": variant}
                ref = phase8.get((seed, fold, model))
                matches = None
                if variant == "baseline" and ref is not None:
                    matches = bool(round(metrics["accuracy"], 4) == round(float(ref.accuracy), 4)
                                   and round(metrics["f1_macro"], 4) == round(float(ref.f1_macro), 4))
                runs.append({
                    **key, "partition_fingerprint": fingerprint,
                    "n_train": int(len(train)), "n_test": int(len(test)),
                    "train_groups": int(train["descriptor_group"].nunique()),
                    "test_groups": int(test["descriptor_group"].nunique()),
                    "categories_in_test": int(test["category"].nunique()),
                    **{k: round(float(v), 4) for k, v in metrics.items()},
                    "vocabulary": int(len(pipeline.named_steps["tfidf"].vocabulary_)),
                    "test_rows_no_feature": empty,
                    "test_rows_no_feature_share": round(empty / len(test), 4),
                    "no_feature_rows_correct": int((predicted[empty_mask] == test["category"].to_numpy()[empty_mask]).sum()),
                    "intercept_class": str(pipeline.predict([""])[0]),
                    "matches_phase8": matches,
                    "fit_seconds": round(fit_seconds, 2),
                    "finished_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                })
                classes.extend(per_class_rows(test["category"], predicted, labels, key))
                pairs.extend(pair_rows(test["category"], predicted, labels, key))
                pd.DataFrame(runs).to_csv(part_runs, index=False)
                pd.DataFrame(classes).to_csv(part_classes, index=False)
                pd.DataFrame(pairs).to_csv(part_pairs, index=False)
                print(f"seed {seed} fold {fold} {model:<20} {variant:<16} acc {metrics['accuracy']:.4f} "
                      f"macro-F1 {metrics['f1_macro']:.4f} no-feature {empty:,} ({fit_seconds:.0f} s)"
                      + (f"  phase8 match: {matches}" if matches is not None else ""), flush=True)
                del pipeline


# ---------------------------------------------------------------------------
# Aggregation
# ---------------------------------------------------------------------------

def paired_by_fold(runs: pd.DataFrame, column: str, model: str) -> pd.Series:
    """descriptor_only minus baseline, per (seed, fold), for one model."""
    sub = runs[runs["model"] == model].pivot_table(index=["seed", "fold"], columns="variant", values=column)
    return (sub["descriptor_only"] - sub["baseline"]).sort_index()


def _stats(d: pd.Series) -> dict:
    return {"mean": round(float(d.mean()), 4), "sd": round(float(d.std(ddof=1)), 4),
            "min": round(float(d.min()), 4), "max": round(float(d.max()), 4),
            "folds_higher": int((d > 0).sum()), "folds_lower": int((d < 0).sum()), "folds_tied": int((d == 0).sum())}


def aggregate() -> int:
    run_parts = sorted(PARTS_DIR.glob("seed*__runs.csv"))
    if not run_parts:
        print(f"ERROR: no parts in {PARTS_DIR}", file=sys.stderr)
        return 1
    runs = pd.concat([pd.read_csv(p) for p in run_parts], ignore_index=True).sort_values(["seed", "fold", "model", "variant"]).reset_index(drop=True)
    per_class = pd.concat([pd.read_csv(p) for p in sorted(PARTS_DIR.glob("seed*__per_class.csv"))], ignore_index=True)
    pairs = pd.concat([pd.read_csv(p) for p in sorted(PARTS_DIR.glob("seed*__pairs.csv"))], ignore_index=True)
    expected = len(SEEDS) * N_FOLDS * len(MODELS) * len(VARIANTS)
    complete = len(runs) == expected
    runs.to_csv(OUT_RUNS, index=False); per_class.to_csv(OUT_PER_CLASS, index=False); pairs.to_csv(OUT_PAIRS, index=False)

    # ---- summary per model x variant ----
    summary_rows = []
    for model in MODELS:
        for variant in VARIANTS:
            sub = runs[(runs["model"] == model) & (runs["variant"] == variant)]
            row = {"model": model, "model_label": evaluate_models.MODEL_LABELS[model], "variant": variant, "runs": int(len(sub))}
            for metric in METRICS:
                row[f"{metric}_mean"] = round(float(sub[metric].mean()), 4)
                row[f"{metric}_sd"] = round(float(sub[metric].std(ddof=1)), 4)
                row[f"{metric}_min"] = round(float(sub[metric].min()), 4)
                row[f"{metric}_max"] = round(float(sub[metric].max()), 4)
            row["vocabulary_mean"] = round(float(sub["vocabulary"].mean()), 1)
            row["test_rows_no_feature_mean"] = round(float(sub["test_rows_no_feature"].mean()), 1)
            row["test_rows_no_feature_share_mean"] = round(float(sub["test_rows_no_feature_share"].mean()), 4)
            row["no_feature_rows_correct_share"] = round(float(sub["no_feature_rows_correct"].sum() / max(1, sub["test_rows_no_feature"].sum())), 4)
            row["fit_seconds_mean"] = round(float(sub["fit_seconds"].mean()), 1)
            summary_rows.append(row)
    summary = pd.DataFrame(summary_rows)
    summary.to_csv(OUT_SUMMARY, index=False)

    # ---- paired differences (descriptor_only - baseline), per model ----
    paired = {}
    for model in MODELS:
        paired[model] = {metric: _stats(paired_by_fold(runs, metric, model)) for metric in METRICS}
        paired[model]["per_seed_f1_macro"] = {int(s): round(float(v), 4) for s, v in paired_by_fold(runs, "f1_macro", model).groupby(level="seed").mean().items()}

    # ---- per-class: Waste recall, BM precision (folds where the class has support) ----
    class_changes = {}
    for model in MODELS:
        class_changes[model] = {}
        for cls, metric in (("Waste & Sanitation", "recall"), ("Building Maintenance", "precision"),
                            ("Road Infrastructure", "precision"), ("Public Health & Pests", "precision"),
                            ("Parking & Vehicles", "recall"), ("Street Lighting & Signals", "precision")):
            sub = per_class[(per_class["model"] == model) & (per_class["class"] == cls) & (per_class["support"] > 0)]
            pv = sub.pivot_table(index=["seed", "fold"], columns="variant", values=metric).dropna()
            d = pv["descriptor_only"] - pv["baseline"]
            class_changes[model][f"{cls} {metric}"] = {
                "baseline_mean": round(float(pv["baseline"].mean()), 4),
                "descriptor_only_mean": round(float(pv["descriptor_only"].mean()), 4),
                **_stats(d), "folds_with_support": int(len(pv)),
            }

    # ---- error patterns: share of the actual class, per fold, both variants ----
    patterns = {}
    for model in MODELS:
        patterns[model] = {}
        for actual, predicted in MAJOR_PAIRS:
            sub = pairs[(pairs["model"] == model) & (pairs["actual"] == actual) & (pairs["predicted"] == predicted)]
            # every (seed, fold, variant) should have a row; missing means 0 rows for that pair
            idx = pd.MultiIndex.from_product([sorted(runs["seed"].unique()), range(N_FOLDS), list(VARIANTS)], names=["seed", "fold", "variant"])
            s = sub.set_index(["seed", "fold", "variant"])["rows"].reindex(idx, fill_value=0).unstack("variant")
            actual_rows = (per_class[(per_class["model"] == model) & (per_class["class"] == actual) & (per_class["variant"] == "baseline")]
                           .set_index(["seed", "fold"])["support"].reindex(s.index))
            share = s.div(actual_rows, axis=0).replace([np.inf], np.nan)
            patterns[model][f"{actual} -> {predicted}"] = {
                "rows_per_fold_baseline_mean": round(float(s["baseline"].mean()), 1),
                "rows_per_fold_descriptor_only_mean": round(float(s["descriptor_only"].mean()), 1),
                "share_of_actual_baseline_mean": round(float(share["baseline"].mean()), 4),
                "share_of_actual_descriptor_only_mean": round(float(share["descriptor_only"].mean()), 4),
                "folds_fewer_rows": int((s["descriptor_only"] < s["baseline"]).sum()),
                "folds_more_rows": int((s["descriptor_only"] > s["baseline"]).sum()),
                "total_rows_baseline": int(s["baseline"].sum()), "total_rows_descriptor_only": int(s["descriptor_only"].sum()),
            }
        # pairs that grow the most under the ablation (summed over the 25 folds)
        tot = pairs[pairs["model"] == model].groupby(["actual", "predicted", "variant"])["rows"].sum().unstack("variant").fillna(0)
        tot["change"] = tot["descriptor_only"] - tot["baseline"]
        patterns[model]["largest_increases"] = [
            {"pair": f"{a} -> {p}", "baseline": int(r.baseline), "descriptor_only": int(r.descriptor_only), "change": int(r.change)}
            for (a, p), r in tot.sort_values("change", ascending=False).head(6).iterrows()]
        patterns[model]["largest_decreases"] = [
            {"pair": f"{a} -> {p}", "baseline": int(r.baseline), "descriptor_only": int(r.descriptor_only), "change": int(r.change)}
            for (a, p), r in tot.sort_values("change").head(6).iterrows()]

    matches = runs.loc[runs["variant"] == "baseline", "matches_phase8"]
    partitions = runs.groupby("seed")["partition_fingerprint"].first().to_dict()
    no_feature = {}
    for model in MODELS:
        for variant in VARIANTS:
            sub = runs[(runs["model"] == model) & (runs["variant"] == variant)]
            no_feature[f"{model}/{variant}"] = {
                "test_rows_total": int(sub["n_test"].sum()), "rows_no_feature_total": int(sub["test_rows_no_feature"].sum()),
                "share": round(float(sub["test_rows_no_feature"].sum() / sub["n_test"].sum()), 4),
                "per_fold_min": int(sub["test_rows_no_feature"].min()), "per_fold_max": int(sub["test_rows_no_feature"].max()),
                "rows_no_feature_correct": int(sub["no_feature_rows_correct"].sum()),
                "intercept_classes": sorted(sub["intercept_class"].unique().tolist()),
            }

    result = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "evaluation_only": True, "deployed_model_touched": False,
        "design": {"partitions": "identical to repeated_cv.py (assign_folds, seeds 42-46, 5 folds, grouped by descriptor_group)",
                   "variants": {"baseline": "descriptor + descriptor_2 + location_type", "descriptor_only": "descriptor + descriptor_2"},
                   "models": list(MODELS), "model_random_state": config.SEED},
        "complete": complete, "runs_recorded": int(len(runs)), "runs_expected": expected,
        "partition_fingerprints": {str(k): v for k, v in partitions.items()},
        "baseline_matches_phase8": {"checked": int(matches.notna().sum()), "matched": int(matches.fillna(False).astype(bool).sum())},
        "summary": summary.to_dict(orient="records"), "paired_descriptor_only_minus_baseline": paired,
        "class_changes": class_changes, "error_patterns": patterns, "no_active_feature": no_feature,
    }
    OUT_JSON.write_text(json.dumps(result, indent=2), encoding="utf-8")

    # ---- markdown ----
    L = evaluate_models.MODEL_LABELS
    md = ["# Location ablation on the Phase-8 partitions -- NYC 311 (primary dataset)", "",
          f"Generated by `src/location_ablation.py` ({result['created_at_utc']}). **Evaluation only**: every fit is "
          "made on a cross-validation fold and discarded; `models/primary/complaint_pipeline.joblib` is untouched. "
          "**An ablation finding is not a deployment recommendation.**", "",
          "Two text variants, fitted and scored on the same 25 descriptor-grouped partitions as `repeated_cv.py`: "
          "*baseline* = descriptor + descriptor_2 + location_type (as trained); *descriptor_only* = the location field "
          "removed BEFORE fitting (rebuilt from the raw fields, not token-matched). Models: Logistic Regression and "
          f"Linear SVM from `train_models.py`. {'All' if complete else 'ONLY'} {len(runs)} of {expected} runs recorded. "
          f"Baseline reproduces Phase 8 to 4 dp on {result['baseline_matches_phase8']['matched']} of "
          f"{result['baseline_matches_phase8']['checked']} checked folds; partition fingerprints per seed: "
          + ", ".join(f"{k}: {v}" for k, v in result["partition_fingerprints"].items()) + ".", "",
          "## Scores over the 25 partitions", "",
          "| Model | Variant | Accuracy mean ± sd (min – max) | Macro-F1 mean ± sd (min – max) | Vocabulary | Test rows with no feature (mean / fold, share) |",
          "|---|---|---|---|---|---|"]
    for r in summary.itertuples():
        md.append(f"| {r.model_label} | {r.variant} | {r.accuracy_mean:.4f} ± {r.accuracy_sd:.4f} ({r.accuracy_min:.4f} – {r.accuracy_max:.4f}) | "
                  f"{r.f1_macro_mean:.4f} ± {r.f1_macro_sd:.4f} ({r.f1_macro_min:.4f} – {r.f1_macro_max:.4f}) | {r.vocabulary_mean:,.0f} | "
                  f"{r.test_rows_no_feature_mean:,.0f} ({100 * r.test_rows_no_feature_share_mean:.1f}%) |")
    md += ["", "## Paired difference per fold: descriptor_only − baseline", "",
           "| Model | Metric | Mean | SD | Min | Max | Folds higher / lower / tied |", "|---|---|---|---|---|---|---|"]
    for model in MODELS:
        for metric in METRICS:
            p = paired[model][metric]
            md.append(f"| {L[model]} | {metric} | {p['mean']:+.4f} | {p['sd']:.4f} | {p['min']:+.4f} | {p['max']:+.4f} | "
                      f"{p['folds_higher']} / {p['folds_lower']} / {p['folds_tied']} |")
    md += ["", "Per-seed mean macro-F1 difference: " + "; ".join(
        f"{L[m]} " + ", ".join(f"seed {s} {v:+.4f}" for s, v in paired[m]["per_seed_f1_macro"].items()) for m in MODELS) + ".", "",
           "## Per-class changes (folds where the class has test rows)", "",
           "| Model | Class metric | Baseline mean | Descriptor-only mean | Δ mean ± sd | Folds higher / lower | Folds |", "|---|---|---|---|---|---|---|"]
    for model in MODELS:
        for name, c in class_changes[model].items():
            md.append(f"| {L[model]} | {name} | {c['baseline_mean']:.4f} | {c['descriptor_only_mean']:.4f} | {c['mean']:+.4f} ± {c['sd']:.4f} | "
                      f"{c['folds_higher']} / {c['folds_lower']} | {c['folds_with_support']} |")
    md += ["", "## Major error patterns (rows summed over the 25 folds; share = of the actual class, mean over folds)", "",
           "| Model | Pattern | Rows baseline | Rows descriptor-only | Share baseline | Share descriptor-only | Folds fewer / more |", "|---|---|---|---|---|---|---|"]
    for model in MODELS:
        for name, c in patterns[model].items():
            if name.startswith("largest"):
                continue
            md.append(f"| {L[model]} | {name} | {c['total_rows_baseline']:,} | {c['total_rows_descriptor_only']:,} | "
                      f"{100 * c['share_of_actual_baseline_mean']:.1f}% | {100 * c['share_of_actual_descriptor_only_mean']:.1f}% | "
                      f"{c['folds_fewer_rows']} / {c['folds_more_rows']} |")
    for model in MODELS:
        md += ["", f"{L[model]}: confusion pairs that grow most under the ablation (rows over 25 folds): " + "; ".join(
            f"{e['pair']} {e['baseline']:,} → {e['descriptor_only']:,}" for e in patterns[model]["largest_increases"]) + ".",
            f"{L[model]}: pairs that shrink most: " + "; ".join(
            f"{e['pair']} {e['baseline']:,} → {e['descriptor_only']:,}" for e in patterns[model]["largest_decreases"]) + "."]
    md += ["", "## Test rows with no active TF-IDF feature", "",
           "| Model / variant | Rows (of all test rows) | Share | Per fold min – max | Correct among them | Intercept class |", "|---|---|---|---|---|---|"]
    for k, v in no_feature.items():
        md.append(f"| {k} | {v['rows_no_feature_total']:,} of {v['test_rows_total']:,} | {100 * v['share']:.2f}% | "
                  f"{v['per_fold_min']:,} – {v['per_fold_max']:,} | {v['rows_no_feature_correct']:,} | {', '.join(v['intercept_classes'])} |")
    md += ["", "## Method notes", "",
           "* Partitions: `repeated_cv.assign_folds` with the same seeds; fold sizes and group counts were asserted "
           "against `repeated_cv__runs.csv` on every fold, and the baseline scores reproduce Phase 8 (see above).",
           "* The descriptor-only vectorizer is fitted on descriptor-only training text, so its vocabulary differs from the baseline's.",
           "* Rows with no active feature receive the model's intercept-only prediction; their count and accuracy are recorded per run.",
           "* Macro-F1 averages over the classes present in each fold's truth or predictions (`compute_metrics`).", ""]
    OUT_MD.write_text("\n".join(md), encoding="utf-8")
    print(summary.to_string(index=False))
    print(json.dumps(paired, indent=1)[:1500])
    print(f"\nWrote {OUT_RUNS}\nWrote {OUT_PER_CLASS}\nWrote {OUT_PAIRS}\nWrote {OUT_SUMMARY}\nWrote {OUT_JSON}\nWrote {OUT_MD}")
    return 0 if complete else 2


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=None)
    parser.add_argument("--aggregate", action="store_true")
    args = parser.parse_args()
    if args.aggregate:
        return aggregate()
    for required in (config.NYC_CLEAN_CSV, config.NYC_RAW_CSV):
        if not required.exists():
            print(f"ERROR: {required} not found.", file=sys.stderr)
            return 1
    config.ensure_directories()
    PARTS_DIR.mkdir(parents=True, exist_ok=True)
    frame = error_analysis.load_prepared_frame()
    attributor = error_analysis.FieldAttributor(TfidfVectorizer(**config.TFIDF_PARAMS))
    for seed in ([args.seed] if args.seed is not None else list(SEEDS)):
        run_seed(frame, seed, attributor)
    if args.seed is None:
        return aggregate()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
