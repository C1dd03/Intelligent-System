"""ML service configuration.

Paths come from the environment (ml/.env, loaded by start.ps1; template in
ml/.env.example) and fall back to the repository layout so the service runs
from a checkout with no configuration at all:

    <repo>/complaint-routing-system/ml/app/config.py
    <repo>/complaint-routing-system/ml/model/MODEL_MANIFEST.json
    <repo>/models/candidates/V2/complaint_pipeline.joblib
    <repo>/src/predict.py

Since 2 December 2026 the deployed model is candidate V2 (ADR 0004). The
previous model stays unchanged at models/primary/ for rollback; the defaults
below and the manifest must name the same files, or the service refuses to
start.

The service binds to 127.0.0.1 by default: it is internal, and the NestJS
backend on the same machine is its only client.

The low-confidence threshold is deliberately NOT configurable here: it is
read from the model metadata by predict.ComplaintRouter, exactly as in the ML
repository, and only reported by the service.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

_ML_ROOT = Path(__file__).resolve().parents[1]       # complaint-routing-system/ml
_REPO_ROOT = Path(__file__).resolve().parents[3]     # repository root


@dataclass(frozen=True)
class Settings:
    model_path: Path = Path(os.environ.get("MODEL_PATH", _REPO_ROOT / "models" / "candidates" / "V2" / "complaint_pipeline.joblib"))
    metadata_path: Path = Path(os.environ.get("METADATA_PATH", _REPO_ROOT / "models" / "candidates" / "V2" / "model_metadata.json"))
    manifest_path: Path = Path(os.environ.get("MODEL_MANIFEST_PATH", _ML_ROOT / "model" / "MODEL_MANIFEST.json"))
    src_path: Path = Path(os.environ.get("ML_SRC_PATH", _REPO_ROOT / "src"))
    host: str = os.environ.get("ML_SERVICE_HOST", "127.0.0.1")
    port: int = int(os.environ.get("ML_SERVICE_PORT", "8000"))
    # Upper bound on the request text. Protects the service from oversized
    # payloads; it does not alter what the model does with accepted text.
    max_text_chars: int = int(os.environ.get("ML_MAX_TEXT_CHARS", "5000"))
    service_name: str = "ml-service"
    service_version: str = "0.1.0"


settings = Settings()
