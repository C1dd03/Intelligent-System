# ML service

Independent Python service whose only job is to load the **existing** trained
pipeline and answer prediction requests over an internal HTTP API for the
backend. It runs directly on this machine (no container), does not access
PostgreSQL, stores nothing, contains no frontend or NestJS code, and does not
retrain, tune or replace anything.

```
ml/
  app/
    main.py            create_app(): FastAPI app; lifespan verifies the artifact hashes, then loads the router once
    config.py          paths and bind address from the environment, falling back to the repository layout; no threshold setting
    api/routes.py      GET /health, GET /model, POST /predict
    schemas/           pydantic request / response models (response = contracts/prediction-record.schema.json)
    services/          PredictionService: thin adapter around predict.ComplaintRouter, model identity, timing
    core/artifact.py   SHA-256 verification against model/MODEL_MANIFEST.json; ArtifactMismatchError aborts start-up
  model/               NOT the artifact: MODEL_MANIFEST.json + README recording where the audited files are
  tests/               contract and boundary tests (run against the real deployed model)
  start.ps1            starts the service on the host (loads ml/.env, sets PYTHONPATH, runs uvicorn)
  .env.example         optional settings (bind address, port, size guard, file locations)
  requirements.txt     web layer pins (fastapi, uvicorn, pydantic); ML pins come from the repository root
  requirements-dev.txt test-only additions (pytest, httpx, jsonschema)
```

## The model artifact

The required layout lists `ml/model/complaint_pipeline.joblib` and
`ml/model/metadata.json`. The real files are
`models/primary/complaint_pipeline.joblib` and
`models/primary/model_metadata.json` at the repository root, produced by
`src/finalize_model.py` and audited in `EXPERIMENT_CONFIG.md`. **They were not
copied or moved** (ADR 0001, accepted). The service reads them in place:
`app/config.py` resolves them from `MODEL_PATH` / `METADATA_PATH` when set
and from the repository layout otherwise.

At start-up the service hashes both files and compares them with
`model/MODEL_MANIFEST.json`. Any difference, or a missing file, raises
`ArtifactMismatchError` and the process does not serve requests. The service
therefore cannot load a model other than the audited one without the manifest
being changed on purpose.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | liveness, plus model name, version, artifact hash and threshold |
| GET | `/model` | identity, both hashes, `created_at_utc`, the class list of the loaded pipeline, `verified_against_manifest` |
| POST | `/predict` | `{ "text": "<complaint as typed>" }` → one prediction record |

`POST /predict` response (field names are those of
`contracts/prediction-record.schema.json`; the machine-readable API document
is `contracts/openapi/ml-service.openapi.json`):

```json
{
  "model_name": "linear_svm",
  "model_version": "linear_svm@2026-09-20T22:50:32+00:00",
  "model_artifact_sha256": "eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25",
  "threshold_used": 0.65,
  "model_input_text": "rats were seen near the trash bins behind the restaurant",
  "normalized_text": "rats were seen near the trash bins behind the restaurant",
  "predicted_category": "Public Health & Pests",
  "confidence": 0.5713,
  "confidence_type": "calibrated_probability",
  "needs_manual_review": true,
  "review_reason": "confidence 0.571 is below the 0.65 threshold",
  "predicted_department": "Needs Manual Review",
  "latency_ms": 10.6,
  "predicted_at_utc": "2026-09-27T12:00:00.000+00:00"
}
```

Every field is what `predict.ComplaintRouter.predict` already returns, with
the router's key names mapped to the contract's (`complaint` →
`model_input_text`, `reason` → `review_reason`, `assigned_department` →
`predicted_department`), plus the model identity computed exactly as
`src/feedback/service.py` computes it. The service adds only `latency_ms` and
`predicted_at_utc`. The threshold is read from the metadata and reported; it
is never an input, never read from the environment, and not a setting.

Input rules: `text` is required and must be a string; unknown fields are
rejected; texts longer than `ML_MAX_TEXT_CHARS` (default 5000) are rejected
with 422. Empty or too-short text is accepted and comes back referred with a
null category, as the router does.

## Environment variables (all optional; template in `.env.example`)

| Variable | Default | Meaning |
|---|---|---|
| `ML_SERVICE_HOST` / `ML_SERVICE_PORT` | `127.0.0.1` / `8000` | bind address; localhost only, the backend is the sole client |
| `ML_MAX_TEXT_CHARS` | `5000` | request size guard |
| `MODEL_PATH` | `<repo>/models/primary/complaint_pipeline.joblib` | deployed pipeline |
| `METADATA_PATH` | `<repo>/models/primary/model_metadata.json` | its metadata (threshold, confidence type, selected model) |
| `MODEL_MANIFEST_PATH` | `ml/model/MODEL_MANIFEST.json` | expected hashes |
| `ML_SRC_PATH` | `<repo>/src` | location of the unchanged ML code |

## Running on this machine

```powershell
# one-off: separate environment so the audited ML environment is untouched
uv venv --python 3.13 complaint-routing-system\ml\.venv
uv pip install --python complaint-routing-system\ml\.venv\Scripts\python.exe -r requirements.txt -r complaint-routing-system\ml\requirements-dev.txt

# start (from anywhere); serves http://127.0.0.1:8000
powershell -ExecutionPolicy Bypass -File complaint-routing-system\ml\start.ps1

# or by hand, from the repository root
$env:PYTHONPATH = "complaint-routing-system;src"
complaint-routing-system\ml\.venv\Scripts\python.exe -m uvicorn ml.app.main:app --host 127.0.0.1 --port 8000

# tests
complaint-routing-system\ml\.venv\Scripts\python.exe -m pytest complaint-routing-system\ml\tests -p no:cacheprovider
```

Quick check once it is up:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod -Method Post -ContentType application/json -Uri http://127.0.0.1:8000/predict -Body '{"text":"there is a large pothole on the main road"}'
```

## What the tests prove

See `tests/README.md`. In short: the response equals the router's output
field by field for the demo sentences and edge cases, validates against the
JSON-Schema contract, carries the audited hashes, reports the metadata
threshold (not the config fallback), refuses modified or missing model files,
imports no database client and no training code, binds to localhost by
default, and the requirement pins match what is installed.
