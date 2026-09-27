"""Contract tests: POST /predict returns exactly what predict.ComplaintRouter
returns for the same text, in the shape of contracts/prediction-record.schema.json,
with the model identity of the audited artifact.
"""

from __future__ import annotations

import math
from datetime import datetime

import jsonschema
import pytest

import config as ml_config
import predict
import routing

SAMPLE_TEXTS = [
    *predict.DEMO_COMPLAINTS,           # hand-written functional examples (not evaluation data)
    "",                                 # empty -> no prediction, referred
    "   ",                              # whitespace only
    "a",                                # below MIN_TEXT_LENGTH after normalisation
    "Sewer backup flooding basement",
    "STREET LIGHT OUT",
    "noise",
    "Garbage not collected for a week, bins overflowing on the sidewalk.",
]


def _post(client, text: str):
    response = client.post("/predict", json={"text": text})
    assert response.status_code == 200, response.text
    return response.json()


# ------------------------------------------------------------------ /health
def test_health_reports_the_audited_model(client, metadata, manifest):
    body = client.get("/health").json()
    assert body["status"] == "ok"
    assert body["model_loaded"] is True
    assert body["model_name"] == metadata["selected_model"]
    assert body["model_artifact_sha256"] == manifest["artifact"]["sha256"]
    assert body["threshold_used"] == metadata["low_confidence_threshold"]


# ------------------------------------------------------------------- /model
def test_model_info_matches_metadata_manifest_and_routing_table(client, metadata, manifest, reference_router):
    body = client.get("/model").json()
    assert body["model_name"] == metadata["selected_model"]
    assert body["model_version"] == f"{metadata['selected_model']}@{metadata['created_at_utc']}"
    assert body["created_at_utc"] == metadata["created_at_utc"]
    assert body["model_artifact_sha256"] == manifest["artifact"]["sha256"]
    assert body["model_metadata_sha256"] == manifest["metadata"]["sha256"]
    assert body["confidence_type"] == metadata["confidence_type"]
    assert body["verified_against_manifest"] is True
    # The class list is the pipeline's own, and it is exactly the routing table's key set.
    assert body["categories"] == [str(c) for c in reference_router.categories]
    assert set(body["categories"]) == set(routing.known_categories())
    assert len(body["categories"]) == manifest["metadata"]["categories"]


# ----------------------------------------------------------------- /predict
@pytest.mark.parametrize("text", SAMPLE_TEXTS)
def test_predict_equals_reference_router(client, reference_router, text):
    """Field-by-field equality with the unchanged router (renamed keys only)."""
    expected = reference_router.predict(text)
    body = _post(client, text)

    assert body["model_input_text"] == text == expected["complaint"]
    assert body["normalized_text"] == expected["normalized_text"]
    assert body["predicted_category"] == expected["predicted_category"]
    if expected["confidence"] is None:
        assert body["confidence"] is None
    else:
        assert math.isclose(body["confidence"], expected["confidence"], rel_tol=0, abs_tol=1e-12)
    assert body["confidence_type"] == expected["confidence_type"]
    assert body["needs_manual_review"] == expected["needs_manual_review"]
    assert body["review_reason"] == expected["reason"]
    assert body["predicted_department"] == expected["assigned_department"]


@pytest.mark.parametrize("text", SAMPLE_TEXTS)
def test_predict_response_validates_against_the_contract(client, prediction_schema, text):
    body = _post(client, text)
    validator = jsonschema.Draft202012Validator(
        prediction_schema, format_checker=jsonschema.Draft202012Validator.FORMAT_CHECKER
    )
    errors = sorted(validator.iter_errors(body), key=lambda e: list(e.path))
    assert not errors, "\n".join(f"{list(e.path)}: {e.message}" for e in errors)
    stamped = datetime.fromisoformat(body["predicted_at_utc"])
    assert stamped.tzinfo is not None and stamped.utcoffset().total_seconds() == 0
    assert body["latency_ms"] is not None and body["latency_ms"] >= 0


