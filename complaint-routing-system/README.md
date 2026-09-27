# Complaint Routing System — application around the existing ML model

Web application around the **existing, unchanged** machine-learning model
developed in the parent repository (`../`): a complaint is classified into
one of ten service categories, a configurable table routes the category to a
department, and a human confirms, corrects or refers the suggestion.
Confirmed and corrected complaints become a labelled dataset for a later,
separately approved retraining phase.

**Status.** Structure, host-run setup, the Python ML service and the
PostgreSQL schema (roadmap steps 0, 0b, 1, 2) are done; everything runs
directly on this machine, no containers. The backend core (step 3) is
implemented: complaints are stored exactly as typed, scored by the unchanged
model through the ML service, and kept as immutable prediction records; human
reviews (confirm / correct / refer) are append-only and routed through the
seeded table; categories, departments, health and readiness endpoints exist.
Identity is a development placeholder (`X-Actor-Id` header) until
authentication (step 4); the frontend is still a bootstrap (step 5). See
`ROADMAP.md` for the order of work and `ARCHITECTURE.md` for the boundaries.

```
frontend/   Nuxt 3 + Vue 3 + Vuetify        talks to the backend only
backend/    NestJS + TypeScript              auth, complaints, reviews, routing, DB, ML client, datasets
ml/         Python service (FastAPI)         loads the existing model, predicts, nothing else
database/   PostgreSQL setup, migrations, seeds   predictions immutable, human decisions separate
contracts/  JSON Schema + OpenAPI            one source for frontend types, backend DTOs, ML schemas
scripts/    tooling                          verify the artifact hash; regenerate seeds; export the ML OpenAPI
docs/adr/   decision records                 0001–0003 accepted
```

## Where the ML lives

The trained pipeline, its metadata, the prediction code and the routing table
are **not** in this folder and were **not** copied or moved:

| Asset | Location (repository root) |
|---|---|
| Deployed pipeline | `models/primary/complaint_pipeline.joblib` |
| Metadata (threshold 0.65, categories, calibration) | `models/primary/model_metadata.json` |
| Prediction entry point | `src/predict.py` (`ComplaintRouter.predict`) |
| Routing table | `src/routing.py` |
| Preprocessing, configuration, category mapping | `src/preprocessing.py`, `src/config.py`, `src/category_mapping.py` |
| Reference feedback-capture semantics | `src/feedback/` (SQLite prototype, 18 tests) |

The ML service (`ml/`) wraps `ComplaintRouter` unchanged and reads the
artifact in place; it verifies the SHA-256 of both files against
`ml/model/MODEL_MANIFEST.json` before loading and refuses to start on a
mismatch.

## Running locally

Development architecture (all on this machine):

```
Nuxt frontend      http://localhost:3000
      ↓
NestJS backend     http://localhost:3001/api
      ↓                     ↓
Python ML service  http://localhost:8000        PostgreSQL  localhost:5432
      ↓
existing model     models/primary/complaint_pipeline.joblib
```

The frontend calls only the backend. The backend calls the ML service and
PostgreSQL. The ML service never touches the database.

### Prerequisites

| Requirement | Used by | Notes |
|---|---|---|
| PostgreSQL server on this machine (tested with 18) | backend | Windows service `postgresql-x64-18`; `psql` at `C:\Program Files\PostgreSQL\18\bin` |
| Python 3.13 + `uv` | ML service | separate environment `ml/.venv`; the audited research environment is untouched |
| Node.js 24 + npm 11 | backend, frontend | `npm install` in each folder |

### Configuration

Each service reads its own `.env` (git-ignored). Copy the template and edit:

| Service | Template | Keys |
|---|---|---|
| backend | `backend/.env.example` | `PORT=3001`, `BACKEND_HOST=127.0.0.1`, `FRONTEND_ORIGIN=http://localhost:3000`, `ML_SERVICE_URL=http://localhost:8000`, `DATABASE_HOST=localhost`, `DATABASE_PORT=5432`, `DATABASE_USER` (runtime role `complaints`), `DATABASE_PASSWORD`, `DATABASE_NAME` (or `DATABASE_URL`), `JWT_SECRET`; runner only: `DATABASE_MIGRATION_USER` (`complaints_owner`), `DATABASE_MIGRATION_PASSWORD` (or `DATABASE_MIGRATION_URL`), `DATABASE_TEST_NAME` (`complaints_test`, wiped by `test:db`) |
| frontend | `frontend/.env.example` | `NUXT_PUBLIC_API_BASE=http://localhost:3001/api`, `NUXT_PORT=3000` |
| ML service | `ml/.env.example` | `ML_SERVICE_HOST=127.0.0.1`, `ML_SERVICE_PORT=8000`, `ML_MAX_TEXT_CHARS`; model paths default to the repository layout |

