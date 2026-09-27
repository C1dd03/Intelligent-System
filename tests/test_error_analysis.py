"""Tests for the error-analysis script (src/error_analysis.py).

The analysis rests on three mechanical claims, each tested on tiny synthetic
data: (1) the confusion-pair table counts rows, texts and descriptors
correctly; (2) the per-feature decomposition of a Linear SVM decision is
exact; (3) tokens are attributed to their source field by position. A
consistency test checks the persisted pair table, if present, against the
recorded predictions. Nothing here trains on project data.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest
from sklearn.pipeline import Pipeline
from sklearn.svm import LinearSVC

import config
import error_analysis
import evaluate_models
import train_models


def _test_frame():
    return pd.DataFrame({
        "complaint_text": ["a", "a", "b", "c", "c", "d"],
        "category":       ["X", "X", "X", "Y", "Y", "Y"],
        "predicted":      ["Y", "Y", "Y", "Y", "X", "Y"],
        "descriptor_group": ["da", "da", "db", "dc", "dc", "dd"],
        "complaint_type_raw": ["TA", "TA", "TB", "TC", "TC", "TD"],
        "agency_raw": ["AG1", "AG1", "AG2", "AG3", "AG3", "AG3"],
    })


class TestConfusionPairs:
    def test_counts_rows_texts_and_descriptors_per_pair(self):
        pairs = error_analysis.confusion_pairs(_test_frame()).set_index(["actual", "predicted"])
        xy = pairs.loc[("X", "Y")]
        assert xy["rows"] == 3 and xy["distinct_texts"] == 2 and xy["distinct_descriptors"] == 2
        assert xy["pct_of_actual"] == 100.0                 # all three X rows are wrong
        yx = pairs.loc[("Y", "X")]
        assert yx["rows"] == 1 and yx["pct_of_actual"] == pytest.approx(33.3)
        assert "TA (2)" in xy["complaint_types"] and "AG1 (2)" in xy["agencies"]

    def test_largest_pair_comes_first(self):
        pairs = error_analysis.confusion_pairs(_test_frame())
        assert list(pairs["rows"]) == sorted(pairs["rows"], reverse=True)

    def test_no_errors_gives_an_empty_table(self):
        frame = _test_frame()
        frame["predicted"] = frame["category"]
        assert error_analysis.confusion_pairs(frame).empty


@pytest.fixture
def svm_pipeline(training_frame):
    pipeline = Pipeline([
        ("tfidf", train_models.make_pipeline(LinearSVC()).named_steps["tfidf"]),
        ("clf", LinearSVC(random_state=config.SEED)),
    ])
    pipeline.fit(training_frame["complaint_text"], training_frame["category"])
    return pipeline


class TestDecomposition:
    def test_contributions_plus_intercept_equal_the_decision_difference(self, svm_pipeline):
        clf = svm_pipeline.named_steps["clf"]
        text = "water leaking onto the street surface"
        classes = list(clf.classes_)
        margin, parts = error_analysis.decompose(svm_pipeline, text, classes[0], classes[1])
        scores = clf.decision_function(svm_pipeline.named_steps["tfidf"].transform([text]))[0]
        assert margin == pytest.approx(scores[0] - scores[1])
        assert parts["contribution"].sum() + parts.attrs["intercept_diff"] == pytest.approx(margin)
        assert list(parts["contribution"]) == sorted(parts["contribution"], reverse=True)

    def test_only_active_features_appear(self, svm_pipeline):
        clf = svm_pipeline.named_steps["clf"]
        classes = list(clf.classes_)
        _, parts = error_analysis.decompose(svm_pipeline, "pothole street", classes[0], classes[1])
        vocab = svm_pipeline.named_steps["tfidf"].vocabulary_
        assert set(parts["feature"]) <= set(vocab)
        assert all(f in ("pothole", "street", "pothole street") for f in parts["feature"])


class TestDescribeText:
    @pytest.fixture
    def attributor(self, tmp_path, svm_pipeline):
        raw = pd.DataFrame({
            "descriptor": ["Water Leak", "Pothole"],
            "descriptor_2": [None, "N/A"],
            "location_type": ["Street", "Street"],
        })
        raw.to_csv(tmp_path / "raw.csv", index=False)
        return error_analysis.FieldAttributor(svm_pipeline.named_steps["tfidf"], tmp_path / "raw.csv")

    def test_push_plus_pull_plus_intercept_is_the_margin(self, svm_pipeline, attributor):
        record, _ = error_analysis.describe_text(
            svm_pipeline, attributor, "water leak street", "Water & Sewer", "Road Infrastructure")
        assert record["push_toward_predicted"] >= 0 >= record["pull_toward_actual"]
        assert (record["push_toward_predicted"] + record["pull_toward_actual"]
                + record["intercept_diff"]) == pytest.approx(record["margin"], abs=2e-4)
        assert record["top_features_toward_predicted"] or record["top_features_toward_actual"]

    def test_out_of_vocabulary_tokens_are_those_without_a_feature(self, svm_pipeline, attributor):
        vocabulary = svm_pipeline.named_steps["tfidf"].vocabulary_
        # "water", "pipe" and "street" each occur in at least min_df=2 training texts
        record, _ = error_analysis.describe_text(
            svm_pipeline, attributor, "water pipe street", "Water & Sewer", "Road Infrastructure")
        assert record["out_of_vocabulary_tokens"] == ""
        # "zebra" never occurs; "leak" occurs in exactly one training text and is
        # dropped by min_df, so the model has no feature for it either
        record, _ = error_analysis.describe_text(
            svm_pipeline, attributor, "zebra leak street", "Water & Sewer", "Road Infrastructure")
        assert record["out_of_vocabulary_tokens"] == "leak zebra"
        assert "zebra" not in vocabulary and "leak" not in vocabulary


class TestFieldAttribution:
    @pytest.fixture
    def attributor(self, tmp_path, svm_pipeline):
        raw = pd.DataFrame({
            "descriptor": ["Pothole", "Loud Music/Party", "Pothole"],
            "descriptor_2": ["N/A", None, "N/A"],
            "location_type": ["Street", "Residential Building", "Street"],
        })
        raw.to_csv(tmp_path / "raw.csv", index=False)
        return error_analysis.FieldAttributor(svm_pipeline.named_steps["tfidf"], tmp_path / "raw.csv")

    def test_tokens_are_attributed_by_position_and_bigrams_may_straddle(self, attributor):
        fields = attributor.features_by_field("loud music party residential building")
        assert fields["loud"] == {"descriptor"}
        assert fields["party"] == {"descriptor"}
        assert fields["residential"] == {"location_type"}
        assert fields["residential building"] == {"location_type"}
        assert fields["party residential"] == {"descriptor", "location_type"}
        assert error_analysis.field_kind(fields["residential building"]) == "location"
        assert error_analysis.field_kind(fields["party residential"]) == "mixed"
        assert error_analysis.field_kind(fields["loud music"]) == "descriptor"

    def test_untraceable_text_is_left_unattributed_not_guessed(self, attributor):
        assert attributor.features_by_field("never seen before") == {}
        assert error_analysis.field_kind(None) == "unattributed"

    def test_sentinel_descriptor_2_leaves_no_token(self, attributor):
        fields = attributor.features_by_field("pothole street")
        assert set(fields) == {"pothole", "street", "pothole street"}
        assert fields["street"] == {"location_type"}


class TestPersistedPairs:
    def test_persisted_pairs_match_the_recorded_predictions(self):
        path = error_analysis.OUT_PAIRS
        predictions = config.MODELS_PRIMARY / "predictions__descriptor_disjoint.csv"
        if not (path.exists() and predictions.exists()):
            pytest.skip("error_analysis__confusion_pairs.csv or predictions not present")
        pairs = pd.read_csv(path)
        pairs = pairs[(pairs["split"] == "descriptor_disjoint")]
        recorded = pd.read_csv(predictions)
        recorded = recorded[recorded["model"] == error_analysis.MODEL]
        labels = sorted(recorded["y_true"].unique())
        expected = evaluate_models.top_confusions(recorded["y_true"], recorded["y_pred"], labels, limit=1000)
        merged = expected.merge(pairs, on=["actual", "predicted"], how="outer", indicator=True)
        assert (merged["_merge"] == "both").all()
        assert (merged["count"] == merged["rows"]).all()
        assert np.allclose(merged["pct_of_actual_class"], merged["pct_of_actual"])
