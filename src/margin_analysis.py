"""Margin / threshold analysis of the split-B error texts. Read-only.

Two questions, answered with two different saved models because no single
saved model can answer both:

1. What does the DEPLOYED calibrated pipeline say about the 48 distinct
   texts the split-B Linear SVM got wrong?  Its predicted class, calibrated
   confidence, and whether the confidence falls below the deployed threshold
   (read from model_metadata.json; not changed here). Caveat that the report
   states everywhere: the deployed model was refit on all 203,000 rows, so it
   has SEEN every one of these phrasings. Its confidence on them is
   in-sample and is expected to be high; a low value is informative, a high
   value is not evidence that typed text would score high.

2. Could a confidence rule have caught these errors on HELD-OUT data? The
   saved split-B Linear SVM has no calibrated probabilities (calibration is
   fitted in finalize_model.py and that fitted calibrator was not persisted),
   but its decision margin -- top score minus second score -- ranks rows by
   how sure the model was. Referring the least-sure rows by margin is a
   monotone stand-in for a confidence threshold. The referral curve reports,
   for a range of coverages including the deployed threshold's tuned
   coverage (87.1%), how many held-out errors would be referred rather than
   misrouted, pattern by pattern.

Also scored: the deployed model on the location-stripped version of each
error text (descriptor fields only), tying this analysis to the location
sensitivity report.

Outputs
-------
    reports/metrics/margin_analysis.md
    reports/metrics/margin_analysis__error_texts.csv      one row per error text
    reports/metrics/margin_analysis__referral_curve.csv   coverage sweep
    reports/metrics/margin_analysis.json

Usage
-----
    python src/margin_analysis.py
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd

import config
import error_analysis
import location_sensitivity

SPLIT = "descriptor_disjoint"
MODEL = "linear_svm"
DEPLOYED = config.MODELS_PRIMARY / "complaint_pipeline.joblib"
METADATA = config.MODELS_PRIMARY / "model_metadata.json"
THRESHOLD_CURVE = config.REPORTS_METRICS / "confidence_threshold_curve.csv"
COVERAGES = (0.95, 0.90, 0.871, 0.85, 0.80, 0.75, 0.70)   # 0.871 = tuned coverage at 0.65

OUT_MD = config.REPORTS_METRICS / "margin_analysis.md"
OUT_TEXTS = config.REPORTS_METRICS / "margin_analysis__error_texts.csv"
OUT_CURVE = config.REPORTS_METRICS / "margin_analysis__referral_curve.csv"
OUT_JSON = config.REPORTS_METRICS / "margin_analysis.json"


def top2_margin(pipeline, texts) -> np.ndarray:
    """Top decision score minus second-highest, per text."""
    scores = pipeline.named_steps["clf"].decision_function(pipeline.named_steps["tfidf"].transform(texts))
    part = np.partition(scores, -2, axis=1)
    return part[:, -1] - part[:, -2]


def referral_curve(margin: np.ndarray, correct: np.ndarray, coverages=COVERAGES) -> pd.DataFrame:
    """Refer the (1 - coverage) share of rows with the smallest margin."""
    order = np.argsort(margin, kind="stable")
    n = len(margin)
    rows = []
    for coverage in coverages:
        n_referred = int(round((1 - coverage) * n))
        referred = np.zeros(n, dtype=bool)
        referred[order[:n_referred]] = True
        answered = ~referred
        rows.append({
            "coverage": coverage,
            "n_answered": int(answered.sum()),
            "n_referred": n_referred,
            "margin_cutoff": float(margin[order[n_referred - 1]]) if n_referred else 0.0,
            "accuracy_on_answered": round(float(correct[answered].mean()), 4) if answered.any() else None,
            "errors_total": int((~correct).sum()),
            "errors_referred": int((~correct & referred).sum()),
            "share_of_errors_referred": round(float((~correct & referred).sum() / max(1, (~correct).sum())), 4),
            "correct_rows_referred": int((correct & referred).sum()),
        })
    return pd.DataFrame(rows)


def main() -> int:
    for required in (config.NYC_CLEAN_CSV, config.NYC_RAW_CSV, DEPLOYED, METADATA,
                     config.MODELS_PRIMARY / f"{SPLIT}__{MODEL}.joblib",
                     config.MODELS_PRIMARY / f"predictions__{SPLIT}.csv"):
        if not required.exists():
            print(f"ERROR: {required} not found.", file=sys.stderr)
            return 1
    config.ensure_directories()

    metadata = json.loads(METADATA.read_text(encoding="utf-8"))
    threshold = float(metadata["low_confidence_threshold"])
    frame = error_analysis.load_prepared_frame()
    _, test = error_analysis.SPLITS[SPLIT](frame)
    test = error_analysis.attach_predictions(SPLIT, test, MODEL)
    split_model = joblib.load(config.MODELS_PRIMARY / f"{SPLIT}__{MODEL}.joblib")
    deployed = joblib.load(DEPLOYED)
    attributor = error_analysis.FieldAttributor(split_model.named_steps["tfidf"])

    # ---- held-out margins for every split-B test row ----
    margin = top2_margin(split_model, test["complaint_text"])
    correct = (test["predicted"] == test["category"]).to_numpy()
    test["svm_margin"] = margin
    test["margin_percentile"] = pd.Series(margin).rank(pct=True).round(4).to_numpy()
    curve = referral_curve(margin, correct)

    # ---- the 48 error texts ----
    wrong = test[~correct]
    pairs = pd.read_csv(error_analysis.OUT_PAIRS) if error_analysis.OUT_PAIRS.exists() else None
    texts = (wrong.groupby(["complaint_text", "category", "predicted"])
             .agg(rows=("complaint_text", "size"), svm_margin=("svm_margin", "first"),
                  margin_percentile=("margin_percentile", "first"),
                  complaint_type_raw=("complaint_type_raw", lambda s: s.value_counts().index[0]))
             .reset_index().rename(columns={"category": "actual", "predicted": "split_b_prediction"})
             .sort_values("rows", ascending=False).reset_index(drop=True))
    texts["pattern"] = texts["actual"] + " -> " + texts["split_b_prediction"]
    stripped, _ = location_sensitivity.strip_location(texts["complaint_text"], attributor)
    texts["text_without_location"] = stripped.to_numpy()

    classes = list(deployed.classes_)
    for suffix, column in (("", "complaint_text"), ("_no_location", "text_without_location")):
        proba = deployed.predict_proba(texts[column])
        texts[f"deployed_prediction{suffix}"] = [classes[i] for i in proba.argmax(axis=1)]
        texts[f"deployed_confidence{suffix}"] = proba.max(axis=1).round(4)
        texts[f"deployed_correct{suffix}"] = texts[f"deployed_prediction{suffix}"] == texts["actual"]
        texts[f"deployed_referred{suffix}"] = texts[f"deployed_confidence{suffix}"] < threshold

    # ---- per-text: at which coverage would the margin rule refer it? ----
    def referred_at(percentile: float) -> str:
        caught = [c for c in COVERAGES if percentile <= (1 - c) + 1e-9]
        return f"{max(caught):.0%}" if caught else "never (in sweep)"
    texts["referred_by_margin_at_coverage"] = texts["margin_percentile"].map(referred_at)

    # ---- pattern-level view at the tuned coverage ----
    tuned = 0.871
    n_ref = int(round((1 - tuned) * len(test)))
    cutoff = np.sort(margin)[n_ref - 1]
    test["referred_at_tuned_coverage"] = margin <= cutoff
    by_pattern = (test[~correct].assign(pattern=lambda d: d["category"] + " -> " + d["predicted"])
                  .groupby("pattern")
                  .agg(rows=("complaint_text", "size"),
                       rows_referred_at_tuned_coverage=("referred_at_tuned_coverage", "sum"),
                       texts=("complaint_text", "nunique"),
                       min_margin=("svm_margin", "min"), max_margin=("svm_margin", "max"))
                  .reset_index().sort_values("rows", ascending=False))
    by_pattern["share_referred"] = (by_pattern["rows_referred_at_tuned_coverage"] / by_pattern["rows"]).round(4)

    # ---- deployed confidence on ALL split-B rows (in-sample), for contrast ----
    proba_all = deployed.predict_proba(test["complaint_text"])
    conf_all = proba_all.max(axis=1)
    pred_all = np.array([classes[i] for i in proba_all.argmax(axis=1)])
    in_sample = {
        "rows": int(len(test)),
        "in_sample_accuracy": round(float((pred_all == test["category"]).mean()), 4),
        "rows_below_threshold": int((conf_all < threshold).sum()),
        "share_below_threshold": round(float((conf_all < threshold).mean()), 4),
        "median_confidence": round(float(np.median(conf_all)), 4),
    }

    # ---- write ----
    texts.to_csv(OUT_TEXTS, index=False)
    curve.to_csv(OUT_CURVE, index=False)
    error_rows = int(texts["rows"].sum())
    deployed_summary = {
        "threshold": threshold,
        "error_texts": int(len(texts)),
        "error_rows": error_rows,
        "deployed_correct_texts": int(texts["deployed_correct"].sum()),
        "deployed_correct_rows": int(texts.loc[texts["deployed_correct"], "rows"].sum()),
        "deployed_referred_texts": int(texts["deployed_referred"].sum()),
        "deployed_referred_rows": int(texts.loc[texts["deployed_referred"], "rows"].sum()),
        "deployed_wrong_and_routed_texts": int((~texts["deployed_correct"] & ~texts["deployed_referred"]).sum()),
        "deployed_wrong_and_routed_rows": int(texts.loc[~texts["deployed_correct"] & ~texts["deployed_referred"], "rows"].sum()),
        "no_location_correct_texts": int(texts["deployed_correct_no_location"].sum()),
        "no_location_correct_rows": int(texts.loc[texts["deployed_correct_no_location"], "rows"].sum()),
        "no_location_referred_texts": int(texts["deployed_referred_no_location"].sum()),
        "no_location_referred_rows": int(texts.loc[texts["deployed_referred_no_location"], "rows"].sum()),
        "no_location_wrong_and_routed_rows": int(texts.loc[~texts["deployed_correct_no_location"] & ~texts["deployed_referred_no_location"], "rows"].sum()),
    }
    summary = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "split": SPLIT, "model": MODEL,
        "deployed_on_error_texts": deployed_summary,
        "deployed_in_sample_on_split_b": in_sample,
        "margin_referral_curve": curve.to_dict(orient="records"),
        "patterns_at_tuned_coverage": by_pattern.to_dict(orient="records"),
        "tuned_coverage": tuned, "margin_cutoff_at_tuned_coverage": round(float(cutoff), 4),
    }
    OUT_JSON.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    md = ["# Margin / threshold analysis of the split-B error texts", "",
          f"Generated by `src/margin_analysis.py` ({summary['created_at_utc']}). Read-only; the "
          f"deployed threshold ({threshold}) is read from `model_metadata.json` and not changed.", "",
          "## 1. The deployed calibrated pipeline on the 48 error texts", "",
          "**In-sample caveat.** The deployed pipeline was refit on all 203,000 rows, so it has "
          "seen every phrasing below. Its confidence here shows what the shipped system does with "
          "these exact strings; it is not evidence about unseen text.", "",
          f"| Error texts | Rows | Deployed correct (texts / rows) | Below {threshold} → referred (texts / rows) | "
          f"Wrong **and** routed (texts / rows) |", "|---|---|---|---|---|",
          f"| {deployed_summary['error_texts']} | {error_rows:,} | "
          f"{deployed_summary['deployed_correct_texts']} / {deployed_summary['deployed_correct_rows']:,} | "
          f"{deployed_summary['deployed_referred_texts']} / {deployed_summary['deployed_referred_rows']:,} | "
          f"{deployed_summary['deployed_wrong_and_routed_texts']} / {deployed_summary['deployed_wrong_and_routed_rows']:,} |",
          "",
          f"Same texts with the location field removed (descriptor fields only): correct on "
          f"{deployed_summary['no_location_correct_texts']} texts / "
          f"{deployed_summary['no_location_correct_rows']:,} rows; referred on "
          f"{deployed_summary['no_location_referred_texts']} / "
          f"{deployed_summary['no_location_referred_rows']:,}; wrong and routed on "
          f"{deployed_summary['no_location_wrong_and_routed_rows']:,} rows.", "",
          f"For contrast, on all {in_sample['rows']:,} split-B test rows the deployed model is "
          f"{100 * in_sample['in_sample_accuracy']:.2f}% accurate in-sample, median confidence "
          f"{in_sample['median_confidence']:.3f}, and {in_sample['rows_below_threshold']:,} rows "
          f"({100 * in_sample['share_below_threshold']:.1f}%) fall below the threshold.", "",
          "| Text | Rows | Actual | Split-B SVM said | SVM margin (pctile) | Deployed says | Conf. | Referred? | Without location: says / conf. | Margin rule refers at coverage ≤ |",
          "|---|---|---|---|---|---|---|---|---|---|"]
    for t in texts.itertuples():
        md.append(f"| {t.complaint_text} | {t.rows:,} | {t.actual} | {t.split_b_prediction} | "
                  f"{t.svm_margin:.2f} ({100 * t.margin_percentile:.0f}%) | {t.deployed_prediction} | "
                  f"{t.deployed_confidence:.3f} | {'yes' if t.deployed_referred else 'no'} | "
                  f"{t.deployed_prediction_no_location} / {t.deployed_confidence_no_location:.3f} | "
                  f"{t.referred_by_margin_at_coverage} |")
    md += ["", "## 2. Held-out: what a confidence rule could have caught (split-B Linear SVM margin)", "",
           "The saved split-B model has no calibrated probabilities (the calibrator fitted in "
           "`finalize_model.py` was not persisted), so rows are ranked by its decision margin "
           "(top score − second score) and the least-sure share is referred. Coverage 87.1% is "
           f"the coverage the deployed threshold {threshold} achieved when it was tuned on this same "
           "split (`confidence_threshold_curve.csv`).", "",
           "| Coverage | Answered | Referred | Margin cutoff | Accuracy on answered | Errors referred / total | Share of errors referred | Correct rows referred |",
           "|---|---|---|---|---|---|---|---|"]
    for r in curve.itertuples():
        md.append(f"| {100 * r.coverage:.1f}% | {r.n_answered:,} | {r.n_referred:,} | {r.margin_cutoff:.3f} | "
                  f"{r.accuracy_on_answered:.4f} | {r.errors_referred:,} / {r.errors_total:,} | "
                  f"{100 * r.share_of_errors_referred:.1f}% | {r.correct_rows_referred:,} |")
    md += ["", f"By error pattern at 87.1% coverage (margin cutoff {cutoff:.3f}):", "",
           "| Pattern | Rows | Texts | Margin range | Rows referred | Share |", "|---|---|---|---|---|---|"]
    for r in by_pattern.itertuples():
        md.append(f"| {r.pattern} | {r.rows:,} | {r.texts} | {r.min_margin:.2f} – {r.max_margin:.2f} | "
                  f"{r.rows_referred_at_tuned_coverage:,} | {100 * r.share_referred:.1f}% |")
    if THRESHOLD_CURVE.exists():
        tc = pd.read_csv(THRESHOLD_CURVE).set_index("threshold")
        md += ["", f"Reference: the persisted calibrated curve at threshold {threshold} answered "
               f"{tc.loc[threshold, 'n_answered']:,} rows ({100 * tc.loc[threshold, 'coverage']:.1f}%) at "
               f"{tc.loc[threshold, 'accuracy_on_answered']:.4f} accuracy on the same split, i.e. "
               f"{tc.loc[threshold, 'n_referred']:,} referred.", ""]
    md += ["## Method notes", "",
           "* Error texts are the distinct split-B texts whose recorded Linear SVM prediction differs "
           "from the label; rows are counted across all their occurrences.",
           "* The margin percentile is the row's rank among all 59,016 held-out rows (low = least sure).",
           "* \"Margin rule refers at coverage ≤ X\" is the highest coverage in the sweep at which the "
           "text would be referred by the margin ranking.", ""]
    OUT_MD.write_text("\n".join(md), encoding="utf-8")

    print(f"error texts: {len(texts)} ({error_rows:,} rows); deployed correct on "
          f"{deployed_summary['deployed_correct_texts']} texts / {deployed_summary['deployed_correct_rows']:,} rows; "
          f"referred on {deployed_summary['deployed_referred_texts']} / {deployed_summary['deployed_referred_rows']:,}; "
          f"wrong and routed on {deployed_summary['deployed_wrong_and_routed_texts']} / "
          f"{deployed_summary['deployed_wrong_and_routed_rows']:,}")
    print(f"without location: correct {deployed_summary['no_location_correct_rows']:,} rows, referred "
          f"{deployed_summary['no_location_referred_rows']:,}, wrong+routed {deployed_summary['no_location_wrong_and_routed_rows']:,}")
    print(f"in-sample split B: acc {in_sample['in_sample_accuracy']:.4f}, below threshold "
          f"{in_sample['rows_below_threshold']:,} ({100 * in_sample['share_below_threshold']:.1f}%)")
    print("\nmargin referral curve:")
    print(curve.to_string(index=False))
    print("\npatterns at tuned coverage:")
    print(by_pattern.to_string(index=False))
    print(f"\nWrote {OUT_MD}\nWrote {OUT_TEXTS}\nWrote {OUT_CURVE}\nWrote {OUT_JSON}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
