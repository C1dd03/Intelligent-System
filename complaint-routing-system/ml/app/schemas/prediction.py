"""Request and response models of the ML service.

PredictResponse is the JSON shape of `contracts/prediction-record.schema.json`
(the contract the backend stores as an immutable prediction record). Every
field is either what `predict.ComplaintRouter.predict` returns, renamed to the
contract's names, or the model identity. Nothing is computed by the service
itself except `latency_ms` and `predicted_at_utc`.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ConfidenceType = Literal[
    "calibrated_probability", "probability", "decision_margin", "not_applicable", "unavailable", "unknown"
]


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(
        ...,
        description="The complaint exactly as typed. It is passed to the model unchanged; "
        "normalisation happens inside predict.ComplaintRouter as in training.",
        json_schema_extra={"example": "there is a large pothole on the main road near the bus stop"},
    )


class ModelIdentity(BaseModel):
    model_config = ConfigDict(extra="forbid", protected_namespaces=())

    model_name: str = Field(description="selected_model from model_metadata.json")
    model_version: str = Field(description="<model_name>@<created_at_utc of the metadata>")
    model_artifact_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    threshold_used: float | None = Field(ge=0, le=1, description="low_confidence_threshold read from the metadata")
    confidence_type: ConfidenceType


class PredictResponse(BaseModel):
    """One prediction record. Field names follow contracts/prediction-record.schema.json."""

    model_config = ConfigDict(extra="forbid", protected_namespaces=())

    model_name: str
    model_version: str
    model_artifact_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    threshold_used: float | None = Field(ge=0, le=1)
    model_input_text: str = Field(description="exactly the string passed to the model")
    normalized_text: str
    predicted_category: str | None = Field(
        description="one of the categories in src/routing.py, or null when the text is empty after normalisation"
    )
    confidence: float | None = Field(ge=0, le=1)
    confidence_type: ConfidenceType
    needs_manual_review: bool
    review_reason: str | None
    predicted_department: str = Field(description="routing.route(predicted_category), or the fallback department when referred")
    latency_ms: float | None = None
    predicted_at_utc: str | None = None


class ModelInfo(ModelIdentity):
    """GET /model: identity plus the class list the loaded pipeline carries."""

    model_metadata_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    created_at_utc: str | None
    categories: list[str]
    verified_against_manifest: bool


class HealthResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", protected_namespaces=())

    status: Literal["ok"]
    service: str
    version: str
    model_loaded: bool
    model_name: str
    model_version: str
    model_artifact_sha256: str
    threshold_used: float | None