def test_identity_fields_come_from_metadata_and_manifest(client, metadata, manifest):
    body = _post(client, predict.DEMO_COMPLAINTS[0])
    assert body["model_name"] == metadata["selected_model"]
    assert body["model_version"] == f"{metadata['selected_model']}@{metadata['created_at_utc']}"
    assert body["model_artifact_sha256"] == manifest["artifact"]["sha256"]
    assert body["threshold_used"] == metadata["low_confidence_threshold"]
    assert body["confidence_type"] == metadata["confidence_type"]


def test_threshold_is_the_metadata_value_not_the_config_fallback(client, metadata, manifest):
    """predict.ComplaintRouter falls back to config.LOW_CONFIDENCE_THRESHOLD only
    when the metadata is missing; with the audited metadata present the served
    threshold must be the metadata's, which the manifest also records."""
    threshold = client.get("/health").json()["threshold_used"]
    assert threshold == metadata["low_confidence_threshold"] == manifest["metadata"]["low_confidence_threshold"]
    assert threshold != ml_config.LOW_CONFIDENCE_THRESHOLD


def test_identity_equals_feedback_service_identity(client, reference_router, tmp_path):
    """The identity the backend will store equals the one src/feedback computes."""
    from feedback.service import ComplaintService
    from feedback.store import FeedbackStore

    service = ComplaintService(router=reference_router, store=FeedbackStore(tmp_path / "identity_check.sqlite"))
    body = client.get("/model").json()
    for key, value in service.model_identity.items():
        assert body[key] == value, key


# --------------------------------------------------------------- behaviours
def test_empty_text_is_referred_without_a_prediction(client):
    body = _post(client, "")
    assert body["predicted_category"] is None
    assert body["confidence"] is None
    assert body["confidence_type"] == "not_applicable"
    assert body["needs_manual_review"] is True
    assert body["predicted_department"] == routing.FALLBACK_DEPARTMENT


def test_low_confidence_input_is_referred_like_the_router(client, reference_router):
    text = "asdfgh qwerty zxcvb"      # the CLI demo's out-of-vocabulary example
    expected = reference_router.predict(text)
    body = _post(client, text)
    assert expected["needs_manual_review"] is True          # measured: below the threshold
    assert body["needs_manual_review"] is True
    assert body["predicted_department"] == routing.FALLBACK_DEPARTMENT
    assert body["review_reason"] == expected["reason"]
    assert "threshold" in body["review_reason"]


@pytest.mark.parametrize("text", SAMPLE_TEXTS)
def test_department_follows_the_routing_table(client, text):
    body = _post(client, text)
    if body["needs_manual_review"]:
        assert body["predicted_department"] == routing.FALLBACK_DEPARTMENT
    else:
        assert body["predicted_department"] == routing.route(body["predicted_category"])
        assert body["predicted_department"] != routing.FALLBACK_DEPARTMENT


def test_repeated_calls_are_deterministic(client):
    first = _post(client, predict.DEMO_COMPLAINTS[2])
    second = _post(client, predict.DEMO_COMPLAINTS[2])
    volatile = {"latency_ms", "predicted_at_utc"}
    assert {k: v for k, v in first.items() if k not in volatile} == {
        k: v for k, v in second.items() if k not in volatile
    }


# ----------------------------------------------------------- input handling
def test_request_validation(client, settings):
    assert client.post("/predict", json={}).status_code == 422
    assert client.post("/predict", json={"text": 123}).status_code == 422
    assert client.post("/predict", json={"text": None}).status_code == 422
    assert client.post("/predict", json={"text": "ok", "threshold": 0.1}).status_code == 422   # extra fields forbidden
    assert client.post("/predict", content="not json", headers={"Content-Type": "application/json"}).status_code == 422
    too_long = "x" * (settings.max_text_chars + 1)
    response = client.post("/predict", json={"text": too_long})
    assert response.status_code == 422
    assert "limit" in response.json()["detail"]
    assert client.get("/predict").status_code == 405


def test_longest_accepted_text_is_served(client, settings):
    body = _post(client, "pothole " * (settings.max_text_chars // 8))
    assert body["predicted_category"] in routing.known_categories()


def test_openapi_exposes_exactly_the_three_routes(client):
    paths = client.get("/openapi.json").json()["paths"]
    assert set(paths) == {"/health", "/model", "/predict"}
    assert set(paths["/predict"]) == {"post"}
