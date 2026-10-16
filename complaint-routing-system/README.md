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
the backend only. Feedback data quality (step 6) is implemented: blind
labelling (admin assignment by hand or by random sample; reviewers label
without seeing the suggestion), label quality and one-way exclusions, and a
versioned, duplicate-grouped export of the labelled complaints with a
hash-checked download. The complaint workflow is complete end to end: a
public user describes the problem, gives its location by GPS or by a pin on a
map (or none), confirms it and submits; the model suggests a category and the
routing table a department; the complaint waits in that department's review
queue; a department reviewer confirms, corrects or refers it, and every
decision and action is audited. Roles: public user (`submitter`), department
reviewer, administrator and super administrator (migration 006). See
`ROADMAP.md` for the order of work and `ARCHITECTURE.md` for the boundaries.

```
frontend/   Nuxt 3 + Vue 3 + Vuetify        talks to the backend only
backend/    NestJS + TypeScript              auth, complaints, reviews, routing, DB, ML client, datasets
ml/         Python service (FastAPI)         loads the existing model, predicts, nothing else
database/   PostgreSQL setup, migrations, seeds   predictions immutable, human decisions separate
contracts/  JSON Schema + OpenAPI            one source for frontend types, backend DTOs, ML schemas
scripts/    tooling                          verify the artifact hash; regenerate seeds; export the ML OpenAPI; duplicate-group fixture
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
| Python 3.13.14 from python.org | ML service | separate environment `ml/.venv`; the audited research environment is untouched. Not a `uv`-managed interpreter: see "Windows Smart App Control" below |
| Node.js 24 + npm 11 | backend, frontend | `npm install` in each folder |

### Windows Smart App Control

Smart App Control is enforcing on this machine. It blocks unsigned native
code that has no cloud reputation, file by file, with `os error 4551` /
"An Application Control policy has blocked this file" (Code Integrity event
3077 names the file). It stays enabled; the project works around it:

- **ML service.** Use the PSF-signed python.org CPython 3.13.14 build (install
  steps in `ml/README.md`, "Python interpreter"), and run tools as
  `python -m pip` / `python -m pytest` / `python -m uvicorn`, never the
  unsigned `Scripts\*.exe` shortcuts.
- **Frontend.** The native parser that Nuxt uses
  (`@oxc-parser/binding-win32-x64-msvc`) is blocked, which stops `nuxt dev`,
  `nuxt build` and the tests. `frontend/package.json` therefore lists the
  official WebAssembly build, `@oxc-parser/binding-wasm32-wasi`, as an exact
  devDependency. `oxc-parser` tries the native file first and loads the
  WebAssembly one only when that fails, so other machines keep using the
  native parser. Implications:
  - its version must equal the installed `oxc-parser` version (check with
    `npm ls oxc-parser`); `oxc-parser` throws on a mismatch. Bump both together
    whenever Nuxt is upgraded;
  - it brings `@napi-rs/wasm-runtime`, `@emnapi/*` (a private
    `2.0.0-alpha.3` copy, the version `oxc-parser` requires), `@tybys/wasm-util`
    and `tslib`, all MIT/0BSD with no install scripts;
  - it is build-time only: nothing from it reaches `.output`; parsing is
    slower than native but not noticeably for this project.

### Configuration

Each service reads its own `.env` (git-ignored). Copy the template and edit:

| Service | Template | Keys |
|---|---|---|
| backend | `backend/.env.example` | `PORT=3001`, `BACKEND_HOST=127.0.0.1`, `FRONTEND_ORIGIN=http://localhost:3000`, `ML_SERVICE_URL=http://localhost:8000`, `DATABASE_HOST=localhost`, `DATABASE_PORT=5432`, `DATABASE_USER` (runtime role `complaints`), `DATABASE_PASSWORD`, `DATABASE_NAME` (or `DATABASE_URL`), `JWT_SECRET`, `EXPORTS_DIR` (optional; where dataset exports are written, default `%LOCALAPPDATA%\ComplaintRouting\exports` — local, per user, not synced by OneDrive; exports hold raw complaint text), `GEOCODER_URL` (optional; address lookup for the complaint map, default OpenStreetMap Nominatim, `off` disables it), `GEOCODER_USER_AGENT` (identify the installation with a contact address; required by the Nominatim policy); runner only: `DATABASE_MIGRATION_USER` (`complaints_owner`), `DATABASE_MIGRATION_PASSWORD` (or `DATABASE_MIGRATION_URL`), `DATABASE_TEST_NAME` (`complaints_test`, wiped by `test:db`) |
| frontend | `frontend/.env.example` | `NUXT_PUBLIC_API_BASE=http://localhost:3001/api`, `NUXT_PORT=3000`; the complaint map: `NUXT_PUBLIC_MAP_TILE_URL` (default the OpenStreetMap tile servers, light use only), `NUXT_PUBLIC_MAP_ATTRIBUTION`, `NUXT_PUBLIC_MAP_CENTER` (`lat,lng` where the map opens; set it to the service area, default New York City), `NUXT_PUBLIC_MAP_ZOOM` |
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
#    first time (python.org CPython 3.13.14, see ml/README.md):
#      & "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe" -m venv complaint-routing-system\ml\.venv
#      complaint-routing-system\ml\.venv\Scripts\python.exe -m pip install --require-hashes --no-deps --only-binary=:all: -r complaint-routing-system\ml\requirements.lock.txt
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

There is no self-registration. Create the first super administrator once (it
prints a generated password a single time; change it after the first login).
Super administrators are created only this way, never through the API:

```powershell
cd complaint-routing-system\backend
npm run users:create-admin -- --username <you> --display-name "<Your Name>" --role superadmin
# an administrator the same way (or by a superadmin under Admin -> Users):
npm run users:create-admin -- --username admin --display-name "System Admin"
```

Roles:

| Role | Label in the app | Can |
|---|---|---|
| `submitter` | Public user | submit complaints (signing in is optional for that) |
| `reviewer` | Department reviewer | the review queue, history and dashboard of their department (all departments when unscoped); confirm, correct or refer |
| `admin` | Administrator | supervise every department read-only (no decisions), dashboard, data quality and exports; manage public-user and reviewer accounts |
| `superadmin` | Super administrator | everything an administrator can, plus manage administrator accounts and read the audit trail (`/audit`); never records decisions; superadmin accounts are changed with the command-line tool only |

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
A superadmin passes every route open to `admin` below; routes open to
`reviewer` only stay closed to it.

| Route | Access |
|---|---|
| `GET /api/health`, `GET /api/ready`, `GET /api/categories`, `GET /api/departments`, `POST /api/auth/login` | public |
| `GET /api/geocode/search`, `GET /api/geocode/reverse` | public (the complaint form's address lookup; rate-limited, see below) |
| `POST /api/complaints` | public; anonymous submission allowed. A token, if sent, must be valid and its user is recorded as the actor |
| `GET /api/auth/me`, `POST /api/auth/password` | any logged-in user |
| `GET /api/complaints`, `GET /api/complaints/:id`, `POST /api/complaints/:id/prediction` | `reviewer` or `admin`; a reviewer with a department sees only that department's complaints (403 outside it) |
| `POST /api/complaints/:id/reviews` | `reviewer` only, inside the reviewer's department; admins and superadmins supervise and do not decide |
| `?reveal=1` on `GET /api/complaints/:id` | `admin` only (blind labelling cannot be bypassed); audited, and that admin's own review then counts as made with the suggestion shown |
| `/api/users` endpoints | `admin`: submitter and reviewer accounts (and their own display name and password); `superadmin`: also admin accounts; superadmin accounts: nobody (command-line tool) |
| `POST /api/complaints/:id/blind`, `POST /api/blind-assignments/sample`, `PATCH /api/reviews/:reviewId/label-quality`, `POST /api/reviews/:reviewId/exclusion`, `/api/datasets` endpoints | `admin` only (step 6) |
| `GET /api/audit` | `superadmin` only (read-only audit trail) |

### Department accounts (department-scoped review)

Each department reviews its own complaints. A reviewer account carries
`department_name` (one of the seeded departments); that reviewer's queue,
history and decisions are limited to complaints whose latest prediction
named the department, or whose latest review sent them there. Low-confidence
(below 0.65), unclassifiable and prediction-less complaints belong to the
fallback department "Needs Manual Review", whose account triages them. A
reviewer without a department sees every department; admins see everything
but no longer record decisions. Nothing is dispatched: the department only
determines who sees the complaint, using the department the routing table
already named.

One account per department, created once (passwords printed a single time;
each account changes its own through "Change password"):

```powershell
cd complaint-routing-system\backend
npm run users:create-department-reviewers
```

Usernames come from the departments' contact e-mails: `facilities`,
`healthsafety`, `servicedesk` (the triage account for "Needs Manual Review"),
`parks`, `police-nonemergency`, `publicworks`, `sanitation`, `parking`,
`water`. Admin → Users shows and edits each account's department; per-person
accounts for a department are created the same way with the department set.

Rules: passwords are 12 to 128 characters and never equal the username; five
failed logins for a username within 15 minutes block it for the rest of the
window (429); users are never deleted, only deactivated; nobody can change
their own role or deactivate themselves. Known limitation: logout is
client-side and a password change does not revoke tokens already issued (they
expire within 8 hours); deactivation and role changes apply at once; changing
`JWT_SECRET` signs everyone out. The backend stays bound to 127.0.0.1.

The public API is documented in `contracts/openapi/backend.openapi.json`.

### Complaint workflow and location

1. **Public user** (`/complaints/new`, no account needed): describes the
   problem; says where it is: "Use my current location" (the browser asks for
   permission only then), "Pin it on the map" (click or tap, drag, place-name
   search, or the keyboard: arrow keys and "Place pin at map centre"), or "Not
   about a specific place"; confirms the location (map, approximate address,
   coordinates, and the device's accuracy for an unmoved GPS fix); submits. A
   refused or failed GPS request is explained and the map pin is offered;
   nobody is forced to share their position. Retries and double clicks store
   one complaint (`submission_key`). The receipt shows the reference, time and
   location, never the model's suggestion.
2. **System:** stores the complaint exactly as typed with the confirmed
   location; the ML service suggests a category from the text only (the
   location is never sent to the model); the existing routing table gives the
   suggested department (below the 0.65 threshold: "Needs Manual Review").
3. **Queue:** the complaint appears in that department's queue (`/review`,
   "Awaiting review"), with its reference, location, suggested category and
   department.
4. **Department reviewer:** sees the text, the location on a map and the
   suggestion, then confirms, corrects (another category; the table names the
   department) or refers it (manual handling, listed under "Referred for
   manual handling"). The machine never makes the final assignment. Each
   decision is a new review row beside the unchanged prediction, and audited.

**What is stored about the location.** Latitude and longitude (6 decimals),
how it was given (`gps` or `map_pin`), the accuracy the browser reported for
an unmoved GPS fix, and the address text the submitter confirmed (from
OpenStreetMap, approximate, not verified). Nothing is invented: a pin has no
accuracy, and a failed address lookup leaves the address empty. The location
is checked again by the backend and the database (`database/migrations/005_complaint_location.sql`),
is not in the audit details (only `location_source`) and is not in dataset
exports.

**GPS needs a secure page.** Browsers share the position only with `https://`
pages or `http://localhost`. On a phone or another computer reaching this
machine over the network by plain `http://`, "Use my current location" says so
and the map pin still works; serve the frontend over HTTPS for GPS there.

**Map tiles and address lookup.** The map tiles load in the browser from
`NUXT_PUBLIC_MAP_TILE_URL` (default: the OpenStreetMap tile servers, which
allow light use with the attribution shown on the map; use a tile provider
you may use for production traffic). Address lookups go through the backend
(`GET /api/geocode/*`, see `backend/src/geocoding/README.md`), which follows
the Nominatim usage policy: one request at a time and at least 1.1 s apart,
a 24-hour cache, an identifying `GEOCODER_USER_AGENT`, and searches only when
the person presses Search (no autocomplete). `GEOCODER_URL=off` disables
lookups; the map, GPS and pins keep working.

**Upgrading an existing database.** Migrations 005 (complaint location and
`submission_key`) and 006 (the `superadmin` role) only add columns and widen
a CHECK: existing rows are unchanged. From `complaint-routing-system\backend`:
`npm run db:status`, then `npm run db:migrate`. A backend running the new code
against a database without 005 fails every submission until it is migrated.
Then create the first super administrator (above): administrator accounts can
from now on be changed only by a super administrator.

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
| `/complaints/new` | everyone | submit a complaint in four steps (describe, location by GPS / map pin / none, confirm, submit); the receipt shows the reference, time and location, never the model's suggestion: nothing is routed until a staff member decides |
| `/login` | everyone | sign in |
| `/review` | reviewer, admin, superadmin | "Awaiting review" and "Referred for manual handling", with reference, location, suggested category and department: a department reviewer's own department only; administrators see all, read-only |
| `/review/:id` | reviewer, admin, superadmin | the complaint as typed, its location (map, address, coordinates, accuracy, link to OpenStreetMap), "Model suggestion (not yet routed)" with the labelled confidence and manual-review status, Confirm / Correct / Refer with "Will go to" from the routing table (or, on a blind complaint, the reviewer's own category / Refer), earlier reviews with the current outcome marked, and a warning when the complaint already has reviews; retry a missing classification. Admins get no decision form; they may reveal a blind-hidden suggestion, assign the complaint to blind labelling, and set label quality or exclude a review |
| `/history` | reviewer, admin, superadmin | the 500 most recent reviewed complaints (a department reviewer's own department only), prediction and decision side by side, with label quality and exclusion |
| `/dashboard` | reviewer, admin, superadmin | queue and decision figures, override rate (the share of reviewed complaints where the reviewer changed the category or department), per-category bars, and how the decisions were made: with the model's suggestion visible, or as blind labels (independent labels that matched or differed from the hidden suggestion); no model-performance figure |
| `/admin` | admin, superadmin | users (create, edit, deactivate, reset password, a reviewer's department; admins manage public users and reviewers, superadmins also administrators), the read-only departments and routing table, and Datasets (random blind sample, export, versions and download) |
| `/audit` | superadmin | the read-only audit trail, newest first, filterable by action or entity |
| `/account/password` | any signed-in user | change the own password |

Frontend tests: `npm test` (Vitest, API mocked), `npm run typecheck`,
`npm run types:check` (generated API types match `contracts/openapi/backend.openapi.json`),
`npm run build`. See `frontend/tests/README.md`.

### Data-quality workflow (roadmap step 6)

1. **Blind sampling.** Admin → Datasets → "Assign random sample" assigns
   eligible complaints (a prediction, no review, not yet assigned) at random,
   so blind labels stay representative; a single complaint can also be
   assigned from its review screen. Assignments cannot be undone.
2. **Blind review.** On an assigned complaint without a review the suggestion
   is hidden; the reviewer picks the category themselves ("Save label") or
   refers it. The label is stored as confirmed when it matches the hidden
   suggestion and corrected otherwise, with `suggestion_shown = false`, and is
   shown everywhere as "Blind label (matched / differed from the model)", never
   as "Confirmed". An admin who reveals the suggestion first decides normally,
   and that review is recorded as made with the suggestion shown.
3. **Label quality and exclusions.** On the review screen an admin sets each
   review's label quality (`single_review`, `double_review` — a second,
   independent reviewer agreed — or `adjudicated` — an admin resolved a
   disagreement) and can exclude a review from datasets with a reason. An
   exclusion cannot be undone.
4. **Export.** Admin → Datasets → "Create export" writes
   `labelled_complaints_vNNN.csv` and its manifest to `EXPORTS_DIR`: one row
   per complaint whose latest review is confirmed or corrected, not excluded,
   at or above the chosen label quality (optionally blind labels only), with
   `duplicate_group` for leakage-safe splits. "Download CSV" serves the file
   only while it still matches the SHA-256 recorded at export time. Exports
   never train or change the model. See `backend/src/datasets/README.md`.

### Frontend acceptance (owner checklist, in a browser, on the dev database)

1. **Setup.** Apply migrations 005 and 006 (`npm run db:migrate`). Create your own super administrator: `npm run users:create-admin -- --username <you> --display-name "<Your Name>" --role superadmin`. Start the ML service, the backend and the frontend. Sign in and change the password through "Change password".
2. **Admin → Users.** Create a reviewer and a submitter. Deactivate leftover test accounts (administrator accounts such as `admin` and `smoke_admin` need the super administrator). Confirm that you cannot change your own role, that an administrator is not offered "Administrator" when creating a user, and that super administrator accounts show "command-line tool only".
3. **Signed out, submit a complaint.** Try "Use my current location" (allow, then once more with location blocked for the site: the message offers the map pin), pin a place on the map, search a place, and confirm: the address, coordinates and (GPS only) accuracy are shown. The receipt shows a reference, the location and no suggestion.
4. **As the reviewer.** The queue shows it with its location and suggested department. The review screen shows the text exactly, the location on a map, the suggestion, the confidence label, the department, "not yet routed" and the manual-review status. Correct it to another category: "Will go to" shows the table department, and after saving there is an Override chip.
5. **History** shows the prediction and the decision side by side. On the **Dashboard**, note the figures before step 4 and check afterwards that "corrected" went up by one and "pending" went down by one. The dev database already holds earlier test reviews, so compare before and after rather than expecting fixed numbers.
6. **As the submitter,** Review, History, Dashboard and Admin are not reachable.
7. **Sign out.** Protected pages redirect to sign-in.
8. **Blind review (step 6).** As the admin, submit two complaints, then Admin → Datasets → sample 2. As the reviewer, open one: the suggestion is hidden, only "Choose the category yourself" and Refer are offered; save a label and check the message says whether it matched the model, and that the review shows as "Blind label (...)". Open a reviewed complaint and check the warning that saving adds another review.
9. **Label quality and export (step 6).** As the admin, set one review to "Adjudicated" and exclude another with a reason (note the "cannot be undone" warning). Admin → Datasets → Create export: the summary shows the records and duplicate groups; "Download CSV" saves the file, and the excluded review is not in it (nor any location).
10. **Refer and audit.** As the reviewer, refer a complaint: it leaves "Awaiting review" and appears under "Referred for manual handling". As the super administrator, open Audit: the submissions (with `location_source`), the decisions and the account changes are listed; as the administrator, Audit is not offered and `/audit` shows the 403 page.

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
# the backend's duplicate-group port must match the reference implementation's fixture
complaint-routing-system\ml\.venv\Scripts\python.exe complaint-routing-system\scripts\export_duplicate_fixture.py --check
```

Nothing in this folder retrains, replaces or tunes the model, changes the ten
categories or the routing rules, or routes anything automatically.
