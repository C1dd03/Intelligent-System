"""Tests for the inference-time location sensitivity and margin analyses
(src/location_sensitivity.py, src/margin_analysis.py).

Synthetic checks: stripping removes exactly the location field and nothing
else; untraceable texts are left alone; transition counts are right; the
top-2 margin is what it says; the referral curve refers the least-sure rows.
Persisted checks (skipped if the artifacts are absent): the sensitivity CSV's
as-trained metrics equal the comparison table, and the margin curve is
internally consistent. Nothing here trains on project data.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

import config
import error_analysis
import location_sensitivity
import margin_analysis
import train_models


@pytest.fixture
def svm_pipeline(training_frame):
    pipeline = Pipeline([
        ("tfidf", train_models.make_pipeline(LinearSVC()).named_steps["tfidf"]),
        ("clf", LinearSVC(random_state=config.SEED)),
    ])
    pipeline.fit(training_frame["complaint_text"], training_frame["category"])
    return pipeline


@pytest.fixture
def attributor(tmp_path, svm_pipeline):
    raw = pd.DataFrame({
        "descriptor": ["Sidewalk Condition", "Loud Music/Party", "N/A"],
        "descriptor_2": ["Cracked", None, None],
        "location_type": ["Sidewalk", "Residential Building", "Park"],
    })
    raw.to_csv(tmp_path / "raw.csv", index=False)
    return error_analysis.FieldAttributor(svm_pipeline.named_steps["tfidf"], tmp_path / "raw.csv")


class TestStripLocation:
    def test_only_the_location_field_is_removed(self, attributor):
        texts = pd.Series(["sidewalk condition cracked sidewalk", "loud music party residential building"])
        stripped, stats = location_sensitivity.strip_location(texts, attributor)
        # descriptor's own "sidewalk" survives; the location "sidewalk" goes
        assert stripped.tolist() == ["sidewalk condition cracked", "loud music party"]
        assert stats == {"distinct_texts": 2, "traced": 2, "untraced_kept_as_is": 0, "emptied_location_only": 0}

    def test_untraceable_text_is_kept_and_counted(self, attributor):
        texts = pd.Series(["never seen phrase", "loud music party residential building"])
        stripped, stats = location_sensitivity.strip_location(texts, attributor)
        assert stripped.tolist() == ["never seen phrase", "loud music party"]
        assert stats["untraced_kept_as_is"] == 1 and stats["traced"] == 1

    def test_location_only_text_becomes_empty_and_is_counted(self, attributor):
        stripped, stats = location_sensitivity.strip_location(pd.Series(["park"]), attributor)
        assert stripped.tolist() == [""]
        assert stats["emptied_location_only"] == 1

    def test_index_is_preserved(self, attributor):
        texts = pd.Series(["park", "loud music party residential building"], index=[7, 3])
        stripped, _ = location_sensitivity.strip_location(texts, attributor)
        assert list(stripped.index) == [7, 3]


class TestTransitions:
    def test_counts_each_kind_of_move(self):
        actual = pd.Series(["A", "A", "B", "B", "C"])
        before = pd.Series(["B", "A", "B", "A", "A"])   # wrong, right, right, wrong, wrong
        after = pd.Series(["A", "B", "B", "C", "B"])    # ->right, ->wrong, same, wrong->wrong, wrong->wrong
        t = location_sensitivity.transitions(actual, before, after)
        assert t == {"rows_changed": 4, "change_rate": 0.8, "wrong_to_right": 1,
                     "right_to_wrong": 1, "wrong_to_wrong": 2}


class TestMargin:
    def test_top2_margin_is_top_score_minus_second(self, svm_pipeline, training_frame):
        texts = training_frame["complaint_text"].head(4)
        margin = margin_analysis.top2_margin(svm_pipeline, texts)
        scores = svm_pipeline.named_steps["clf"].decision_function(
            svm_pipeline.named_steps["tfidf"].transform(texts))
        expected = np.sort(scores, axis=1)[:, -1] - np.sort(scores, axis=1)[:, -2]
        assert margin == pytest.approx(expected)
        assert (margin >= 0).all()

    def test_referral_curve_refers_the_least_sure_rows(self):
        margin = np.array([0.9, 0.1, 0.5, 0.2, 0.7, 0.3, 0.8, 0.4, 0.6, 1.0])
        correct = margin >= 0.35                      # the unsure rows are the wrong ones
        curve = margin_analysis.referral_curve(margin, correct, coverages=(1.0, 0.8, 0.6))
        row = curve.set_index("coverage")
        assert row.loc[1.0, "n_referred"] == 0 and row.loc[1.0, "accuracy_on_answered"] == 0.7
        assert row.loc[0.8, "n_referred"] == 2 and row.loc[0.8, "errors_referred"] == 2
        assert row.loc[0.6, "n_referred"] == 4 and row.loc[0.6, "accuracy_on_answered"] == 1.0
        assert row.loc[0.6, "margin_cutoff"] == 0.4
        assert (curve["n_answered"] + curve["n_referred"] == 10).all()


class TestPersisted:
    def test_as_trained_metrics_equal_the_comparison_table(self):
        comparison = config.REPORTS_METRICS / "model_comparison.csv"
        if not (location_sensitivity.OUT_CSV.exists() and comparison.exists()):
            pytest.skip("location_sensitivity.csv or model_comparison.csv not present")
        sens = pd.read_csv(location_sensitivity.OUT_CSV)
        table = pd.read_csv(comparison).set_index(["split", "model"])
        assert len(sens) == 8
        for r in sens.itertuples():
            assert r.reproduces_recorded_predictions == 1.0, (r.split, r.model)
            assert r.accuracy_as_trained == table.loc[(r.split, r.model), "accuracy"]
            assert r.f1_macro_as_trained == table.loc[(r.split, r.model), "f1_macro"]
            assert r.rows_changed == r.wrong_to_right + r.right_to_wrong + r.wrong_to_wrong

    def test_persisted_referral_curve_is_consistent(self):
        if not margin_analysis.OUT_CURVE.exists():
            pytest.skip("margin_analysis__referral_curve.csv not present")
        curve = pd.read_csv(margin_analysis.OUT_CURVE)
        assert (curve["n_answered"] + curve["n_referred"] == curve["n_answered"].iloc[0] + curve["n_referred"].iloc[0]).all()
        assert (curve["errors_referred"] <= curve["errors_total"]).all()
        assert list(curve["coverage"]) == sorted(curve["coverage"], reverse=True)
        assert (curve["n_referred"].diff().dropna() >= 0).all()
