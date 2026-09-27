"""Shared fixtures for the ML service tests.

Run from the repository root with the service's environment:

    complaint-routing-system/ml/.venv/Scripts/python.exe -m pytest complaint-routing-system/ml/tests -p no:cacheprovider

The tests import the ML service (`ml.app...`) from complaint-routing-system/
and the repository's unchanged ML code (`predict`, `routing`, `config`) from
src/. The deployed model is loaded once per session.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ML_ROOT = Path(__file__).resolve().parents[1]      # complaint-routing-system/ml
SYSTEM_ROOT = ML_ROOT.parent                        # complaint-routing-system
REPO_ROOT = SYSTEM_ROOT.parent                      # repository root
SRC_ROOT = REPO_ROOT / "src"
CONTRACTS = SYSTEM_ROOT / "contracts"

for path in (SYSTEM_ROOT, SRC_ROOT):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))


@pytest.fixture(scope="session")
def settings():
    from ml.app.config import Settings

    return Settings()


@pytest.fixture(scope="session")
def client(settings):
    from fastapi.testclient import TestClient

    from ml.app.main import create_app

    with TestClient(create_app(settings)) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def reference_router(settings):
    """predict.ComplaintRouter used directly, as src/predict.py's CLI uses it."""
    import predict

    return predict.ComplaintRouter(model_path=settings.model_path, metadata_path=settings.metadata_path)


@pytest.fixture(scope="session")
def metadata(settings) -> dict:
    return json.loads(settings.metadata_path.read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def manifest(settings) -> dict:
    return json.loads(settings.manifest_path.read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def prediction_schema() -> dict:
    return json.loads((CONTRACTS / "prediction-record.schema.json").read_text(encoding="utf-8"))