No service has a threshold setting: the 0.65 threshold is read from the
model metadata by the ML service and reported in every prediction.

### Start order

```powershell
# 1. PostgreSQL -- the host service must be running (Get-Service postgresql-x64-18).
#    First time only, as a superuser, after changing both placeholder passwords in the file:
#    creates the owner role, the runtime role and the databases complaints + complaints_test (no extension needed).
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h localhost -U postgres -f complaint-routing-system\database\local_setup.sql
#    then, from complaint-routing-system\backend with .env in place: apply the schema and the seeds
npm run db:migrate; npm run db:seed

# 2. Python ML service  (http://127.0.0.1:8000)
#    first time: uv venv --python 3.13 complaint-routing-system\ml\.venv
#                uv pip install --python complaint-routing-system\ml\.venv\Scripts\python.exe -r requirements.txt -r complaint-routing-system\ml\requirements-dev.txt
powershell -ExecutionPolicy Bypass -File complaint-routing-system\ml\start.ps1

# 3. NestJS backend  (http://localhost:3001/api)
cd complaint-routing-system\backend
copy .env.example .env      # first time; edit DATABASE_PASSWORD
npm install                 # first time
npm run start:dev

# 4. Nuxt frontend  (http://localhost:3000)
cd complaint-routing-system\frontend
copy .env.example .env      # first time
npm install                 # first time
npm run dev
```

Quick checks:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health          # ML service: model name, hash, threshold 0.65
Invoke-RestMethod -Method Post -ContentType application/json -Uri http://127.0.0.1:8000/predict -Body '{"text":"there is a large pothole on the main road"}'

# backend (adjust the port if you changed PORT)
$b = 'http://127.0.0.1:3001/api'
Invoke-RestMethod "$b/health"                           # { status: ok, service: backend }
Invoke-RestMethod "$b/ready"                            # database ok, ML service ok, matches_manifest true, threshold_used 0.65
Invoke-RestMethod "$b/categories"                       # the 10 categories and their departments
$rec = Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/complaints" -Body '{"text":"there is a large pothole on the main road near the bus stop"}'
$rec.prediction                                         # the stored, immutable prediction (or $rec.prediction_error if the ML service was down)
$id = $rec.complaint.complaint_id
Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/complaints/$id/reviews" -Headers @{ 'X-Actor-Id' = '<reviewer user_id>' } -Body '{"decision":"confirmed"}'
```

Reviews need a user. Until authentication (step 4) the caller identifies
itself with the `X-Actor-Id` header, a development placeholder; the backend
therefore stays bound to 127.0.0.1. Create a reviewer once with the owner role:

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h localhost -U complaints_owner -d complaints -c "INSERT INTO users (username, display_name, role) VALUES ('reviewer1','Reviewer One','reviewer') RETURNING user_id;"
```

The public API is documented in `contracts/openapi/backend.openapi.json`.

Port 3001 is the backend default; if another program already uses it on your
machine, set `PORT` in `backend/.env` and `NUXT_PUBLIC_API_BASE` in
`frontend/.env` to match.

### Tests and verification (read-only)

```powershell
# ML service contract tests (real model)
complaint-routing-system\ml\.venv\Scripts\python.exe -m pytest complaint-routing-system\ml\tests -p no:cacheprovider
# backend unit tests (configuration, migration runner, ML client, review rules; no database)
cd complaint-routing-system\backend; npm test
# database: status / migrate / seed with the owner role, then the database + HTTP tests (WIPES complaints_test)
npm run db:status; npm run db:migrate; npm run db:seed
npm run test:db
# the backend's OpenAPI document must match the controllers
npm run openapi:check
# artifact hashes, seeds and the ML service's OpenAPI document
python complaint-routing-system\scripts\verify_model_artifact.py
python complaint-routing-system\scripts\generate_seeds.py --check
complaint-routing-system\ml\.venv\Scripts\python.exe complaint-routing-system\scripts\export_ml_openapi.py --check
```

Nothing in this folder retrains, replaces or tunes the model, changes the ten
categories or the routing rules, or routes anything automatically.
