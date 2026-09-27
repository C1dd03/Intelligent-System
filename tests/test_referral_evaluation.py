"""Tests for the no-active-feature referral evaluation (src/referral_evaluation.py).

Synthetic checks: the rule refers exactly the featureless rows; before/after
bookkeeping (coverage, avoided errors, lost corrects, sink counts) is exact;
routing accuracy is computed on routed rows only and never credited for
referred rows; per-class recall against all rows does not credit referred
rows; matched-coverage referral takes the least-sure rows. Persisted checks
(skipped if absent): the grouped runs reproduce Phase 9, the identities
coverage = 1 - referred share and referred = wrong + right hold on every
run, and the rule is not implemented in the router. Nothing here fits on
project data.
"""

from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

import config
import predict
import referral_evaluation
import train_models

LABELS = ["A", "B", "C"]


@pytest.fixture
def svm_pipeline(training_frame):
    pipeline = Pipeline([
        ("tfidf", train_models.make_pipeline(LinearSVC()).named_steps["tfidf"]),
        ("clf", LinearSVC(random_state=config.SEED)),
    ])
    pipeline.fit(training_frame["complaint_text"], training_frame["category"])
    return pipeline


class TestRuleBookkeeping:
    def test_no_feature_mask_flags_only_rows_without_known_tokens(self, svm_pipeline):
        mask = referral_evaluation.no_feature_mask(svm_pipeline, pd.Series(["pothole street", "zzz qqq", ""]))
        assert mask.tolist() == [False, True, True]

    def test_apply_rule_counts_are_exact(self):
        y_true = np.array(["A", "A", "B", "B", "C", "C"])
        y_pred = np.array(["A", "B", "B", "A", "A", "C"])      # right, wrong, right, wrong, wrong, right
        referred = np.array([False, True, False, True, False, True])   # refers wrong, wrong, right
        r = referral_evaluation.apply_rule(y_true, y_pred, referred, LABELS)
        assert r["referred_rows"] == 3 and r["coverage"] == 0.5
        assert r["referred_wrong"] == 2 and r["referred_right"] == 1
        # values are rounded to 4 dp by the script, hence the tolerance
        assert r["accuracy_all_rows"] == 0.5                  # 3 of 6 right overall
        assert r["routing_accuracy_after"] == pytest.approx(2 / 3, abs=5e-5)   # routed rows: right, right, wrong
        assert r["auto_accuracy_all_rows_after"] == pytest.approx(2 / 6, abs=5e-5)  # referred right row is NOT credited
        assert r["sink_predicted_before"] == 0 and r["sink_true"] == 0

    def test_sink_counts_use_the_sink_class(self):
        sink = referral_evaluation.SINK_CLASS
        y_true = np.array([sink, "A", "A"])
        y_pred = np.array([sink, sink, sink])
        referred = np.array([False, False, True])
        r = referral_evaluation.apply_rule(y_true, y_pred, referred, [sink, "A"])
        assert r["sink_predicted_before"] == 3 and r["sink_predicted_after"] == 2
        assert r["sink_wrong_before"] == 2 and r["sink_wrong_after"] == 1 and r["sink_true"] == 1

    def test_everything_referred_gives_no_routing_accuracy(self):
        r = referral_evaluation.apply_rule(["A", "B"], ["A", "A"], np.array([True, True]), ["A", "B"])
        assert r["coverage"] == 0.0 and r["routing_accuracy_after"] is None and r["auto_accuracy_all_rows_after"] == 0.0


