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
`ml/model/metadata.json`. Since 2 December 2026 the real files are
`models/candidates/V2/complaint_pipeline.joblib` and
`models/candidates/V2/model_metadata.json` at the repository root, produced by
`src/candidate_model.py refit --variant V2` and evaluated in
`EXPERIMENT_CONFIG.md` sections 14–16 (ADR 0004). The previous model,
`models/primary/` (from `src/finalize_model.py`), is unchanged on disk for
rollback; see `model/README.md`. **No file was copied or moved** (ADR 0001,
accepted). The service reads the files in place:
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

`POST /predict` response, an example recorded with the previous model (V2 reports
`model_version` `linear_svm@2026-12-02T15:02:29+00:00` and its own artifact hash;
the field names are those of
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
| `MODEL_PATH` | `<repo>/models/candidates/V2/complaint_pipeline.joblib` | deployed pipeline |
| `METADATA_PATH` | `<repo>/models/candidates/V2/model_metadata.json` | its metadata (threshold, confidence type, selected model) |
| `MODEL_MANIFEST_PATH` | `ml/model/MODEL_MANIFEST.json` | expected hashes |
| `ML_SRC_PATH` | `<repo>/src` | location of the unchanged ML code |

## Running on this machine

### Python interpreter (Windows Smart App Control)

Use the python.org build of **CPython 3.13.14**, not a `uv`-managed one.
Smart App Control is enforcing on this machine and blocks the unsigned
`python.exe` that `uv` downloads (`os error 4551`, "An Application Control
policy has blocked this file"; Code Integrity event 3077). The python.org
interpreter, its DLL and its venv launcher are signed by the Python Software
Foundation. Smart App Control stays enabled; nothing here needs it weakened.

One-off install, for the current user only, with no PATH change, no `py`
launcher and no file associations (the installer is
`https://www.python.org/ftp/python/3.13.14/python-3.13.14-amd64.exe`; check
that `Get-AuthenticodeSignature` reports `Valid` and
`CN=Python Software Foundation` before running it):

```powershell
.\python-3.13.14-amd64.exe /quiet InstallAllUsers=0 PrependPath=0 AppendPath=0 Include_launcher=0 AssociateFiles=0 Shortcuts=0 Include_test=0 Include_doc=0 Include_tcltk=0 TargetDir="$env:LOCALAPPDATA\Programs\Python\Python313"
```

Always run tools as `python -m <tool>` (`-m pip`, `-m pytest`, `-m uvicorn`)
through the venv's `python.exe`. The `.exe` shortcuts pip writes into
`Scripts\` (`pip.exe`, `pytest.exe`, `ttx.exe`, ...) are unsigned, unique per
install and may be blocked. The compiled packages (`.pyd`) are unsigned as
well and load on cloud reputation; a block on one of them has been seen to
lift on its own within minutes (see `EXPERIMENT_CONFIG.md`, section 1).

### Dependencies

`requirements.txt` (here and in the repository root) and `requirements-dev.txt`
are the readable lists of direct dependencies. `requirements.lock.txt` is the
complete, hash-checked resolution of the verified ML service environment: 55
packages, each pinned with the SHA-256 of the wheel installed, for **Windows
x86-64 with CPython 3.13.14 only**. Installing from the readable lists instead
re-resolves the transitive packages on the day; that is why `fonttools`,
`pyparsing` and `pytz` differ from the audited research environment's lock
(the two were resolved a week apart; both are verified and they are not
aligned). Verified on 2026-10-10: a fresh environment from this lock is
byte-identical to `ml/.venv` (9,928 files), `pip check` is clean, the tests
pass, the model hashes match and the ten recorded demo predictions are
identical.

### Commands

```powershell
# one-off: separate environment so the audited ML environment is untouched,
# installed from the hash-checked lock of the verified environment (Windows x86-64, CPython 3.13.14 only)
$PY313 = "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe"
& $PY313 -m venv complaint-routing-system\ml\.venv
complaint-routing-system\ml\.venv\Scripts\python.exe -m pip install --require-hashes --no-deps --only-binary=:all: -r complaint-routing-system\ml\requirements.lock.txt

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
