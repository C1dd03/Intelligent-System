"""ML service bootstrap.

Start-up order (lifespan):
  1. hash the model artifact and its metadata and compare with
     ml/model/MODEL_MANIFEST.json -- a mismatch aborts start-up (ADR 0001);
  2. load predict.ComplaintRouter from the repository's src/ once;
  3. serve /health, /model and /predict.

The service is prediction-only. It has no database client, stores nothing,
and does not retrain, tune or replace the model. It runs directly on the
host (ml/start.ps1, or from the repository root):

    python -m uvicorn ml.app.main:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI

from .api.routes import router as api_router
from .config import Settings, settings as default_settings
from .services.predictor import PredictionService


def create_app(settings: Settings | None = None) -> FastAPI:
    active = settings or default_settings

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # Raises ArtifactMismatchError (and therefore refuses to start) when
        # the files on disk are not the audited ones.
        app.state.prediction_service = PredictionService.create(active)
        yield
        app.state.prediction_service = None

    app = FastAPI(
        title="Complaint Category ML Service",
        version=active.service_version,
        description=(
            "Internal prediction API around the existing complaint-classification pipeline. "
            "Threshold, categories and routing come from the model metadata and src/routing.py; "
            "none of them is an input."
        ),
        lifespan=lifespan,
    )
    app.state.settings = active
    app.include_router(api_router)
    return app


app = create_app()
