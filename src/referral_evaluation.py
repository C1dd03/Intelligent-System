"""Evaluation of a "no active feature -> refer" rule. EVALUATION ONLY.

The rule under evaluation
-------------------------
    If a request's TF-IDF vector has no active learned feature (every token
    is outside the fitted vocabulary), refer it to manual review instead of
    routing it to the class the model's intercepts favour.

Nothing here changes the deployed pipeline, its preprocessing, the threshold
(0.65, read from model_metadata.json), the categories, the routing table or
the dataset, and the rule is NOT implemented in predict.py. The script only
measures what the rule would have done.

Vocabulary of this report
-------------------------
    coverage                share of requests routed automatically
    routing accuracy        accuracy on the automatically routed requests only
    accuracy (all rows)     the usual score, every row counts, referred rows
                            count as wrong for the auto-router and are not
                            credited to it
Referring hard rows raises routing accuracy by construction; that is not an
improvement of the model, and every table shows coverage next to it.

Two evaluations
---------------
A. The existing splits, inference only: the saved split pipelines
   (<split>__<model>.joblib, Linear SVM and Logistic Regression) on the
   recorded test sets of split A (text-grouped) and split B
   (descriptor-disjoint), plus the deployed calibrated pipeline (in-sample)
   and its behaviour on an all-zero vector under the existing threshold.
B. The strict descriptor-grouped partitions of Phases 8-9 (5 folds x 5
   seeds), where the no-feature problem was measured: both models, both text
   variants (baseline = with location_type; descriptor-only = without),
   refitted exactly as in location_ablation.py (each run is asserted to
   reproduce Phase 9's recorded accuracy and macro-F1) and scored with and
   without the rule. Per run the script also computes a MATCHED-COVERAGE
   comparison: the baseline model referring its least-sure rows by margin
   (top decision score minus second for LinearSVC; top probability for
   Logistic Regression) down to the coverage the rule produces on the
   descriptor-only model of the same fold, and the descriptor-only model
   doing the same, so that "rule" and "margin" referral can be compared at
   equal coverage.

Comparison with the existing mechanism
--------------------------------------
The deployed threshold curve (confidence_threshold_curve.csv) is read for
the accuracy the calibrated split-B model reached at the coverage nearest
to each rule's coverage; nothing is re-tuned. Any threshold other than 0.65
mentioned in the outputs is exploratory and is labelled so.

Outputs
-------
    reports/metrics/referral_evaluation__splits.csv        evaluation A, one row per split x model x variant
    reports/metrics/referral_evaluation__splits_classes.csv  evaluation A, per class
    reports/metrics/referral_evaluation_parts/seed<k>*.csv evaluation B, per seed (resumable)
    reports/metrics/referral_evaluation__runs.csv          evaluation B, 100 runs
    reports/metrics/referral_evaluation__classes.csv       evaluation B, per run x class
    reports/metrics/referral_evaluation.csv                evaluation B summary
    reports/metrics/referral_evaluation.json               everything, plus the deployed-model check
    reports/metrics/referral_evaluation.md                 readable report

Usage
-----
    python src/referral_evaluation.py --splits        # evaluation A (fast)
    python src/referral_evaluation.py --seed 43       # evaluation B, one seed (parallel-safe)
    python src/referral_evaluation.py --aggregate     # merge parts, write summary + report
    python src/referral_evaluation.py                 # A, then B for all seeds, then aggregate
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

import config
import error_analysis
import evaluate_models
import location_ablation
import location_sensitivity
import repeated_cv
import train_models

MODELS = ("logistic_regression", "linear_svm")
VARIANTS = ("baseline", "descriptor_only")
SINK_CLASS = "Building Maintenance"
DEPLOYED = config.MODELS_PRIMARY / "complaint_pipeline.joblib"
METADATA = config.MODELS_PRIMARY / "model_metadata.json"
THRESHOLD_CURVE = config.REPORTS_METRICS / "confidence_threshold_curve.csv"
PHASE9_RUNS = location_ablation.OUT_RUNS

PARTS_DIR = config.REPORTS_METRICS / "referral_evaluation_parts"
OUT_SPLITS = config.REPORTS_METRICS / "referral_evaluation__splits.csv"
OUT_SPLITS_CLASSES = config.REPORTS_METRICS / "referral_evaluation__splits_classes.csv"
OUT_RUNS = config.REPORTS_METRICS / "referral_evaluation__runs.csv"
OUT_CLASSES = config.REPORTS_METRICS / "referral_evaluation__classes.csv"
OUT_SUMMARY = config.REPORTS_METRICS / "referral_evaluation.csv"
OUT_JSON = config.REPORTS_METRICS / "referral_evaluation.json"
OUT_MD = config.REPORTS_METRICS / "referral_evaluation.md"


# ---------------------------------------------------------------------------
# The rule, and the measurements around it
# ---------------------------------------------------------------------------

def no_feature_mask(pipeline, texts) -> np.ndarray:
    matrix = pipeline.named_steps["tfidf"].transform(texts)
    return np.asarray((matrix > 0).sum(axis=1)).ravel() == 0


def sureness(pipeline, texts) -> np.ndarray:
    """How sure the model is per row: top probability (predict_proba) or the
    top-2 decision margin (LinearSVC). Used only for matched-coverage
    referral; it is not a calibrated confidence."""
    clf = pipeline.named_steps["clf"]
    x = pipeline.named_steps["tfidf"].transform(texts)
    if hasattr(clf, "predict_proba"):
        return clf.predict_proba(x).max(axis=1)
    scores = clf.decision_function(x)
    part = np.partition(scores, -2, axis=1)
    return part[:, -1] - part[:, -2]


def apply_rule(y_true, y_pred, referred: np.ndarray, labels) -> dict:
    """Score before and after referring the rows in `referred`."""
    y_true = np.asarray(y_true); y_pred = np.asarray(y_pred)
    routed = ~referred
    before = evaluate_models.compute_metrics(y_true, y_pred)
    n = len(y_true)
    out = {
        "n_rows": int(n),
        "accuracy_all_rows": round(before["accuracy"], 4),
        "f1_macro_all_rows": round(before["f1_macro"], 4),
        "referred_rows": int(referred.sum()),
        "coverage": round(float(routed.mean()), 4),
        "referred_wrong": int((referred & (y_pred != y_true)).sum()),    # incorrect automatic assignments avoided
        "referred_right": int((referred & (y_pred == y_true)).sum()),    # correct assignments turned into referrals
        "sink_predicted_before": int((y_pred == SINK_CLASS).sum()),
        "sink_predicted_after": int((y_pred[routed] == SINK_CLASS).sum()),
        "sink_true": int((y_true == SINK_CLASS).sum()),
        "sink_wrong_before": int(((y_pred == SINK_CLASS) & (y_true != SINK_CLASS)).sum()),
        "sink_wrong_after": int(((y_pred[routed] == SINK_CLASS) & (y_true[routed] != SINK_CLASS)).sum()),
    }
    if routed.any():
        after = evaluate_models.compute_metrics(y_true[routed], y_pred[routed])
        out["routing_accuracy_after"] = round(after["accuracy"], 4)
        out["f1_macro_routed_after"] = round(after["f1_macro"], 4)
    else:
        out["routing_accuracy_after"] = None
        out["f1_macro_routed_after"] = None
    # the auto-router's accuracy over ALL rows when referred rows are not credited
    out["auto_accuracy_all_rows_after"] = round(float(((y_pred == y_true) & routed).mean()), 4)
    return out


def per_class_before_after(y_true, y_pred, referred: np.ndarray, labels, key: dict) -> list[dict]:
    y_true = np.asarray(y_true); y_pred = np.asarray(y_pred); routed = ~referred
    pb, rb, fb, sb = precision_recall_fscore_support(y_true, y_pred, labels=labels, zero_division=0)
    pa, ra, fa, sa = precision_recall_fscore_support(y_true[routed], y_pred[routed], labels=labels, zero_division=0)
    rows = []
    for i, label in enumerate(labels):
        rows.append({**key, "class": label, "support": int(sb[i]), "support_routed": int(sa[i]),
                     "referred": int((referred & (y_true == label)).sum()),
                     "precision_before": round(float(pb[i]), 4), "recall_before": round(float(rb[i]), 4), "f1_before": round(float(fb[i]), 4),
                     "precision_after": round(float(pa[i]), 4), "recall_after_routed": round(float(ra[i]), 4), "f1_after_routed": round(float(fa[i]), 4),
                     # recall against ALL rows of the class: referred rows are not credited to the auto-router
                     "recall_after_all_rows": round(float(((y_pred == label) & (y_true == label) & routed).sum() / max(1, sb[i])), 4)})
    return rows


def margin_referral(y_true, y_pred, sure: np.ndarray, coverage: float, labels) -> dict:
    """Refer the least-sure share of rows so that `coverage` remains routed."""
    n = len(y_true)
    n_refer = int(round((1 - coverage) * n))
    order = np.argsort(sure, kind="stable")
    referred = np.zeros(n, dtype=bool)
    referred[order[:n_refer]] = True
    r = apply_rule(y_true, y_pred, referred, labels)
    return {"matched_coverage": round(float(r["coverage"]), 4), "matched_referred_rows": r["referred_rows"],
            "matched_routing_accuracy": r["routing_accuracy_after"], "matched_f1_macro_routed": r["f1_macro_routed_after"],
            "matched_referred_wrong": r["referred_wrong"], "matched_referred_right": r["referred_right"],
            "matched_sink_wrong_after": r["sink_wrong_after"]}


def curve_at_coverage(coverage: float) -> dict | None:
    """The persisted calibrated threshold curve's row nearest to a coverage."""
    if not THRESHOLD_CURVE.exists():
        return None
    curve = pd.read_csv(THRESHOLD_CURVE)
    row = curve.iloc[(curve["coverage"] - coverage).abs().argmin()]
    return {"threshold": float(row["threshold"]), "coverage": float(row["coverage"]),
            "accuracy_on_answered": float(row["accuracy_on_answered"]), "n_referred": int(row["n_referred"])}


