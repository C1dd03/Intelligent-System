"""Boundary and start-up tests: the service refuses unaudited model files,
has no database client, imports no training code, its start script binds to
localhost, and its dependency pins are truthful.
"""

from __future__ import annotations

import importlib.metadata
import re
import shutil
from dataclasses import replace
from pathlib import Path

import pytest

from ml.app.config import Settings
from ml.app.core.artifact import ArtifactMismatchError, sha256_of, verify_artifact
from ml.app.services.predictor import PredictionService

ML_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ROOT.parents[1]
APP_SOURCES = sorted((ML_ROOT / "app").rglob("*.py"))


def _corrupted_copy(source: Path, target_dir: Path) -> Path:
    target = target_dir / source.name
    shutil.copyfile(source, target)
    with open(target, "ab") as handle:
        handle.write(b" ")
    return target


# ------------------------------------------------------- artifact verification
def test_audited_files_match_the_manifest(settings):
    verified = verify_artifact(settings.model_path, settings.metadata_path, settings.manifest_path)
    assert verified.model_sha256 == sha256_of(settings.model_path)
    assert verified.metadata_sha256 == sha256_of(settings.metadata_path)


def test_refuses_a_modified_model_artifact(settings, tmp_path):
    bad = replace(settings, model_path=_corrupted_copy(settings.model_path, tmp_path))
    with pytest.raises(ArtifactMismatchError, match="artifact hash mismatch"):
        PredictionService.create(bad)


def test_refuses_modified_metadata(settings, tmp_path):
    bad = replace(settings, metadata_path=_corrupted_copy(settings.metadata_path, tmp_path))
    with pytest.raises(ArtifactMismatchError, match="metadata hash mismatch"):
        PredictionService.create(bad)


def test_refuses_a_missing_artifact_or_manifest(settings, tmp_path):
    with pytest.raises(ArtifactMismatchError, match="artifact missing"):
        PredictionService.create(replace(settings, model_path=tmp_path / "absent.joblib"))
    with pytest.raises(ArtifactMismatchError, match="manifest not found"):
        PredictionService.create(replace(settings, manifest_path=tmp_path / "absent.json"))


def test_application_does_not_start_on_a_mismatch(settings, tmp_path):
    from fastapi.testclient import TestClient

    from ml.app.main import create_app

    bad = replace(settings, metadata_path=_corrupted_copy(settings.metadata_path, tmp_path))
    with pytest.raises(ArtifactMismatchError):
        with TestClient(create_app(bad)):
            pass


# ------------------------------------------------------------ code boundaries
def _import_lines() -> list[tuple[Path, str]]:
    lines = []
    for source in APP_SOURCES:
        for line in source.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if stripped.startswith(("import ", "from ")):
                lines.append((source, stripped))
    return lines


def test_no_database_client_is_imported():
    forbidden = re.compile(r"\b(psycopg2?|asyncpg|sqlalchemy|pg8000|sqlite3|databases|feedback)\b")
    offenders = [f"{p.name}: {l}" for p, l in _import_lines() if forbidden.search(l)]
    assert not offenders, offenders


def test_no_training_or_data_code_is_imported():
    forbidden = re.compile(
        r"\b(train_models|finalize_model|data_preparation|evaluate_models|download_nyc311|"
        r"inspect_nyc311|bootstrap_ci|repeated_cv|location_ablation|referral_evaluation|cfpb)\b"
    )
    offenders = [f"{p.name}: {l}" for p, l in _import_lines() if forbidden.search(l)]
    assert not offenders, offenders


def test_threshold_is_never_read_from_the_environment_or_request():
    pattern = re.compile(r"environ.*threshold|threshold.*environ", re.IGNORECASE)
    offenders = [
        f"{p.name}:{n}" for p in APP_SOURCES for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1)
        if pattern.search(line)
    ]
    assert not offenders, offenders
    request_model = (ML_ROOT / "app" / "schemas" / "prediction.py").read_text(encoding="utf-8")
    request_block = request_model.split("class PredictRequest", 1)[1].split("class ", 1)[0]
    assert "threshold" not in request_block.lower()


# --------------------------------------------------------- packaging truth
def test_start_script_runs_the_service_module_bound_to_localhost():
    script = (ML_ROOT / "start.ps1").read_text(encoding="utf-8")
    assert "ml.app.main:app" in script
    assert '"127.0.0.1"' in script                      # default bind address: internal service
    assert "MODEL_MANIFEST" in script                    # start-up verification is documented
    assert "threshold" not in script.lower()             # nothing about the threshold is configurable here


def test_default_bind_address_is_localhost():
    assert Settings().host == "127.0.0.1"


def test_requirement_pins_match_the_installed_versions():
    pins = {}
    for raw in (ML_ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        match = re.fullmatch(r"([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?==([0-9][^\s]*)", line)
        assert match, f"unpinned or malformed requirement: {line}"
        pins[match.group(1)] = match.group(2)
    assert set(pins) == {"fastapi", "uvicorn", "pydantic"}
    for name, version in pins.items():
        assert importlib.metadata.version(name) == version, name


def test_settings_defaults_point_at_the_audited_locations():
    settings = Settings()
    assert settings.model_path.name == "complaint_pipeline.joblib"
    assert settings.metadata_path.name == "model_metadata.json"
    assert settings.manifest_path.name == "MODEL_MANIFEST.json"
    assert settings.src_path.name == "src"
    assert not hasattr(settings, "threshold")
