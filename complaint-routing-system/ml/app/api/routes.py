"""HTTP routes of the ML service.

    GET  /health   liveness + model identity (used by the backend's readiness check)
    GET  /model    identity, hashes and the class list of the loaded pipeline
    POST /predict  one complaint -> one prediction record

The service is internal: only the backend calls it. It never stores anything.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..schemas.prediction import HealthResponse, ModelInfo, PredictRequest, PredictResponse

router = APIRouter()


def _service(request: Request):
    service = getattr(request.app.state, "prediction_service", None)
    if service is None:  # cannot happen after a successful start-up
        raise HTTPException(status_code=503, detail="model not loaded")
    return service


@router.get("/health", response_model=HealthResponse, tags=["service"])
def health(request: Request) -> dict:
    service = _service(request)
    settings = request.app.state.settings
    return {
        "status": "ok",
        "service": settings.service_name,
        "version": settings.service_version,
        "model_loaded": True,
        "model_name": service.model_identity["model_name"],
        "model_version": service.model_identity["model_version"],
        "model_artifact_sha256": service.model_identity["model_artifact_sha256"],
        "threshold_used": service.model_identity["threshold_used"],
    }


@router.get("/model", response_model=ModelInfo, tags=["service"])
def model(request: Request) -> dict:
    return _service(request).model_info()


@router.post("/predict", response_model=PredictResponse, tags=["prediction"])
def predict(body: PredictRequest, request: Request) -> dict:
    settings = request.app.state.settings
    if len(body.text) > settings.max_text_chars:
        raise HTTPException(
            status_code=422,
            detail=f"text has {len(body.text)} characters; the limit is {settings.max_text_chars}",
        )
    return _service(request).predict(body.text)