# ---------------------------------------------------------------------------
# Evaluation A: existing splits + deployed pipeline (inference only)
# ---------------------------------------------------------------------------

def evaluate_splits(frame: pd.DataFrame, attributor) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    labels = sorted(frame["category"].unique())
    rows, class_rows = [], []
    for split, split_function in error_analysis.SPLITS.items():
        _, test = split_function(frame)
        test = test.reset_index(drop=True)
        stripped, _ = location_sensitivity.strip_location(test["complaint_text"], attributor)
        for model in MODELS:
            pipeline = joblib.load(config.MODELS_PRIMARY / f"{split}__{model}.joblib")
            for variant, texts in (("baseline", test["complaint_text"]), ("descriptor_only_inference", stripped)):
                predicted = pipeline.predict(texts)
                referred = no_feature_mask(pipeline, texts)
                key = {"split": split, "model": model, "variant": variant}
                result = apply_rule(test["category"], predicted, referred, labels)
                curve = curve_at_coverage(result["coverage"])
                rows.append({**key, "intercept_class": str(pipeline.predict([""])[0]), **result,
                             "curve_threshold_at_matched_coverage": curve["threshold"] if curve else None,
                             "curve_accuracy_at_matched_coverage": curve["accuracy_on_answered"] if curve else None})
                class_rows.extend(per_class_before_after(test["category"], predicted, referred, labels, key))
                print(f"A {split:<20} {model:<20} {variant:<27} no-feature {result['referred_rows']:,} "
                      f"({100 * (1 - result['coverage']):.2f}%)  acc all {result['accuracy_all_rows']:.4f} -> routing "
                      f"{result['routing_accuracy_after']:.4f}", flush=True)

    # ---- deployed pipeline: in-sample, and the all-zero vector under the threshold ----
    deployed = joblib.load(DEPLOYED)
    metadata = json.loads(METADATA.read_text(encoding="utf-8"))
    threshold = float(metadata["low_confidence_threshold"])
    empty_proba = deployed.predict_proba([""])[0]
    classes = list(deployed.classes_)
    empty_conf = float(empty_proba.max())
    all_rows_mask = no_feature_mask(deployed, frame["complaint_text"])
    stripped_all, _ = location_sensitivity.strip_location(frame["complaint_text"], attributor)
    stripped_mask = no_feature_mask(deployed, stripped_all)
    deployed_info = {
        "threshold": threshold,
        "empty_vector_prediction": classes[int(empty_proba.argmax())],
        "empty_vector_confidence": round(empty_conf, 4),
        "empty_vector_referred_by_threshold": bool(empty_conf < threshold),
        "margin_below_threshold": round(threshold - empty_conf, 4),
        "prepared_rows_without_feature_in_sample": int(all_rows_mask.sum()),
        "prepared_rows_without_feature_if_location_removed_at_inference": int(stripped_mask.sum()),
        "note": ("The deployed pipeline is refit on all 203,000 rows, so any count on the prepared "
                 "data is in-sample; the all-zero-vector confidence is a property of the calibrators "
                 "and holds for any input with no known token."),
    }
    return pd.DataFrame(rows), pd.DataFrame(class_rows), deployed_info


