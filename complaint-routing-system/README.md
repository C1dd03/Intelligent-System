# Complaint Routing System — application around the existing ML model

Web application around the **existing, unchanged** machine-learning model
developed in the parent repository (`../`): a complaint is classified into
one of ten service categories, a configurable table routes the category to a
department, and a human confirms, corrects or refers the suggestion.
Confirmed and corrected complaints become a labelled dataset for a later,
separately approved retraining phase.

**Status.** Structure, host-run setup, the Python ML service, the PostgreSQL
schema and the backend core (roadmap steps 0, 0b, 1, 2, 3) are done;
everything runs directly on this machine, no containers. Complaints are
stored exactly as typed, scored by the unchanged model through the ML service,
and kept as immutable prediction records; human reviews (confirm / correct /
refer) are append-only and routed through the seeded table. Authentication
(step 4) is implemented: accounts with roles `submitter`, `reviewer`, `admin`,
scrypt password hashes, 8-hour JWT bearer tokens, admin-only user management,
and the reviewer's verified identity on every decision. The frontend (step 5)
is implemented as a single-page Nuxt 3 + Vuetify app: submit form with a
receipt, review queue and review screen (Confirm / Correct / Refer), history,
dashboard, admin (users, routing reference) and password change; it talks to
the backend only. Blind-assignment creation, label quality and dataset export
are step 6. See `ROADMAP.md` for the order of work and `ARCHITECTURE.md` for
the boundaries.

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
```

### Accounts and login (roadmap step 4)

There is no self-registration. Create the first admin once (it prints a
generated password a single time; change it after the first login):

```powershell
cd complaint-routing-system\backend
npm run users:create-admin -- --username admin --display-name "System Admin"
```

Log in and use the bearer token (valid 8 hours):

```powershell
$login = Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/auth/login" -Body '{"username":"admin","password":"<the printed password>"}'
$h = @{ Authorization = "Bearer $($login.access_token)" }
Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/auth/password" -Headers $h -Body '{"current_password":"<the printed password>","new_password":"<a new password of 12+ characters>"}'
Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/users" -Headers $h -Body '{"username":"reviewer1","display_name":"Reviewer One","role":"reviewer","password":"<initial password>"}'
# as the reviewer
$rv = Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/auth/login" -Body '{"username":"reviewer1","password":"<initial password>"}'
$r = @{ Authorization = "Bearer $($rv.access_token)" }
Invoke-RestMethod "$b/complaints?status=pending" -Headers $r
$id = $rec.complaint.complaint_id
Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/complaints/$id/reviews" -Headers $r -Body '{"decision":"confirmed"}'   # reviewer_id = the token's user
```

Access matrix:

| Route | Access |
|---|---|
| `GET /api/health`, `GET /api/ready`, `GET /api/categories`, `GET /api/departments`, `POST /api/auth/login` | public |
| `POST /api/complaints` | public; anonymous submission allowed. A token, if sent, must be valid and its user is recorded as the actor |
| `GET /api/auth/me`, `POST /api/auth/password` | any logged-in user |
| `GET /api/complaints`, `GET /api/complaints/:id`, `POST /api/complaints/:id/prediction`, `POST /api/complaints/:id/reviews` | `reviewer` or `admin` |
| `?reveal=1` on `GET /api/complaints/:id` | `admin` only (blind labelling cannot be bypassed) |
| `/api/users` endpoints | `admin` only |

Rules: passwords are 12 to 128 characters and never equal the username; five
failed logins for a username within 15 minutes block it for the rest of the
window (429); users are never deleted, only deactivated; an admin cannot
change their own role or deactivate themselves. Known limitation: logout is
client-side and a password change does not revoke tokens already issued (they
expire within 8 hours); deactivation and role changes apply at once; changing
`JWT_SECRET` signs everyone out. The backend stays bound to 127.0.0.1.

The public API is documented in `contracts/openapi/backend.openapi.json`.

Port 3001 is the backend default; if another program already uses it on your
machine, set `PORT` in `backend/.env` and `NUXT_PUBLIC_API_BASE` in
`frontend/.env` to match.

### Frontend (roadmap step 5)

`cd complaint-routing-system\frontend; npm run dev` serves the app at
http://localhost:3000 (`NUXT_PORT`); it calls the backend at
`NUXT_PUBLIC_API_BASE` (default http://localhost:3001/api; set it to 3002 when
the backend runs there). Sessions live in the tab's sessionStorage (closing the
tab ends them; tokens expire after 8 hours). The frontend never calls the ML
service or the database.

| Page | Who | What |
|---|---|---|
| `/complaints/new` | everyone | submit a complaint; the receipt shows the reference and time only, never the model's suggestion: nothing is routed until a staff member decides |
| `/login` | everyone | sign in |
| `/review` | reviewer, admin | the pending queue |
| `/review/:id` | reviewer, admin | the complaint as typed, "Model suggestion (not yet routed)" with the labelled confidence and manual-review status, Confirm / Correct / Refer with "Will go to" from the routing table, earlier reviews; retry a missing classification; admins may reveal a blind-hidden suggestion |
| `/history` | reviewer, admin | the 500 most recent reviewed complaints, prediction and decision side by side |
| `/dashboard` | reviewer, admin | queue and decision figures, override rate (the share of reviewed complaints where the reviewer changed the category or department), per-category bars; no model-performance figure |
| `/admin` | admin | users (create, edit, deactivate, reset password) and the read-only departments and routing table |
| `/account/password` | any signed-in user | change the own password |

Frontend tests: `npm test` (Vitest, API mocked), `npm run typecheck`,
`npm run types:check` (generated API types match `contracts/openapi/backend.openapi.json`),
`npm run build`. See `frontend/tests/README.md`.

### Frontend acceptance (owner checklist, in a browser, on the dev database)

1. **Setup.** Create your own admin: `npm run users:create-admin -- --username <you> --display-name "<Your Name>"`. Start the ML service, the backend and the frontend. Sign in and change the password through "Change password".
2. **Admin → Users.** Create a reviewer and a submitter. Deactivate the leftover test accounts `admin`, `smoke_admin`, `smoke_reviewer2`, `smoke_submitter2` and `smoke_reviewer_010136`. Confirm that you cannot change your own role.
3. **Signed out, submit a complaint.** The receipt shows a reference and no suggestion.
4. **As the reviewer.** The queue shows it. The review screen shows the text exactly, the suggestion, the confidence label, the department, "not yet routed" and the manual-review status. Correct it to another category: "Will go to" shows the table department, and after saving there is an Override chip.
5. **History** shows the prediction and the decision side by side. On the **Dashboard**, note the figures before step 4 and check afterwards that "corrected" went up by one and "pending" went down by one. The dev database already holds earlier test reviews, so compare before and after rather than expecting fixed numbers.
6. **As the submitter,** Review, History, Dashboard and Admin are not reachable.
7. **Sign out.** Protected pages redirect to sign-in.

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
# frontend: generated API types, type-check, unit and component tests, build
cd ..\frontend; npm run types:check; npm run typecheck; npm test; npm run build
# artifact hashes, seeds and the ML service's OpenAPI document
python complaint-routing-system\scripts\verify_model_artifact.py
python complaint-routing-system\scripts\generate_seeds.py --check
complaint-routing-system\ml\.venv\Scripts\python.exe complaint-routing-system\scripts\export_ml_openapi.py --check
```

Nothing in this folder retrains, replaces or tunes the model, changes the ten
categories or the routing rules, or routes anything automatically.
