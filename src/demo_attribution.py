"""Attribution of the functional-demonstration predictions. Read-only.

DEMONSTRATION ANALYSIS, NOT EVALUATION. The ten sentences in
predict.DEMO_COMPLAINTS are hand-written by the project author, are not
drawn from the dataset and carry no labels. Nothing here is a measure of
accuracy; the measured results are in reports/metrics/model_comparison.md.
The "expected" category attached to each sentence below is the author's
reading of it, stated so that a prediction can be called a mistake at all,
and it is marked as an assumption in every output.

What is computed, for every demo sentence, with the deployed pipeline
(TF-IDF + CalibratedClassifierCV(LinearSVC, sigmoid, cv=3)) exactly as
predict.ComplaintRouter uses it:

  * the shipped result: category, calibrated confidence, department,
    referred or routed at the deployed threshold (read from metadata);
  * which words survive preprocessing and stop-word removal, which of them
    have a feature in the 2,985-term vocabulary, and which are out of
    vocabulary (the model cannot see them at all);
  * the raw decision values of each of the three calibrated folds' LinearSVC
    for the predicted, runner-up and expected classes, and the calibrated
    probabilities they map to (the sigmoid is per class, so the calibrated
    ranking can differ from the raw one; both are shown);
  * an exact per-feature decomposition, per fold, of
        score(predicted) - score(reference)
    where the reference is the expected class when the prediction misses it
    and the runner-up when it does not; contributions are averaged over the
    folds, and the per-fold sum is asserted against decision_function;
  * training evidence for the features doing the pushing, in the full
    prepared dataset the deployed model was fitted on: rows per category,
    the share of the feature's occurrences that came from location_type,
    and the raw complaint types / agencies behind the predicted-class rows.

Outputs
-------
    reports/metrics/demo_attribution.md
    reports/metrics/demo_attribution.json
    reports/metrics/demo_attribution__features.csv

Usage
-----
    python src/demo_attribution.py
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from datetime import datetime, timezone

import numpy as np
import pandas as pd

import config
import error_analysis
import predict
import preprocessing

# The author's reading of each demo sentence. An ASSUMPTION, not a label.
# None = no valid category exists (the input is junk), so the right outcome is
# a referral, whatever class the model names.
EXPECTED: dict[str, str | None] = {
    "there is a large pothole on the main road near the bus stop": "Road Infrastructure",
    "the street light on the corner of our block has been out for a week": "Street Lighting & Signals",
    "garbage has not been collected from our building for three days": "Waste & Sanitation",
    # An in-building leak. The dataset's own mapping sends HPD "WATER LEAK" to
    # Building Maintenance (see category_mapping.py), so that is the reading
    # used here; Water & Sewer is the plausible alternative and is reported.
    "water is leaking from a burst pipe in the hallway of our apartment building": "Building Maintenance",
    "a tree branch has fallen down and is blocking the sidewalk": "Parks & Grounds",
    "rats were seen near the trash bins behind the restaurant": "Public Health & Pests",
    "loud music from the next building every night": "Noise & Disturbance",
    "a car has been parked in front of the driveway for days": "Parking & Vehicles",
    "someone spray painted the wall of the store on our street": "Graffiti & Vandalism",
    "asdfgh qwerty zxcvb": None,
}

TOP_FEATURES = 6
OUT_MD = config.REPORTS_METRICS / "demo_attribution.md"
OUT_JSON = config.REPORTS_METRICS / "demo_attribution.json"
OUT_FEATURES = config.REPORTS_METRICS / "demo_attribution__features.csv"


def fold_decomposition(tf, estimator, text: str, predicted: str, reference: str) -> tuple[float, pd.DataFrame]:
    """Exact per-feature decomposition of one fold's
    score(predicted) - score(reference); asserted against decision_function."""
    classes = list(estimator.classes_)
    p, r = classes.index(predicted), classes.index(reference)
    x = tf.transform([text])
    diff = estimator.coef_[p] - estimator.coef_[r]
    names = tf.get_feature_names_out()
    parts = pd.DataFrame({"feature": names[x.indices], "tfidf": x.data,
                          "weight_diff": diff[x.indices]})
    parts["contribution"] = parts["tfidf"] * parts["weight_diff"]
    intercept = float(estimator.intercept_[p] - estimator.intercept_[r])
    margin = float(parts["contribution"].sum() + intercept)
    scores = estimator.decision_function(x)[0]
    assert abs(margin - (scores[p] - scores[r])) < 1e-9, "decomposition does not add up"
    parts.attrs["intercept_diff"] = intercept
    return margin, parts


def attribute(pipeline, text: str, predicted: str, reference: str) -> dict:
    """Average the exact per-fold decompositions over the calibrated folds."""
    tf, cal = pipeline.named_steps["tfidf"], pipeline.named_steps["clf"]
    sums, margins, intercepts = defaultdict(float), [], []
    tfidf_value = {}
    for fold in cal.calibrated_classifiers_:
        margin, parts = fold_decomposition(tf, fold.estimator, text, predicted, reference)
        margins.append(margin)
        intercepts.append(parts.attrs["intercept_diff"])
        for part in parts.itertuples():
            sums[part.feature] += part.contribution
            tfidf_value[part.feature] = float(part.tfidf)
    n = len(cal.calibrated_classifiers_)
    contributions = (pd.DataFrame({"feature": list(sums), "mean_contribution": [v / n for v in sums.values()]})
                     .assign(tfidf=lambda d: d["feature"].map(tfidf_value))
                     .sort_values("mean_contribution", ascending=False).reset_index(drop=True))
    return {
        "reference": reference,
        "fold_margins": [round(m, 4) for m in margins],
        "mean_margin": round(float(np.mean(margins)), 4),
        "mean_intercept_diff": round(float(np.mean(intercepts)), 4),
        "contributions": contributions,
    }


def fold_scores(pipeline, text: str) -> tuple[np.ndarray, np.ndarray]:
    """Per-fold raw decision values (folds x classes) and the per-fold
    calibrated, normalised probabilities they map to."""
    tf, cal = pipeline.named_steps["tfidf"], pipeline.named_steps["clf"]
    x = tf.transform([text])
    raw, calibrated = [], []
    for fold in cal.calibrated_classifiers_:
        d = fold.estimator.decision_function(x)[0]
        p = np.array([c.predict(np.array([d[k]]))[0] for k, c in enumerate(fold.calibrators)])
        raw.append(d)
        calibrated.append(p / p.sum())
    return np.array(raw), np.array(calibrated)


def main() -> int:
    for required in (predict.DEFAULT_MODEL, predict.DEFAULT_METADATA, config.NYC_CLEAN_CSV, config.NYC_RAW_CSV):
        if not required.exists():
            print(f"ERROR: {required} not found.", file=sys.stderr)
            return 1
    config.ensure_directories()

    router = predict.ComplaintRouter()
    pipeline = router.pipeline
    tf, cal = pipeline.named_steps["tfidf"], pipeline.named_steps["clf"]
    classes = list(cal.classes_)
    unigrams = tf.build_analyzer()
    vocabulary = tf.vocabulary_

    # verify the fold/calibrator reconstruction reproduces predict_proba
    X = tf.transform([preprocessing.normalize_text(t) for t in predict.DEMO_COMPLAINTS])
    manual = np.zeros((X.shape[0], len(classes)))
    for fold in cal.calibrated_classifiers_:
        d = fold.estimator.decision_function(X)
        p = np.column_stack([c.predict(d[:, k]) for k, c in enumerate(fold.calibrators)])
        manual += p / p.sum(axis=1, keepdims=True)
    manual /= len(cal.calibrated_classifiers_)
    reconstruction_ok = bool(np.allclose(manual, pipeline.predict_proba(
        [preprocessing.normalize_text(t) for t in predict.DEMO_COMPLAINTS]), atol=1e-9))

    frame = error_analysis.load_prepared_frame()
    attributor = error_analysis.FieldAttributor(tf)
    evidence = error_analysis.TrainingEvidence(pipeline, frame, attributor)

    results, feature_rows = [], []
    md = ["# Demonstration error attribution -- deployed pipeline", "",
          f"Generated by `src/demo_attribution.py` "
          f"({datetime.now(timezone.utc).isoformat(timespec='seconds')}). Read-only.", "",
          "**Demonstration analysis, not evaluation.** The ten sentences are hand-written, "
          "not from the dataset, and unlabelled; the *expected* category is the author's "
          "reading (an assumption, stated per sentence). Nothing here measures accuracy -- "
          "see `model_comparison.md` for that. The model is the deployed pipeline exactly as "
          f"`predict.py` uses it (threshold {router.threshold}, {len(cal.calibrated_classifiers_)} "
          f"calibrated folds, {len(vocabulary):,} features). Reconstructing `predict_proba` from "
          f"the folds' LinearSVC decision values and per-class sigmoids: "
          f"{'matches' if reconstruction_ok else 'DOES NOT MATCH'}.", ""]
    print(f"threshold {router.threshold}; folds {len(cal.calibrated_classifiers_)}; "
          f"predict_proba reconstruction matches: {reconstruction_ok}")

    for text in predict.DEMO_COMPLAINTS:
        shipped = router.predict(text)
        normalized = shipped["normalized_text"]
        expected = EXPECTED[text]
        proba = pipeline.predict_proba([normalized])[0]
        order = np.argsort(-proba)
        predicted, runner_up = classes[order[0]], classes[order[1]]
        raw, calibrated = fold_scores(pipeline, normalized)
        raw_mean = raw.mean(axis=0)
        raw_top = classes[int(np.argmax(raw_mean))]

        tokens = unigrams(normalized)
        words = [t for t in tokens if " " not in t]
        in_vocab_words = [w for w in words if w in vocabulary]
        oov_words = sorted({w for w in words if w not in vocabulary})
        active = [t for t in tokens if t in vocabulary]

        outcome = ("referred" if shipped["needs_manual_review"] else "routed")
        if expected is None:
            verdict = "correct outcome (junk input referred)" if shipped["needs_manual_review"] \
                else "WRONG outcome (junk input routed)"
        elif predicted == expected and not shipped["needs_manual_review"]:
            verdict = "correct"
        elif predicted == expected:
            verdict = "correct class, referred (below threshold)"
        else:
            verdict = "MISSED (expected " + expected + ")"

        reference = expected if (expected and expected != predicted) else runner_up
        attribution = attribute(pipeline, normalized, predicted, reference) if active else None

        record = {
            "text": text, "normalized": normalized,
            "expected_assumption": expected,
            "shipped_category": shipped["predicted_category"],
            "shipped_confidence": round(shipped["confidence"], 4),
            "shipped_department": shipped["assigned_department"],
            "outcome": outcome, "verdict": verdict,
            "top3": [(classes[i], round(float(proba[i]), 4)) for i in order[:3]],
            "raw_decision_top": raw_top,
            "raw_vs_calibrated_ranking_differ": raw_top != predicted,
            "fold_raw_predicted": [round(float(v), 3) for v in raw[:, classes.index(predicted)]],
            "fold_raw_reference": [round(float(v), 3) for v in raw[:, classes.index(reference)]],
            "words_after_stopwords": words,
            "in_vocabulary_words": in_vocab_words,
            "out_of_vocabulary_words": oov_words,
            "active_features": active,
            "reference": reference,
        }
        if attribution:
            record.update({k: v for k, v in attribution.items() if k != "contributions"})
            top_for = attribution["contributions"][attribution["contributions"]["mean_contribution"] > 0].head(TOP_FEATURES)
            top_against = attribution["contributions"][attribution["contributions"]["mean_contribution"] < 0].sort_values("mean_contribution").head(TOP_FEATURES)
            for side, table in (("toward_predicted", top_for), ("toward_reference", top_against)):
                for part in table.itertuples():
                    by_cat = evidence.rows_by_category(part.feature)
                    feature_rows.append({
                        "text": text, "side": side, "feature": part.feature,
                        "tfidf": round(float(part.tfidf), 4),
                        "mean_contribution": round(float(part.mean_contribution), 4),
                        "training_location_share": round(evidence.location_share.get(part.feature, 0.0), 4),
                        "train_rows_in_predicted": int(by_cat.get(predicted, 0)),
                        "train_rows_in_reference": int(by_cat.get(reference, 0)),
                        "train_rows_total": int(sum(by_cat.values())),
                        "predicted_class_sources": evidence.sources_in_category(part.feature, predicted),
                        "reference_class_sources": evidence.sources_in_category(part.feature, reference),
                    })
            record["top_toward_predicted"] = [(p.feature, round(float(p.mean_contribution), 3)) for p in top_for.itertuples()]
            record["top_toward_reference"] = [(p.feature, round(float(p.mean_contribution), 3)) for p in top_against.itertuples()]
        results.append(record)

        # ---- markdown ----
        md += [f"## {text}", "",
               f"Shipped result: **{shipped['predicted_category']}** at {shipped['confidence']:.3f} "
               f"({shipped['confidence_type']}) → {shipped['assigned_department']} -- **{outcome}**. "
               f"Expected (assumption): {expected or 'none, junk'}. Verdict: **{verdict}**.", "",
               f"Calibrated top-3: " + "; ".join(f"{c} {p:.3f}" for c, p in record["top3"]) + ". "
               f"Raw-decision leader: {raw_top}"
               + (" (differs from the calibrated leader)" if record["raw_vs_calibrated_ranking_differ"] else "") + ".", "",
               f"Words after stop-word removal: {', '.join(words) or '(none)'}. "
               f"In vocabulary: {', '.join(in_vocab_words) or '(none)'}. "
               f"**Out of vocabulary: {', '.join(oov_words) or '(none)'}.** "
               f"Active features (incl. bigrams): {', '.join(active) or '(none -- all-zero vector, intercept-only prediction)'}.", ""]
        if attribution:
            md += [f"Decision decomposition, score({predicted}) − score({reference}), per fold "
                   f"{attribution['fold_margins']} (mean {attribution['mean_margin']:+.3f}; intercept part "
                   f"{attribution['mean_intercept_diff']:+.3f}):", "",
                   "| Feature | TF-IDF | Mean contribution | Location share in training | Rows in predicted / reference / all | Predicted-class sources | Reference-class sources |",
                   "|---|---|---|---|---|---|---|"]
            for row in [r for r in feature_rows if r["text"] == text]:
                md.append(f"| {row['feature']} | {row['tfidf']:.3f} | {row['mean_contribution']:+.3f} | "
                          f"{100 * row['training_location_share']:.0f}% | {row['train_rows_in_predicted']:,} / "
                          f"{row['train_rows_in_reference']:,} / {row['train_rows_total']:,} | "
                          f"{row['predicted_class_sources'] or '—'} | {row['reference_class_sources'] or '—'} |")
            md.append("")
        else:
            md += [f"No active feature: the TF-IDF vector is all zeros and every fold returns its "
                   f"largest intercept (raw leader {raw_top}); the calibrated probability of that "
                   f"class is {proba[order[0]]:.3f}, below the threshold, so the input is referred.", ""]
        print(f"  {text[:52]:<52} -> {predicted:<26} {shipped['confidence']:.3f} {outcome:<8} {verdict}")

    pd.DataFrame(feature_rows).to_csv(OUT_FEATURES, index=False)
    summary = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "model": str(router.model_path.name), "threshold": router.threshold,
        "folds": len(cal.calibrated_classifiers_), "vocabulary_size": len(vocabulary),
        "predict_proba_reconstruction_matches": reconstruction_ok,
        "results": results,
    }
    OUT_JSON.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    md += ["## Method notes", "",
           "* The deployed classifier is CalibratedClassifierCV(LinearSVC, method='sigmoid', cv=3): "
           "three LinearSVC fits on inner folds, each with a per-class sigmoid; the shipped "
           "probability is the mean of the three normalised sigmoid outputs. The reconstruction "
           "above confirms this to 1e-9.",
           "* Each fold's LinearSVC is linear, so score(predicted) − score(reference) decomposes "
           "exactly into per-feature terms plus an intercept term; the sum is asserted against "
           "`decision_function` for every fold. Contributions are averaged over folds.",
           "* Training evidence counts rows in the full prepared dataset (203,000 rows), which is "
           "what the deployed model was fitted on; location share is the rows-weighted share of "
           "the feature's occurrences whose tokens came only from `location_type`.", ""]
    OUT_MD.write_text("\n".join(md), encoding="utf-8")
    print(f"\nWrote {OUT_MD}\nWrote {OUT_JSON}\nWrote {OUT_FEATURES}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