# ---------------------------------------------------------------------------
# Evaluation B: the grouped partitions (refit, per seed)
# ---------------------------------------------------------------------------

def run_seed(frame: pd.DataFrame, seed: int, attributor) -> None:
    part_runs = PARTS_DIR / f"seed{seed}__runs.csv"
    part_classes = PARTS_DIR / f"seed{seed}__classes.csv"
    runs = pd.read_csv(part_runs).to_dict(orient="records") if part_runs.exists() else []
    classes = pd.read_csv(part_classes).to_dict(orient="records") if part_classes.exists() else []
    finished = {(r["fold"], r["model"]) for r in runs if r["variant"] == "baseline"}
    folds = repeated_cv.assign_folds(frame, seed)
    fingerprint = location_ablation.partition_fingerprint(folds)
    labels = sorted(frame["category"].unique())
    stripped_all, _ = location_sensitivity.strip_location(frame["complaint_text"], attributor)
    phase9 = {}
    if PHASE9_RUNS.exists():
        p9 = pd.read_csv(PHASE9_RUNS)
        phase9 = {(int(r.seed), int(r.fold), r.model, r.variant): r for r in p9.itertuples()}

    for fold in range(repeated_cv.N_FOLDS):
        test_mask = folds == fold
        train, test = frame[~test_mask], frame[test_mask]
        y_test = test["category"].to_numpy()
        texts = {"baseline": (train["complaint_text"], test["complaint_text"]),
                 "descriptor_only": (stripped_all[~test_mask], stripped_all[test_mask])}
        for model in MODELS:
            if (fold, model) in finished:
                continue
            fitted = {}
            for variant in ("descriptor_only", "baseline"):     # descriptor-only first: its rule coverage is the match target
                x_train, x_test = texts[variant]
                pipeline = train_models.make_pipeline(train_models.build_models()[model])
                started = time.perf_counter()
                pipeline.fit(x_train, train["category"])
                fit_seconds = time.perf_counter() - started
                predicted = pipeline.predict(x_test)
                referred = no_feature_mask(pipeline, x_test)
                sure = sureness(pipeline, x_test)
                key = {"seed": seed, "fold": fold, "model": model, "variant": variant}
                result = apply_rule(y_test, predicted, referred, labels)
                ref = phase9.get((seed, fold, model, variant))
                matches = None if ref is None else bool(
                    result["accuracy_all_rows"] == round(float(ref.accuracy), 4)
                    and result["f1_macro_all_rows"] == round(float(ref.f1_macro), 4))
                fitted[variant] = {"predicted": predicted, "sure": sure, "referred": referred}
                runs.append({**key, "partition_fingerprint": fingerprint, "n_test": int(len(test)),
                             "categories_in_test": int(test["category"].nunique()),
                             "intercept_class": str(pipeline.predict([""])[0]), **result,
                             "matches_phase9": matches, "fit_seconds": round(fit_seconds, 2),
                             "finished_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds")})
                classes.extend(per_class_before_after(y_test, predicted, referred, labels, key))
                print(f"B seed {seed} fold {fold} {model:<20} {variant:<16} no-feature {result['referred_rows']:,} "
                      f"({100 * (1 - result['coverage']):.1f}%)  acc all {result['accuracy_all_rows']:.4f} -> routing "
                      f"{result['routing_accuracy_after']:.4f} ({fit_seconds:.0f} s)"
                      + (f"  phase9 match: {matches}" if matches is not None else ""), flush=True)
                del pipeline
            # matched coverage: both variants referring by margin down to the descriptor-only rule's coverage
            target = 1 - fitted["descriptor_only"]["referred"].mean()
            for variant in VARIANTS:
                f = fitted[variant]
                m = margin_referral(y_test, f["predicted"], f["sure"], target, labels)
                for r in runs:
                    if r["seed"] == seed and r["fold"] == fold and r["model"] == model and r["variant"] == variant:
                        r.update(m)
            pd.DataFrame(runs).to_csv(part_runs, index=False)
            pd.DataFrame(classes).to_csv(part_classes, index=False)