class TestPerClass:
    def test_recall_against_all_rows_does_not_credit_referred_rows(self):
        y_true = np.array(["A", "A", "A", "B"])
        y_pred = np.array(["A", "A", "B", "B"])
        referred = np.array([True, False, False, False])     # a correctly predicted A is referred
        rows = {r["class"]: r for r in referral_evaluation.per_class_before_after(y_true, y_pred, referred, ["A", "B"], {})}
        assert rows["A"]["recall_before"] == pytest.approx(2 / 3, abs=5e-5)
        assert rows["A"]["recall_after_routed"] == pytest.approx(1 / 2, abs=5e-5)     # routed A rows: right, wrong
        assert rows["A"]["recall_after_all_rows"] == pytest.approx(1 / 3, abs=5e-5)   # 1 credited of 3 A rows
        assert rows["A"]["referred"] == 1 and rows["A"]["support_routed"] == 2


class TestMatchedCoverage:
    def test_margin_referral_refers_the_least_sure_rows(self):
        y_true = np.array(["A"] * 10)
        y_pred = np.array(["A", "B", "A", "B", "A", "A", "A", "B", "A", "A"])
        sure = np.array([0.9, 0.1, 0.8, 0.2, 0.7, 0.6, 0.5, 0.3, 0.4, 1.0])
        m = referral_evaluation.margin_referral(y_true, y_pred, sure, coverage=0.7, labels=["A", "B"])
        assert m["matched_referred_rows"] == 3 and m["matched_coverage"] == 0.7
        assert m["matched_referred_wrong"] == 3 and m["matched_referred_right"] == 0   # the three least sure are the wrong ones
        assert m["matched_routing_accuracy"] == 1.0

    def test_sureness_uses_margin_for_svm(self, svm_pipeline):
        s = referral_evaluation.sureness(svm_pipeline, pd.Series(["pothole street", "loud music"]))
        assert s.shape == (2,) and (s >= 0).all()


class TestNotDeployed:
    def test_router_still_routes_by_threshold_only(self):
        """The rule is evaluated, not implemented: an all-unknown input is handled
        by the threshold alone. (The deployed calibrators happen to put it below
        0.65; this test pins that observed behaviour, not the rule.)"""
        if not predict.DEFAULT_MODEL.exists():
            pytest.skip("deployed pipeline not present")
        result = predict.ComplaintRouter().predict("asdfgh qwerty zxcvb")
        assert result["needs_manual_review"] is True
        assert "threshold" in result["reason"]                # referred because of confidence, not a feature rule


class TestPersisted:
    def test_grouped_runs_reproduce_phase9_and_identities_hold(self):
        if not (referral_evaluation.OUT_RUNS.exists() and referral_evaluation.OUT_JSON.exists()):
            pytest.skip("referral_evaluation artifacts not present")
        runs = pd.read_csv(referral_evaluation.OUT_RUNS)
        recorded = json.loads(referral_evaluation.OUT_JSON.read_text(encoding="utf-8"))
        assert recorded["rule_implemented_in_production"] is False and recorded["deployed_model_touched"] is False
        assert recorded["grouped"]["complete"] is True
        assert runs["matches_phase9"].astype(bool).all()
        assert np.allclose(runs["coverage"], 1 - runs["referred_rows"] / runs["n_rows"], atol=1e-4)
        assert (runs["referred_rows"] == runs["referred_wrong"] + runs["referred_right"]).all()
        assert (runs["sink_wrong_after"] <= runs["sink_wrong_before"]).all()
        assert (runs["routing_accuracy_after"] >= runs["auto_accuracy_all_rows_after"] - 1e-9).all()

    def test_split_evaluation_matches_the_comparison_table(self):
        comparison = config.REPORTS_METRICS / "model_comparison.csv"
        if not (referral_evaluation.OUT_SPLITS.exists() and comparison.exists()):
            pytest.skip("split evaluation or comparison table not present")
        splits = pd.read_csv(referral_evaluation.OUT_SPLITS)
        table = pd.read_csv(comparison).set_index(["split", "model"])
        base = splits[splits["variant"] == "baseline"]
        for r in base.itertuples():
            assert r.accuracy_all_rows == table.loc[(r.split, r.model), "accuracy"]
            assert r.f1_macro_all_rows == table.loc[(r.split, r.model), "f1_macro"]
