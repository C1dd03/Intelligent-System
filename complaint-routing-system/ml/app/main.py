"""ML service bootstrap -- STRUCTURE PHASE.

Minimal so the container can start: a FastAPI app with `/health` only. The
prediction route (roadmap step 1) will live in `api/` and wrap
`predict.ComplaintRouter` from the repository's `src/` unchanged. Nothing here
loads or modifies the model.
"""

from __future__ import annotations

import sys

from fastapi import FastAPI

from .config import settings

# Make the repository's ML code importable when running from a checkout; in
# the container PYTHONPATH already includes /app/src.
if str(settings.src_path) not in sys.path:
    sys.path.insert(0, str(settings.src_path))

app = FastAPI(title="Complaint Category ML Service", version=settings.service_version)


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "service": settings.service_name,
        "version": settings.service_version,
        "model_path": str(settings.model_path),
        "model_present": settings.model_path.exists(),
        "metadata_present": settings.metadata_path.exists(),
        "prediction_endpoint": "not implemented in the structure phase (roadmap step 1)",
    }