# ---------------------------------------------------------------------------
# Aggregation
# ---------------------------------------------------------------------------

def _ms(s: pd.Series) -> str:
    return f"{s.mean():.4f} ± {s.std(ddof=1):.4f}"


def aggregate(deployed_info: dict | None = None) -> int:
    parts = sorted(PARTS_DIR.glob("seed*__runs.csv"))
    if not parts or not OUT_SPLITS.exists():
        print("ERROR: parts or the split evaluation are missing; run --splits and the seeds first.", file=sys.stderr)
        return 1
    runs = pd.concat([pd.read_csv(p) for p in parts], ignore_index=True).sort_values(["seed", "fold", "model", "variant"]).reset_index(drop=True)
    classes = pd.concat([pd.read_csv(p) for p in sorted(PARTS_DIR.glob("seed*__classes.csv"))], ignore_index=True)
    splits = pd.read_csv(OUT_SPLITS)
    split_classes = pd.read_csv(OUT_SPLITS_CLASSES)
    expected = len(repeated_cv.SEEDS) * repeated_cv.N_FOLDS * len(MODELS) * len(VARIANTS)
    complete = len(runs) == expected
    runs.to_csv(OUT_RUNS, index=False); classes.to_csv(OUT_CLASSES, index=False)
    L = evaluate_models.MODEL_LABELS
    if deployed_info is None and OUT_JSON.exists():
        deployed_info = json.loads(OUT_JSON.read_text(encoding="utf-8")).get("deployed", {})

    summary_rows = []
    for model in MODELS:
        for variant in VARIANTS:
            s = runs[(runs["model"] == model) & (runs["variant"] == variant)]
            summary_rows.append({
                "model": model, "model_label": L[model], "variant": variant, "runs": int(len(s)),
                "no_feature_rows_total": int(s["referred_rows"].sum()), "test_rows_total": int(s["n_rows"].sum()),
                "no_feature_share": round(float(s["referred_rows"].sum() / s["n_rows"].sum()), 4),
                "coverage_mean": round(float(s["coverage"].mean()), 4), "coverage_min": round(float(s["coverage"].min()), 4),
                "accuracy_all_rows_mean": round(float(s["accuracy_all_rows"].mean()), 4), "accuracy_all_rows_sd": round(float(s["accuracy_all_rows"].std(ddof=1)), 4),
                "routing_accuracy_after_mean": round(float(s["routing_accuracy_after"].mean()), 4), "routing_accuracy_after_sd": round(float(s["routing_accuracy_after"].std(ddof=1)), 4),
                "auto_accuracy_all_rows_after_mean": round(float(s["auto_accuracy_all_rows_after"].mean()), 4),
                "f1_macro_all_rows_mean": round(float(s["f1_macro_all_rows"].mean()), 4), "f1_macro_all_rows_sd": round(float(s["f1_macro_all_rows"].std(ddof=1)), 4),
                "f1_macro_routed_after_mean": round(float(s["f1_macro_routed_after"].mean()), 4), "f1_macro_routed_after_sd": round(float(s["f1_macro_routed_after"].std(ddof=1)), 4),
                "referred_wrong_total": int(s["referred_wrong"].sum()), "referred_right_total": int(s["referred_right"].sum()),
                "sink_wrong_before_total": int(s["sink_wrong_before"].sum()), "sink_wrong_after_total": int(s["sink_wrong_after"].sum()),
                "sink_predicted_before_total": int(s["sink_predicted_before"].sum()), "sink_predicted_after_total": int(s["sink_predicted_after"].sum()),
                "sink_true_total": int(s["sink_true"].sum()),
                "matched_routing_accuracy_mean": round(float(s["matched_routing_accuracy"].mean()), 4),
                "matched_f1_macro_routed_mean": round(float(s["matched_f1_macro_routed"].mean()), 4),
                "matched_coverage_mean": round(float(s["matched_coverage"].mean()), 4),
                "matched_referred_wrong_total": int(s["matched_referred_wrong"].sum()), "matched_referred_right_total": int(s["matched_referred_right"].sum()),
                "matched_sink_wrong_after_total": int(s["matched_sink_wrong_after"].sum()),
            })
    summary = pd.DataFrame(summary_rows)
    summary.to_csv(OUT_SUMMARY, index=False)

    # per-class means (descriptor-only variant, before vs after the rule) and referred rows by true class
    per_class = {}
    for model in MODELS:
        per_class[model] = {}
        for variant in VARIANTS:
            c = classes[(classes["model"] == model) & (classes["variant"] == variant)]
            g = c.groupby("class")
            per_class[model][variant] = {
                cls: {"referred_rows": int(v["referred"].sum()), "rows": int(v["support"].sum()),
                      "precision_before": round(float(v["precision_before"].mean()), 4), "precision_after": round(float(v["precision_after"].mean()), 4),
                      "recall_before": round(float(v["recall_before"].mean()), 4), "recall_after_routed": round(float(v["recall_after_routed"].mean()), 4),
                      "recall_after_all_rows": round(float(v["recall_after_all_rows"].mean()), 4)}
                for cls, v in g}

    matches = runs["matches_phase9"]
    curve_matches = {}
    for model in MODELS:
        for variant in VARIANTS:
            cov = float(runs[(runs["model"] == model) & (runs["variant"] == variant)]["coverage"].mean())
            curve_matches[f"{model}/{variant}"] = curve_at_coverage(cov)
    result = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "evaluation_only": True, "rule_implemented_in_production": False, "deployed_model_touched": False,
        "rule": "refer any request whose TF-IDF vector has no active learned feature",
        "deployed": deployed_info or {},
        "splits": {"rows": splits.to_dict(orient="records")},
        "grouped": {"complete": complete, "runs_recorded": int(len(runs)), "runs_expected": expected,
                    "phase9_reproduced": {"checked": int(matches.notna().sum()), "matched": int(matches.fillna(False).astype(bool).sum())},
                    "summary": summary.to_dict(orient="records"), "per_class": per_class,
                    "threshold_curve_at_matched_coverage": curve_matches},
    }
    OUT_JSON.write_text(json.dumps(result, indent=2), encoding="utf-8")

    # ---- markdown ----
    md = ["# Evaluation of a \"no active feature → refer\" rule -- NYC 311 (primary dataset)", "",
          f"Generated by `src/referral_evaluation.py` ({result['created_at_utc']}). **Evaluation only.** The rule is "
          "NOT implemented in `predict.py`; the deployed pipeline, its threshold (0.65), preprocessing, categories, "
          "routing and dataset are unchanged.", "",
          "**Reading the tables.** *Coverage* is the share of requests routed automatically. *Routing accuracy* is "
          "accuracy on those routed requests only; it rises when hard rows are referred, which is not a model "
          "improvement, so coverage is always shown beside it. *Accuracy (all rows)* is the ordinary score with "
          "every row counted. *Auto-accuracy (all rows)* credits the auto-router only for rows it routed correctly.", "",
          "## Deployed pipeline (calibrated Linear SVM, threshold 0.65)", ""]
    d = deployed_info or {}
    if d:
        md += [f"An input with no known token gives an all-zero vector; the deployed pipeline predicts "
               f"*{d['empty_vector_prediction']}* for it with calibrated confidence **{d['empty_vector_confidence']:.4f}**, "
               f"which is {'below' if d['empty_vector_referred_by_threshold'] else 'ABOVE'} the {d['threshold']} threshold by "
               f"{abs(d['margin_below_threshold']):.4f}. So for the deployed model the existing threshold already refers every "
               f"no-feature input; the rule would make that explicit rather than dependent on the calibrators. In-sample, "
               f"{d['prepared_rows_without_feature_in_sample']:,} of 203,000 prepared rows have no feature under the deployed "
               f"vocabulary; {d['prepared_rows_without_feature_if_location_removed_at_inference']:,} would if the location field "
               f"were removed at inference.", ""]
    md += ["## A. Existing splits, saved split models (inference only)", "",
           "| Split | Model | Text at inference | Intercept class | No-feature rows | Coverage | Accuracy all rows | Routing accuracy after | Macro-F1 all → routed | Wrong avoided | Right referred | Threshold-curve accuracy at this coverage |",
           "|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in splits.itertuples():
        md.append(f"| {evaluate_models.SPLIT_LABELS.get(r.split, r.split)} | {L[r.model]} | {r.variant} | {r.intercept_class} | "
                  f"{r.referred_rows:,} ({100 * (1 - r.coverage):.2f}%) | {100 * r.coverage:.2f}% | {r.accuracy_all_rows:.4f} | "
                  f"{r.routing_accuracy_after:.4f} | {r.f1_macro_all_rows:.4f} → {r.f1_macro_routed_after:.4f} | {r.referred_wrong:,} | {r.referred_right:,} | "
                  f"{r.curve_accuracy_at_matched_coverage:.4f} (t={r.curve_threshold_at_matched_coverage:.2f}) |")
    md += ["", "## B. Grouped partitions (5 folds × 5 seeds), refitted models", "",
           f"{'All' if complete else 'ONLY'} {len(runs)} of {expected} runs recorded; each run's all-rows accuracy and macro-F1 "
           f"reproduce Phase 9 on {result['grouped']['phase9_reproduced']['matched']} of {result['grouped']['phase9_reproduced']['checked']} runs.", "",
           "| Model | Variant | No-feature rows (share) | Coverage mean | Accuracy all rows | Routing accuracy after | Auto-accuracy all rows | Macro-F1 all rows | Macro-F1 routed | Wrong avoided | Right referred |",
           "|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in summary.itertuples():
        md.append(f"| {r.model_label} | {r.variant} | {r.no_feature_rows_total:,} ({100 * r.no_feature_share:.2f}%) | {100 * r.coverage_mean:.1f}% | "
                  f"{r.accuracy_all_rows_mean:.4f} ± {r.accuracy_all_rows_sd:.4f} | {r.routing_accuracy_after_mean:.4f} ± {r.routing_accuracy_after_sd:.4f} | "
                  f"{r.auto_accuracy_all_rows_after_mean:.4f} | {r.f1_macro_all_rows_mean:.4f} ± {r.f1_macro_all_rows_sd:.4f} | "
                  f"{r.f1_macro_routed_after_mean:.4f} ± {r.f1_macro_routed_after_sd:.4f} | {r.referred_wrong_total:,} | {r.referred_right_total:,} |")
    md += ["", "### Matched coverage: rule vs margin referral, and descriptor-only vs baseline", "",
           "For every fold the baseline (with location) and the descriptor-only model each refer their least-sure rows by "
           "margin down to the coverage the rule gives the descriptor-only model on that fold.", "",
           "| Model | Variant | Coverage | Routing accuracy: rule | Routing accuracy: margin at same coverage | Macro-F1 routed: rule / margin | Wrong avoided: rule / margin | Right referred: rule / margin | Building Maintenance false positives after: rule / margin |",
           "|---|---|---|---|---|---|---|---|---|"]
    for r in summary.itertuples():
        md.append(f"| {r.model_label} | {r.variant} | {100 * r.matched_coverage_mean:.1f}% | {r.routing_accuracy_after_mean:.4f} | "
                  f"{r.matched_routing_accuracy_mean:.4f} | {r.f1_macro_routed_after_mean:.4f} / {r.matched_f1_macro_routed_mean:.4f} | "
                  f"{r.referred_wrong_total:,} / {r.matched_referred_wrong_total:,} | {r.referred_right_total:,} / {r.matched_referred_right_total:,} | "
                  f"{r.sink_wrong_after_total:,} / {r.matched_sink_wrong_after_total:,} |")
    md += ["", "### The Building Maintenance sink (rows summed over the 25 folds)", "",
           "| Model | Variant | Predicted BM before | Predicted BM after rule | True BM | BM false positives before | after rule |", "|---|---|---|---|---|---|---|"]
    for r in summary.itertuples():
        md.append(f"| {r.model_label} | {r.variant} | {r.sink_predicted_before_total:,} | {r.sink_predicted_after_total:,} | {r.sink_true_total:,} | "
                  f"{r.sink_wrong_before_total:,} | {r.sink_wrong_after_total:,} |")
    md += ["", "### Per class, descriptor-only variant (means over folds; recall vs all rows does not credit referred rows)", ""]
    for model in MODELS:
        md += [f"{L[model]}:", "",
               "| Class | Rows | Referred by rule | Precision before → after | Recall before → after (routed) | Recall after vs all rows |",
               "|---|---|---|---|---|---|"]
        for cls, v in per_class[model]["descriptor_only"].items():
            md.append(f"| {cls} | {v['rows']:,} | {v['referred_rows']:,} ({100 * v['referred_rows'] / max(1, v['rows']):.1f}%) | "
                      f"{v['precision_before']:.4f} → {v['precision_after']:.4f} | {v['recall_before']:.4f} → {v['recall_after_routed']:.4f} | {v['recall_after_all_rows']:.4f} |")
        md.append("")
    md += ["### Comparison with the existing 0.65 threshold (persisted calibrated curve, split B)", "",
           "| Model / variant | Rule coverage (mean) | Nearest curve coverage | Curve threshold | Curve accuracy on answered |", "|---|---|---|---|---|"]
    for k, v in curve_matches.items():
        if v:
            md.append(f"| {k} | {100 * float(runs[(runs['model'] == k.split('/')[0]) & (runs['variant'] == k.split('/')[1])]['coverage'].mean()):.1f}% | "
                      f"{100 * v['coverage']:.1f}% | {v['threshold']:.2f} | {v['accuracy_on_answered']:.4f} |")
    md += ["", "The curve was tuned on a different model (a calibrated split-B fit) and a single partition; it is shown for scale, "
           "not as a paired comparison. Thresholds other than 0.65 that appear in this table are the curve's own grid points, "
           "read at the nearest coverage; they are exploratory reference points and nothing is re-tuned or deployed.", "",
           "## Method notes", "",
           "* No-feature rows are those whose TF-IDF row is all zeros under the vocabulary fitted on that run's training text.",
           "* Matched-coverage referral ranks rows by the top-2 decision margin (LinearSVC) or the top probability (Logistic Regression); "
           "neither is a calibrated confidence.",
           "* Evaluation B refits the same models on the same partitions as Phases 8-9; identity is asserted by reproducing Phase 9's scores.", ""]
    OUT_MD.write_text("\n".join(md), encoding="utf-8")
    print(summary[["model", "variant", "no_feature_share", "coverage_mean", "accuracy_all_rows_mean", "routing_accuracy_after_mean",
                   "matched_routing_accuracy_mean", "f1_macro_all_rows_mean", "f1_macro_routed_after_mean", "referred_wrong_total", "referred_right_total"]].to_string(index=False))
    print(f"\nWrote {OUT_RUNS}\nWrote {OUT_CLASSES}\nWrote {OUT_SUMMARY}\nWrote {OUT_JSON}\nWrote {OUT_MD}")
    return 0 if complete else 2


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--splits", action="store_true", help="evaluation A only")
    parser.add_argument("--seed", type=int, default=None, help="evaluation B, one seed")
    parser.add_argument("--aggregate", action="store_true")
    args = parser.parse_args()
    if args.aggregate:
        return aggregate()
    for required in (config.NYC_CLEAN_CSV, config.NYC_RAW_CSV, DEPLOYED, METADATA):
        if not required.exists():
            print(f"ERROR: {required} not found.", file=sys.stderr)
            return 1
    config.ensure_directories()
    PARTS_DIR.mkdir(parents=True, exist_ok=True)
    frame = error_analysis.load_prepared_frame()
    attributor = error_analysis.FieldAttributor(TfidfVectorizer(**config.TFIDF_PARAMS))
    deployed_info = None
    if args.splits or args.seed is None:
        splits, split_classes, deployed_info = evaluate_splits(frame, attributor)
        splits.to_csv(OUT_SPLITS, index=False); split_classes.to_csv(OUT_SPLITS_CLASSES, index=False)
        # keep the deployed check available for a later --aggregate
        OUT_JSON.write_text(json.dumps({"deployed": deployed_info, "partial": True}, indent=2), encoding="utf-8")
        print(f"Wrote {OUT_SPLITS}\nWrote {OUT_SPLITS_CLASSES}")
        if args.splits:
            return 0
    for seed in ([args.seed] if args.seed is not None else list(repeated_cv.SEEDS)):
        run_seed(frame, seed, attributor)
    if args.seed is None:
        return aggregate(deployed_info)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
