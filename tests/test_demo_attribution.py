"""Tests for the demonstration attribution (src/demo_attribution.py).

Synthetic checks on a small calibrated pipeline: the per-fold decomposition
adds up to the fold's decision difference, the averaged attribution is
consistent with the folds, and the fold/sigmoid reconstruction equals
predict_proba. Persisted checks (skipped if absent): every demo sentence is
present and the shipped category/confidence recorded in the JSON equal what
predict.ComplaintRouter returns now. Nothing here changes any artifact.
"""

from __future__ import annotations

import json

import numpy as np
import pytest
from sklearn.calibration import CalibratedClassifierCV
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

import config
import demo_attribution
import predict
import train_models


@pytest.fixture
def calibrated_pipeline(training_frame):
    pipeline = Pipeline([
        ("tfidf", train_models.make_pipeline(LinearSVC()).named_steps["tfidf"]),
        ("clf", CalibratedClassifierCV(LinearSVC(random_state=config.SEED), method="sigmoid", cv=2)),
    ])
    pipeline.fit(training_frame["complaint_text"], training_frame["category"])
    return pipeline


class TestFoldDecomposition:
    def test_each_fold_adds_up_to_its_decision_difference(self, calibrated_pipeline):
        tf, cal = calibrated_pipeline.named_steps["tfidf"], calibrated_pipeline.named_steps["clf"]
        classes = list(cal.classes_)
        for fold in cal.calibrated_classifiers_:
            margin, parts = demo_attribution.fold_decomposition(
                tf, fold.estimator, "water pipe street surface", classes[0], classes[1])
            scores = fold.estimator.decision_function(tf.transform(["water pipe street surface"]))[0]
            assert margin == pytest.approx(scores[0] - scores[1])
            assert parts["contribution"].sum() + parts.attrs["intercept_diff"] == pytest.approx(margin)

    def test_attribution_averages_the_folds(self, calibrated_pipeline):
        cal = calibrated_pipeline.named_steps["clf"]
        classes = list(cal.classes_)
        result = demo_attribution.attribute(calibrated_pipeline, "water pipe street surface", classes[0], classes[1])
        assert len(result["fold_margins"]) == len(cal.calibrated_classifiers_)
        assert result["mean_margin"] == pytest.approx(np.mean(result["fold_margins"]), abs=1e-3)
        total = result["contributions"]["mean_contribution"].sum() + result["mean_intercept_diff"]
        assert total == pytest.approx(result["mean_margin"], abs=1e-3)

    def test_fold_scores_reproduce_predict_proba(self, calibrated_pipeline):
        text = "garbage bins street"
        _, calibrated = demo_attribution.fold_scores(calibrated_pipeline, text)
        assert calibrated.mean(axis=0) == pytest.approx(calibrated_pipeline.predict_proba([text])[0], abs=1e-9)


class TestExpectedAssumptions:
    def test_every_demo_sentence_has_a_stated_expectation(self):
        assert set(demo_attribution.EXPECTED) == set(predict.DEMO_COMPLAINTS)

    def test_expectations_are_real_categories_or_none(self):
        import routing
        for value in demo_attribution.EXPECTED.values():
            assert value is None or value in routing.CATEGORY_TO_DEPARTMENT


class TestPersisted:
    def test_recorded_shipped_results_match_the_router_now(self):
        if not (demo_attribution.OUT_JSON.exists() and predict.DEFAULT_MODEL.exists()):
            pytest.skip("demo_attribution.json or the deployed model not present")
        recorded = json.loads(demo_attribution.OUT_JSON.read_text(encoding="utf-8"))
        assert recorded["predict_proba_reconstruction_matches"] is True
        assert [r["text"] for r in recorded["results"]] == predict.DEMO_COMPLAINTS
        router = predict.ComplaintRouter()
        for r in recorded["results"]:
            now = router.predict(r["text"])
            assert now["predicted_category"] == r["shipped_category"]
            assert now["confidence"] == pytest.approx(r["shipped_confidence"], abs=1e-4)
            assert now["assigned_department"] == r["shipped_department"]
            assert (now["needs_manual_review"]) == (r["outcome"] == "referred")
