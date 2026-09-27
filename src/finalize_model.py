"""Select the deployment model, calibrate it, tune the abstention threshold,
and save the complete pipeline.

Selection rule
--------------
The winner is chosen on **macro-F1 under split B (descriptor-disjoint)**, not
on accuracy.

  * Accuracy alone is a poor criterion on imbalanced classes -- a model can
    score well by favouring large categories while failing small ones.
    Macro-F1 weights every category equally and so exposes that.

  * Split B rather than split A because the deployed system is meant to accept
    complaints typed by a user, i.e. phrasings it has never seen. Split A
    rewards recognising descriptor strings already present in training, which
    flatters a model in a way that will not survive contact with real input.

Both figures are reported either way, and the rationale is written into the
metadata so the choice can be audited.

Refit on all data
-----------------
Once selected, the model is refitted on the complete prepared dataset. The
reported metrics remain those from the held-out evaluation -- refitting is a
deployment step, not an evaluation step, and no score is ever recomputed on
data the final model has seen.

Calibration
-----------
LinearSVC has no native `predict_proba`. If it wins, it is wrapped in
CalibratedClassifierCV so the system can abstain on low confidence at all. The
metadata records that the resulting scores are Platt-scaled margins rather
than native probabilities, and the README says so too.

Usage
-----
    python src/finalize_model.py
    python src/finalize_model.py --target-accuracy 0.95
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV

import config
import routing
import train_models

COMPARISON = config.REPORTS_METRICS / "model_comparison.csv"
FINAL_MODEL = config.MODELS_PRIMARY / "complaint_pipeline.joblib"
FINAL_METADATA = config.MODELS_PRIMARY / "model_metadata.json"
THRESHOLD_CURVE = config.REPORTS_METRICS / "confidence_threshold_curve.csv"

SELECTION_SPLIT = "descriptor_disjoint"
SELECTION_METRIC = "f1_macro"

# Calibration refits the base estimator once per fold. LinearSVC takes ~170s to
# fit on this dataset, so 5 folds would roughly double the run time; finalize
# fits twice (threshold tuning, then the deployment refit). With 3 folds the
# 2026-09-20 re-run took at most ~12 min wall-clock: it must have started after
# the 22:38:12 UTC source edit that its metadata literal proves preceded it,
# and it wrote the pipeline at 22:50:32 UTC. This script's own artifacts bound
# the refit stage at 22:44:20 -> 22:50:32 UTC (6 min 12 s). Still a usable
# Platt fit.
CALIBRATION_FOLDS = 3

# When the accuracy target cannot be met, a threshold counts as "as good as the
# best" if it is within this much accuracy of it. Among those, the one with the
# highest coverage wins. 1 percentage point is small relative to the spread of
# the curve but large enough to avoid paying heavily in referrals for noise.
KNEE_TOLERANCE = 0.01


def select_model(comparison: pd.DataFrame) -> tuple[str, dict]:
    """Pick the deployment model and return it with the supporting numbers."""
    candidates = comparison[comparison["split"] == SELECTION_SPLIT]
    if candidates.empty:
        raise ValueError(f"no results for split {SELECTION_SPLIT!r}")

    ranked = candidates.sort_values(SELECTION_METRIC, ascending=False)
    winner = ranked.iloc[0]
    name = str(winner["model"])

    other = comparison[
        (comparison["split"] == "standard") & (comparison["model"] == name)
    ]

    rationale = {
        "selection_split": SELECTION_SPLIT,
        "selection_metric": SELECTION_METRIC,
        "selected_model": name,
        "score_on_selection_split": float(winner[SELECTION_METRIC]),
        "accuracy_on_selection_split": float(winner["accuracy"]),
        "ranking": [
            {"model": str(r["model"]),
             SELECTION_METRIC: float(r[SELECTION_METRIC]),
             "accuracy": float(r["accuracy"])}
            for _, r in ranked.iterrows()
        ],
    }
    if not other.empty:
        rationale["score_on_standard_split"] = float(other.iloc[0][SELECTION_METRIC])
        rationale["accuracy_on_standard_split"] = float(other.iloc[0]["accuracy"])

    print(f"Ranking on split '{SELECTION_SPLIT}' by {SELECTION_METRIC}:")
    for entry in rationale["ranking"]:
        marker = "  <-- selected" if entry["model"] == name else ""
        print(f"  {entry['model']:<22} {entry[SELECTION_METRIC]:.4f}{marker}")

    return name, rationale


def tune_threshold(pipeline, x_val, y_val, target_accuracy: float) -> tuple[float, pd.DataFrame]:
    """Sweep the abstention threshold and record the coverage/accuracy curve.

    Returns the lowest threshold whose accuracy-on-answered reaches the target
    (so coverage stays as high as possible), or the best available if the
    target is never met.
    """
    probabilities = pipeline.predict_proba(x_val)
    predicted = pipeline.classes_[np.argmax(probabilities, axis=1)]
    confidence = probabilities.max(axis=1)
    correct = (predicted == np.asarray(y_val))

    records = []
    for threshold in np.round(np.arange(0.0, 0.96, 0.05), 2):
        answered = confidence >= threshold
        n_answered = int(answered.sum())
        records.append({
            "threshold": float(threshold),
            "coverage": round(n_answered / len(y_val), 4),
            "n_answered": n_answered,
            "n_referred": int(len(y_val) - n_answered),
            "accuracy_on_answered": round(
                float(correct[answered].mean()), 4) if n_answered else None,
        })

    curve = pd.DataFrame(records)

    usable = curve[curve["accuracy_on_answered"].notna()]
    eligible = usable[usable["accuracy_on_answered"] >= target_accuracy]

    if not eligible.empty:
        # Target met: take the lowest such threshold, which keeps coverage
        # as high as possible.
        row = eligible.iloc[0]
        chosen = float(row["threshold"])
        print(f"  Threshold {chosen:.2f} reaches "
              f"{row['accuracy_on_answered']:.4f} accuracy "
              f"at {row['coverage']:.1%} coverage")
        return chosen, curve

    # Target unreachable. Do NOT simply take the most accurate threshold --
    # accuracy is close to flat near the top of the curve while coverage falls
    # away sharply, so that choice buys a fraction of a point of accuracy by
    # sending far more complaints to a human than necessary.
    #
    # Instead take the knee: among thresholds within KNEE_TOLERANCE of the best
    # accuracy, choose the one with the highest coverage.
    best_accuracy = float(usable["accuracy_on_answered"].max())
    near_best = usable[
        usable["accuracy_on_answered"] >= best_accuracy - KNEE_TOLERANCE
    ]
    row = near_best.loc[near_best["coverage"].idxmax()]
    chosen = float(row["threshold"])

    print(f"  Target accuracy {target_accuracy} is unreachable on this split "
          f"(best {best_accuracy:.4f}).")
    print(f"  Choosing the knee: threshold {chosen:.2f} -> "
          f"{row['accuracy_on_answered']:.4f} accuracy at "
          f"{row['coverage']:.1%} coverage "
          f"({int(row['n_referred']):,} referred to manual review)")
    print(f"  (most accurate threshold would be "
          f"{float(usable.loc[usable['accuracy_on_answered'].idxmax(), 'threshold']):.2f} "
          f"at only "
          f"{usable.loc[usable['accuracy_on_answered'].idxmax(), 'coverage']:.1%} "
          f"coverage -- not worth the extra referrals)")

    return chosen, curve


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target-accuracy", type=float, default=0.95,
                        help="accuracy the model must reach on the complaints "
                             "it chooses to answer (default 0.95)")
    args = parser.parse_args()

    if not COMPARISON.exists():
        print(f"ERROR: {COMPARISON} not found. Run evaluate_models.py first.",
              file=sys.stderr)
        return 1

    config.ensure_directories()
    comparison = pd.read_csv(COMPARISON)
    frame = pd.read_csv(config.NYC_CLEAN_CSV)
    frame["complaint_text"] = frame["complaint_text"].astype(str)

    model_name, rationale = select_model(comparison)

    # ---- build the final estimator ----
    classifier = train_models.build_models()[model_name]
    needs_calibration = not hasattr(classifier, "predict_proba")

    if needs_calibration:
        print(f"\n{model_name} has no native predict_proba -- wrapping in "
              f"CalibratedClassifierCV (Platt scaling)")
        classifier = CalibratedClassifierCV(classifier, method="sigmoid", cv=CALIBRATION_FOLDS)
        confidence_type = "calibrated_probability"
    else:
        confidence_type = "probability"

    pipeline = train_models.make_pipeline(classifier)

    # ---- tune the threshold on a held-out validation slice ----
    #
    # Tuned on the DESCRIPTOR-DISJOINT split, for the same reason the model was
    # selected there: a deployed system receives phrasings it has never seen,
    # and that is precisely when abstention has to work.
    #
    # Tuning on the standard split instead produces a degenerate threshold. It
    # was measured: accuracy there was ~0.966 at 100% coverage (console output
    # of the superseded first run; that curve was overwritten and is not a
    # persisted artifact -- the persisted curve is the descriptor-disjoint one),
    # so any target at
    # or below that is met with zero abstention and the safety mechanism never
    # engages. The harder split yields a real coverage/accuracy trade-off.
    #
    # A plain stratified split is unusable either way -- the prepared dataset
    # has only ~1,400 distinct phrasings (1,412 in the 203,000 capped rows), so
    # identical text would span both sides.
    print("\nTuning the low-confidence threshold ...")
    print("  (using the descriptor-disjoint split -- the standard split is "
          "too easy for a threshold to bind)")
    fit_part, validation_part = train_models.split_descriptor_disjoint(frame)
    pipeline.fit(fit_part["complaint_text"], fit_part["category"])
    threshold, curve = tune_threshold(
        pipeline,
        validation_part["complaint_text"],
        validation_part["category"],
        args.target_accuracy,
    )
    curve.to_csv(THRESHOLD_CURVE, index=False)
    print(f"  Wrote threshold curve -> {THRESHOLD_CURVE}")

    # ---- refit on everything for deployment ----
    print("\nRefitting the selected model on the full prepared dataset ...")
    pipeline = train_models.make_pipeline(
        CalibratedClassifierCV(
            train_models.build_models()[model_name], method="sigmoid", cv=CALIBRATION_FOLDS
        ) if needs_calibration else train_models.build_models()[model_name]
    )
    pipeline.fit(frame["complaint_text"], frame["category"])

    joblib.dump(pipeline, FINAL_MODEL)
    size_mb = FINAL_MODEL.stat().st_size / 1e6
    print(f"  Saved pipeline -> {FINAL_MODEL} ({size_mb:.1f} MB)")

    # ---- routing cross-check ----
    categories = list(pipeline.classes_)
    routing_check = routing.validate_against(categories)
    if routing_check["missing_from_routing_table"]:
        print(f"  WARNING categories with no department mapping: "
              f"{routing_check['missing_from_routing_table']}")

    metadata = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "selected_model": model_name,
        "selection_rationale": rationale,
        "confidence_type": confidence_type,
        "calibrated": needs_calibration,
        "low_confidence_threshold": threshold,
        "threshold_target_accuracy": args.target_accuracy,
        "threshold_tuned_on": (
            "descriptor-disjoint validation slice (GroupShuffleSplit on "
            "descriptor_group via train_models.split_descriptor_disjoint; "
            "test_size=0.20 applies to descriptor GROUPS, giving 59,016 of "
            "203,000 rows = 29.1%), held out from the threshold-fitting run"
        ),
        "calibration_method": (
            f"sigmoid (Platt scaling) via CalibratedClassifierCV, "
            f"cv={CALIBRATION_FOLDS}" if needs_calibration else None
        ),
        "categories": [str(c) for c in categories],
        "routing_check": routing_check,
        "training_rows": int(len(frame)),
        "seed": config.SEED,
        "tfidf_params": {k: list(v) if isinstance(v, tuple) else v
                         for k, v in config.TFIDF_PARAMS.items()},
        "refit_note": (
            "Refitted on 100% of the prepared dataset for deployment. All "
            "reported metrics come from the held-out evaluation in "
            "reports/metrics/model_comparison.md and were NOT recomputed on "
            "data this final model has seen."
        ),
        "dataset_note": (
            "Trained on public NYC 311 municipal service-request data. NOT "
            "university data and NOT confidential institutional complaints."
        ),
    }
    FINAL_METADATA.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(f"  Saved metadata -> {FINAL_METADATA}")

    print("\nNext: python src/predict.py --demo")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

