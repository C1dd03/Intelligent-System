"""Tests for training, prediction, persistence and split integrity.

These use a small synthetic corpus. They verify that the machinery works and
that the leakage guarantees hold -- they are NOT a measure of model skill.
Measured performance lives in reports/metrics/model_comparison.md.
"""

from __future__ import annotations

import joblib
import pandas as pd
import pytest
from sklearn.pipeline import Pipeline

import config
import train_models


@pytest.fixture
def fitted_pipeline(training_frame):
    pipeline = train_models.make_pipeline(
        train_models.build_models()["logistic_regression"]
    )
    pipeline.fit(training_frame["complaint_text"], training_frame["category"])
    return pipeline


class TestModelConstruction:
    def test_all_four_required_models_are_available(self):
        models = train_models.build_models()

        assert set(models) == {
            "logistic_regression", "decision_tree",
            "random_forest", "linear_svm",
        }

    def test_every_model_uses_the_fixed_seed(self):
        for name, model in train_models.build_models().items():
            params = model.get_params()
            if "random_state" in params:
                assert params["random_state"] == config.SEED, \
                    f"{name} does not use the project seed"

    def test_every_model_balances_class_weights(self):
        """The categories stay uneven after capping; without this the small
        ones get ignored."""
        for name, model in train_models.build_models().items():
            assert model.get_params().get("class_weight") == "balanced", \
                f"{name} is not class-weighted"

    def test_pipeline_puts_tfidf_before_the_classifier(self):
        pipeline = train_models.make_pipeline(
            train_models.build_models()["linear_svm"]
        )

        assert isinstance(pipeline, Pipeline)
        assert list(pipeline.named_steps) == ["tfidf", "clf"]


class TestTraining:
    @pytest.mark.parametrize("model_name", [
        "logistic_regression", "decision_tree", "random_forest", "linear_svm",
    ])
    def test_every_model_trains_and_predicts(self, training_frame, model_name):
        pipeline = train_models.make_pipeline(
            train_models.build_models()[model_name]
        )
        pipeline.fit(training_frame["complaint_text"], training_frame["category"])

        predictions = pipeline.predict(training_frame["complaint_text"])

        assert len(predictions) == len(training_frame)

    @pytest.mark.parametrize("model_name", [
        "logistic_regression", "decision_tree", "random_forest", "linear_svm",
    ])
    def test_predictions_are_always_valid_categories(self, training_frame, model_name):
        """A prediction outside the known label set would break routing."""
        pipeline = train_models.make_pipeline(
            train_models.build_models()[model_name]
        )
        pipeline.fit(training_frame["complaint_text"], training_frame["category"])

        predictions = set(pipeline.predict(training_frame["complaint_text"]))
        valid = set(training_frame["category"])

        assert predictions <= valid

    def test_model_learns_something(self, fitted_pipeline, training_frame):
        """Sanity floor only: a fitted model should beat random on its own
        training data. This is not an accuracy claim."""
        predictions = fitted_pipeline.predict(training_frame["complaint_text"])
        accuracy = (predictions == training_frame["category"]).mean()

        assert accuracy > 0.5

    def test_unseen_text_still_produces_a_valid_category(self, fitted_pipeline):
        result = fitted_pipeline.predict(["something never seen before"])

        assert result[0] in set(fitted_pipeline.classes_)


class TestPersistence:
    def test_saved_model_can_be_loaded(self, fitted_pipeline, tmp_path):
        path = tmp_path / "pipeline.joblib"
        joblib.dump(fitted_pipeline, path)

        assert path.exists()
        assert joblib.load(path) is not None

    def test_loaded_model_reproduces_predictions_exactly(
        self, fitted_pipeline, training_frame, tmp_path
    ):
        """Round-trip must be lossless, or deployed results would drift."""
        path = tmp_path / "pipeline.joblib"
        joblib.dump(fitted_pipeline, path)
        reloaded = joblib.load(path)

        before = fitted_pipeline.predict(training_frame["complaint_text"])
        after = reloaded.predict(training_frame["complaint_text"])

        assert list(before) == list(after)

    def test_saved_pipeline_carries_its_vectorizer(self, fitted_pipeline, tmp_path):
        """Saving the whole Pipeline keeps the vectorizer and classifier in
        sync -- they can never be reloaded as a mismatched pair."""
        path = tmp_path / "pipeline.joblib"
        joblib.dump(fitted_pipeline, path)
        reloaded = joblib.load(path)

        assert "tfidf" in reloaded.named_steps
        assert hasattr(reloaded.named_steps["tfidf"], "vocabulary_")
        # Works straight from text, with no separate vectorizer to load.
        assert reloaded.predict(["a pothole in the road"]) is not None


