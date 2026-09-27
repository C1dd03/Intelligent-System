"""End-to-end tests: complaint -> ML prediction -> category -> department.

Two groups:

  * Tests that build a throwaway model from synthetic data. These always run
    and exercise the full path including persistence.

  * Tests that use the real saved artifacts. These skip with a clear reason
    when the pipeline has not been run yet, so a fresh checkout still gets a
    green suite rather than confusing failures.
"""

from __future__ import annotations

import json

import joblib
import pandas as pd
import pytest

import config
import predict
import routing
import train_models

FINAL_MODEL = config.MODELS_PRIMARY / "complaint_pipeline.joblib"
CLEAN_DATA = config.NYC_CLEAN_CSV

needs_trained_model = pytest.mark.skipif(
    not FINAL_MODEL.exists(),
    reason="no trained model yet -- run finalize_model.py",
)
needs_prepared_data = pytest.mark.skipif(
    not CLEAN_DATA.exists(),
    reason="no prepared dataset yet -- run data_preparation.py",
)


@pytest.fixture(scope="module")
def synthetic_router(tmp_path_factory):
    """A complete ComplaintRouter built from synthetic data."""
    rows = [
        ("pothole street surface broken", "Road Infrastructure"),
        ("cracked road surface damaged", "Road Infrastructure"),
        ("broken pavement street defect", "Road Infrastructure"),
        ("road surface cave in street", "Road Infrastructure"),
        ("street light out dark lamp", "Street Lighting & Signals"),
        ("lamp post not working light", "Street Lighting & Signals"),
        ("traffic signal broken light", "Street Lighting & Signals"),
        ("street lamp flickering light out", "Street Lighting & Signals"),
        ("garbage not collected bins waste", "Waste & Sanitation"),
        ("trash overflowing bins waste", "Waste & Sanitation"),
        ("missed collection garbage waste", "Waste & Sanitation"),
        ("rubbish dumped illegally waste bins", "Waste & Sanitation"),
        ("water leak pipe burst", "Water & Sewer"),
        ("sewer backup drain blocked water", "Water & Sewer"),
        ("water main leaking pipe", "Water & Sewer"),
        ("drain overflowing sewer water", "Water & Sewer"),
    ]
    frame = pd.DataFrame(rows, columns=["complaint_text", "category"])

    pipeline = train_models.make_pipeline(
        train_models.build_models()["logistic_regression"]
    )
    pipeline.fit(frame["complaint_text"], frame["category"])

    directory = tmp_path_factory.mktemp("model")
    model_path = directory / "complaint_pipeline.joblib"
    metadata_path = directory / "model_metadata.json"

    joblib.dump(pipeline, model_path)
    metadata_path.write_text(json.dumps({
        "selected_model": "logistic_regression",
        "confidence_type": "probability",
        "low_confidence_threshold": 0.45,
    }), encoding="utf-8")

    return predict.ComplaintRouter(model_path=model_path,
                                   metadata_path=metadata_path)


class TestFullPath:
    def test_complaint_reaches_a_department(self, synthetic_router):
        result = synthetic_router.predict("there is a pothole in the road")

        assert result["predicted_category"] is not None
        assert result["assigned_department"]

    def test_result_contains_every_required_field(self, synthetic_router):
        """The brief specifies what a prediction must report."""
        result = synthetic_router.predict("street light out")

        for field in ("complaint", "predicted_category", "confidence",
                      "confidence_type", "assigned_department",
                      "needs_manual_review"):
            assert field in result

    def test_category_and_department_are_consistent(self, synthetic_router):
        """The department must be whatever the routing table says for the
        predicted category -- routing must not invent its own answer."""
        result = synthetic_router.predict("garbage has not been collected")

        if not result["needs_manual_review"]:
            assert result["assigned_department"] == \
                routing.route(result["predicted_category"])

    def test_predicted_category_is_always_routable(self, synthetic_router):
        complaints = [
            "pothole in the road surface",
            "street lamp is out",
            "bins overflowing with trash",
            "a pipe is leaking water",
        ]
        for complaint in complaints:
            result = synthetic_router.predict(complaint)
            assert result["assigned_department"] != ""

    def test_confidence_is_a_real_probability(self, synthetic_router):
        result = synthetic_router.predict("water leaking from a pipe")

        assert result["confidence_type"] == "probability"
        assert 0.0 <= result["confidence"] <= 1.0

    def test_batch_prediction(self, synthetic_router):
        frame = synthetic_router.predict_batch([
            "pothole in road", "street light out", "garbage uncollected",
        ])

        assert len(frame) == 3
        assert "assigned_department" in frame.columns


