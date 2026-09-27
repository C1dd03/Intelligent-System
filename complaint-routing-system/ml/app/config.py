"""ML service configuration (structure phase).

Paths come from the environment (set by docker-compose) and fall back to the
repository layout so the service can run from a checkout:

    <repo>/complaint-routing-system/ml/app/config.py
    <repo>/models/primary/complaint_pipeline.joblib
    <repo>/src/predict.py

The threshold is deliberately NOT configurable here: it is read from the
model metadata by predict.ComplaintRouter, exactly as in the ML repository.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[3]


@dataclass(frozen=True)
class Settings:
    model_path: Path = Path(os.environ.get("MODEL_PATH", _REPO_ROOT / "models" / "primary" / "complaint_pipeline.joblib"))
    metadata_path: Path = Path(os.environ.get("METADATA_PATH", _REPO_ROOT / "models" / "primary" / "model_metadata.json"))
    src_path: Path = Path(os.environ.get("ML_SRC_PATH", _REPO_ROOT / "src"))
    host: str = os.environ.get("ML_SERVICE_HOST", "0.0.0.0")
    port: int = int(os.environ.get("ML_SERVICE_PORT", "8000"))
    service_name: str = "ml-service"
    service_version: str = "0.0.1-structure"


settings = Settings()