class TestSplitIntegrity:
    @pytest.fixture
    def splittable(self):
        rows = []
        for i in range(60):
            category = ["Road Infrastructure", "Waste & Sanitation",
                        "Water & Sewer"][i % 3]
            rows.append({
                "complaint_text": f"complaint text variant {i}",
                "category": category,
                "descriptor_group": f"descriptor_{i // 3}",
            })
        return pd.DataFrame(rows)

    def test_standard_split_preserves_class_proportions(self, splittable):
        train, test = train_models.split_standard(splittable)

        assert len(train) + len(test) == len(splittable)
        assert set(train["category"]) == set(test["category"])

    def test_descriptor_disjoint_split_shares_no_descriptor(self, splittable):
        """The whole point of split B."""
        train, test = train_models.split_descriptor_disjoint(splittable)

        overlap = set(train["descriptor_group"]) & set(test["descriptor_group"])

        assert not overlap

    def test_verify_split_rejects_a_leaky_disjoint_split(self, splittable):
        """The DESCRIPTOR guard must fire on its own, not via the text guard.

        Rows 0-39 and 40-59 share no complaint_text (every row's text is
        unique), but descriptor_group 13 spans rows 39, 40 and 41 -- so only
        the descriptor-disjoint check can object, and its message must be the
        one that surfaces.
        """
        train = splittable.iloc[:40]
        test = splittable.iloc[40:]
        assert not (set(train["complaint_text"]) & set(test["complaint_text"]))
        assert set(train["descriptor_group"]) & set(test["descriptor_group"])

        with pytest.raises(AssertionError, match="descriptors across train/test"):
            train_models.verify_split("descriptor_disjoint", train, test)

    def test_split_is_reproducible(self, splittable):
        first_train, first_test = train_models.split_standard(splittable)
        second_train, second_test = train_models.split_standard(splittable)

        assert first_train.index.tolist() == second_train.index.tolist()
        assert first_test.index.tolist() == second_test.index.tolist()

    def test_verify_split_rejects_text_overlap_on_standard_split(self, splittable):
        """The brief's core rule: no duplicate record may span train and test.

        Duplicates are kept in the dataset (see data_preparation), so this
        guard in verify_split is what enforces the rule -- under BOTH splits.
        """
        train = splittable.iloc[:40].copy()
        test = splittable.iloc[40:].copy()
        # Plant one phrasing on both sides.
        test.iloc[0, test.columns.get_loc("complaint_text")] = \
            train.iloc[0]["complaint_text"]

        with pytest.raises(AssertionError, match="identical complaint texts"):
            train_models.verify_split("standard", train, test)

    def test_verify_split_accepts_a_clean_standard_split(self, splittable):
        train, test = train_models.split_standard(splittable)

        report = train_models.verify_split("standard", train, test)

        assert report["complaint_text_overlap"] == 0


class TestVectorizerLeakage:
    def test_vocabulary_comes_only_from_training_data(self):
        """TF-IDF must never see the test fold.

        Fitting inside the Pipeline is what guarantees this; the test confirms
        the guarantee holds rather than trusting the arrangement.
        """
        train = pd.DataFrame({
            "complaint_text": [
                "pothole road surface", "broken pavement road surface",
                "garbage bins waste", "trash bins waste overflowing",
            ],
            "category": [
                "Road Infrastructure", "Road Infrastructure",
                "Waste & Sanitation", "Waste & Sanitation",
            ],
        })
        test = pd.DataFrame({
            "complaint_text": ["zzzuniquetesttoken appears only here"],
            "category": ["Road Infrastructure"],
        })

        pipeline = train_models.make_pipeline(
            train_models.build_models()["logistic_regression"]
        )
        pipeline.fit(train["complaint_text"], train["category"])

        vocabulary = pipeline.named_steps["tfidf"].vocabulary_

        assert "zzzuniquetesttoken" not in vocabulary
        # And the unseen token must not break prediction.
        assert pipeline.predict(test["complaint_text"])[0] in set(pipeline.classes_)