class TestDegenerateInput:
    """A routing system must not crash on junk."""

    @pytest.mark.parametrize("text", ["", "   ", "!!!", "N/A", "???"])
    def test_empty_or_meaningless_input_goes_to_manual_review(
        self, synthetic_router, text
    ):
        result = synthetic_router.predict(text)

        assert result["needs_manual_review"]
        assert result["assigned_department"] == routing.FALLBACK_DEPARTMENT
        assert result["reason"]

    def test_empty_input_does_not_invent_a_confidence(self, synthetic_router):
        result = synthetic_router.predict("")

        assert result["confidence"] is None
        assert result["confidence_type"] == "not_applicable"

    def test_none_input_does_not_crash(self, synthetic_router):
        result = synthetic_router.predict(None)

        assert result["needs_manual_review"]

    def test_very_long_input_is_handled(self, synthetic_router):
        result = synthetic_router.predict("pothole " * 5000)

        assert result["assigned_department"]


class TestLowConfidenceFallback:
    def test_threshold_diverts_to_manual_review(self, synthetic_router):
        """With the threshold raised to 1.0, nothing can clear it, so every
        complaint must be referred rather than force-fitted to a category."""
        original = synthetic_router.threshold
        try:
            synthetic_router.threshold = 1.0
            result = synthetic_router.predict("pothole in the road")

            assert result["needs_manual_review"]
            assert result["assigned_department"] == routing.FALLBACK_DEPARTMENT
            # The model's opinion is still reported, just not acted on.
            assert result["predicted_category"] is not None
        finally:
            synthetic_router.threshold = original

    def test_confident_prediction_is_routed_normally(self, synthetic_router):
        original = synthetic_router.threshold
        try:
            synthetic_router.threshold = 0.0
            result = synthetic_router.predict("pothole in the road")

            assert not result["needs_manual_review"]
        finally:
            synthetic_router.threshold = original


# --------------------------------------------------------------------------
# Tests against the REAL trained artifacts.
# --------------------------------------------------------------------------
class TestRealModel:
    @needs_trained_model
    def test_real_model_loads(self):
        router = predict.ComplaintRouter()

        assert router.pipeline is not None
        assert len(router.categories) > 0

    @needs_trained_model
    def test_every_real_category_has_a_department(self):
        """No category the deployed model can emit may be unroutable."""
        router = predict.ComplaintRouter()
        report = routing.validate_against(router.categories)

        assert not report["missing_from_routing_table"], (
            f"model can predict categories with no department: "
            f"{report['missing_from_routing_table']}"
        )

    @needs_trained_model
    def test_functional_demo_examples_all_complete(self):
        """FUNCTIONAL DEMONSTRATION examples -- hand-written, not from the
        dataset. Asserts the path completes, NOT that predictions are correct."""
        router = predict.ComplaintRouter()

        for complaint in predict.DEMO_COMPLAINTS:
            result = router.predict(complaint)
            assert result["assigned_department"]

    @needs_trained_model
    @needs_prepared_data
    def test_dataset_evaluation_examples(self):
        """DATASET EVALUATION examples -- real rows from the prepared data.

        Kept deliberately separate from the hand-written demo above, as the
        brief requires. Still only a smoke test; measured accuracy lives in
        reports/metrics/model_comparison.md.
        """
        router = predict.ComplaintRouter()
        frame = pd.read_csv(CLEAN_DATA).sample(20, random_state=config.SEED)

        for _, row in frame.iterrows():
            result = router.predict(row["complaint_text"])

            assert result["assigned_department"]
            if result["predicted_category"] is not None:
                assert result["predicted_category"] in set(router.categories)
