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
complainant (no account) describes the problem, gives its location by GPS or by
a pin on a map (or none), confirms it and submits; the model suggests a
category and the routing table an office; the complaint waits in that office's
queue; the office's reviewer or department admin approves it, forwards it to
another office, or rejects it as not valid; the super administrator views every
transaction; every decision and action is audited. Users: the complainant, one
department account per office (its department admin, who reviews the office's
complaints; separate reviewer accounts are possible later), and the super
administrator (migrations 006 to 008). See `ROADMAP.md` for the
order of work and `ARCHITECTURE.md` for the boundaries.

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
| Deployed pipeline (since 2026-12-02: candidate V2, ADR 0004) | `models/candidates/V2/complaint_pipeline.joblib` |
| Metadata (threshold 0.65, categories, calibration) | `models/candidates/V2/model_metadata.json` |
| Previous model, kept for rollback and as the research baseline | `models/primary/complaint_pipeline.joblib`, `models/primary/model_metadata.json` |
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
deployed model     models/candidates/V2/complaint_pipeline.joblib
```

The frontend calls only the backend. The backend calls the ML service and
PostgreSQL. The ML service never touches the database.

Whoever runs the services on this machine should read
[docs/OPERATIONS.md](docs/OPERATIONS.md) (ports, start order, readiness
checks, accounts, the deployed model and read-only tests). Office staff who
review complaints have their own guide, [docs/STAFF_GUIDE.md](docs/STAFF_GUIDE.md).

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
- **Frontend: rollup.** Rollup's native binary
  (`@rollup/rollup-win32-x64-msvc`, first seen blocked at 4.69.3) is blocked
  too, which stops `nuxt prepare`, `nuxt typecheck` and the tests.
  `frontend/package.json` therefore overrides `rollup` with the official
  WebAssembly build, `"rollup": "npm:@rollup/wasm-node@<version>"`, pinned to
  the same version as the rollup it replaces. Unlike the oxc parser there is no
  native fallback: the override applies on every machine, and builds can be
  somewhat slower than with the native binary. When an update moves rollup,
  set the override to the new version and delete the locked
  `node_modules/rollup` and `node_modules/@rollup/rollup-*` entries from
  `package-lock.json` before `npm install`: npm keeps a locked package and
  ignores a new override for it.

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

There is no self-registration, and complainants need no account. Create the
first super administrator once (it prints a generated password a single time;
change it after the first login). Super administrators are created only this
way, never through the API; the super administrator then creates the office
admins under Admin → Users:

```powershell
cd complaint-routing-system\backend
npm run users:create-admin -- --username <you> --display-name "<Your Name>" --role superadmin
```

The kinds of users. Each office works with one department account, its
department admin (`<name>.admin`), which has the reviewer's permissions too.
Permissions come from the role and the office, never from the username, so an
office can later get individual employee accounts or separate reviewer
accounts without changes to the system:

| User | Role | Label in the app | Can |
|---|---|---|---|
| Complainant | — (no account) | — | submit complaints at `/complaints/new` without signing in |
| Reviewer (optional; none at present) | `reviewer`, with an office | Reviewer | the queue and history of their office, and the dashboard; approve a complaint for the office (with one of its categories), forward it to another office, or reject it as not valid (with a reason) |
| Department admin (the office's only account) | `department_admin`, always with an office | Department admin | everything a reviewer can, for their office, and the dashboard figures of their office only; the office's existing reviewer accounts, if it gets any: rename, reset password, deactivate, on the "Reviewers" page at `/admin`, which is not in the navigation. Creating or reactivating accounts is the super administrator's (for now). Never another office's accounts, another department admin, or a higher role |
| Super administrator | `superadmin` | Super administrator | view every complaint and decision (read-only), the dashboard and the audit trail (`/audit`); create, change, deactivate and reset department admin and reviewer accounts; the research data tools (blind labelling, label quality, exclusions, exports); never decides a complaint; superadmin accounts are changed with the command-line tool only |

The roles `admin` (the retired administrator) and `submitter` (public-user
accounts) remain only on older accounts: they reach no staff page or route, no
account receives them any more (400), and the super administrator can
deactivate such accounts or turn them into reviewers or department admins.

Signed-in accounts monitor complaints and do not submit them: complaints come
from the public, signed out. The backend refuses a submission from any
signed-in account (403), the navigation offers Submit only when signed out, and
`/complaints/new` shows a signed-in account a note with a link to its queue
instead of the form.

A lost password: the super administrator resets any department admin's or
reviewer's under Admin → Users → Reset password (only where an office has
reviewer accounts, its department admin can also reset theirs at `/admin`). For any account, a super administrator's
included, the command line sets a new generated password and prints it once:

```powershell
npm run users:reset-password -- --username <name>
```

Retiring accounts in bulk (consolidation): the command line deactivates the
named accounts — never deletes them — after a dry run that shows the plan.
Every name must exist and none may be a super administrator, or nothing
changes; each deactivation is audited as `user.updated` (`via: cli`), and the
accounts' sessions stop at once. Only the super administrator reactivates an
account (Admin → Users).

```powershell
npm run users:deactivate -- --username <name> [--username <name> ...]            # dry run
npm run users:deactivate -- --username <name> [--username <name> ...] --apply    # deactivate
```

On 2026-10-19 the dev database was consolidated to one department account per
office this way: the nine `<office>.reviewer` accounts, `dept.reviewer` and
`office.admin` (retired administrator role) were deactivated; none had made a
decision. The same day, at the owner's request, they were then **deleted**
together with their 27 audit entries (creations, sign-ins, deactivations) by a
one-time maintenance script run as the database owner — not part of the
application, and the only time the audit log's append-only trigger was lifted,
inside that one transaction. One `user.purged` audit entry (counts only, no
usernames) records it; a backup was taken first. Remaining accounts: the nine
`<office>.admin` accounts and `super.admin`.

Log in and use the bearer token (valid 8 hours):

```powershell
$login = Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/auth/login" -Body '{"username":"<you>","password":"<the printed password>"}'
$h = @{ Authorization = "Bearer $($login.access_token)" }
Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/auth/password" -Headers $h -Body '{"current_password":"<the printed password>","new_password":"<a new password of 12+ characters>"}'
Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/users" -Headers $h -Body '{"username":"juan.publicworks","display_name":"Juan Dela Cruz","role":"reviewer","department_name":"Public Works Department","password":"<initial password>"}'
# as the reviewer
$rv = Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/auth/login" -Body '{"username":"juan.publicworks","password":"<initial password>"}'
$r = @{ Authorization = "Bearer $($rv.access_token)" }
Invoke-RestMethod "$b/complaints?status=pending" -Headers $r
$id = $rec.complaint.complaint_id
Invoke-RestMethod -Method Post -ContentType application/json -Uri "$b/complaints/$id/reviews" -Headers $r -Body '{"decision":"confirmed"}'   # approve; reviewer_id = the token's user
# or: '{"decision":"forwarded","forward_to":"Sanitation Department"}'   or: '{"decision":"rejected","correction_note":"a joke"}'
```

Access matrix (roles are exact; there is no role hierarchy):

| Route | Access |
|---|---|
| `GET /api/health`, `GET /api/ready`, `GET /api/categories`, `GET /api/departments`, `POST /api/auth/login` | public |
| `GET /api/geocode/search`, `GET /api/geocode/reverse` | public (the complaint form's address lookup; rate-limited, see below) |
| `POST /api/complaints` | public, signed out only: complainants need no account. Any signed-in account gets 403 (signed-in accounts monitor complaints and do not submit them); an invalid or expired token gets 401 |
| `GET /api/auth/me`, `POST /api/auth/password` | any logged-in user |
| `GET /api/complaints`, `GET /api/complaints/:id`, `POST /api/complaints/:id/prediction`, `GET /api/dashboard/summary` | `reviewer`, `department_admin` or `superadmin`; a reviewer or department admin sees the complaints routed or forwarded to their office (403 otherwise), and dashboard figures of their own office only (the complaints that are with it now; `department` in the response) |
| `POST /api/complaints/:id/reviews` | `reviewer` or `department_admin` only, and only while the complaint is with their office (403 otherwise); the super administrator never decides |
| `?reveal=1` on `GET /api/complaints/:id` | `superadmin` only (blind labelling cannot be bypassed); audited |
| `/api/users` endpoints | `superadmin`: creates department admins and reviewers (with an office) and manages existing accounts; only it creates (`POST /api/users`) or reactivates accounts. `department_admin`: lists the accounts of their own office; renames, resets and deactivates its existing reviewers only (403 for anything else). Superadmin accounts: nobody (command-line tool); the roles `admin` and `submitter` are never given (400) |
| `POST /api/complaints/:id/blind`, `POST /api/blind-assignments/sample`, `PATCH /api/reviews/:reviewId/label-quality`, `POST /api/reviews/:reviewId/exclusion`, `/api/datasets` endpoints | `superadmin` only (step 6) |
| `GET /api/audit` | `superadmin` only (read-only audit trail) |

### Offices (reviewer and department admin accounts)

Each office works its own complaints. A reviewer or department admin account
carries `department_name`, its office (one of the seeded departments); a
department admin always has one (migration 008). The office's
queue holds the complaints that are with it now: those the model's prediction
routed there, and those another office forwarded to it. Low-confidence (below
0.65), unclassifiable and prediction-less complaints go to the fallback office
"Needs Manual Review", which forwards them to the right office or rejects them.
The office's history shows everything ever routed or forwarded to it. The
super administrator sees every office and decides nothing. Nothing is
dispatched automatically: the routing table's department only decides which
office sees the complaint first.

The department account of every office can be created at once (passwords
printed a single time; each account changes its own through "Change
password"); separate reviewer accounts, if an office later wants them, are
created by the super administrator under Admin → Users or with
`--with-reviewers` (department admins do not create or reactivate accounts,
for now):

```powershell
cd complaint-routing-system\backend
npm run users:create-department-accounts                       # <name>.admin for every office
npm run users:create-department-accounts -- --with-reviewers   # and <name>.reviewer (optional)
```

Usernames come from the departments' contact e-mails: `facilities.admin`,
`healthsafety.admin`, `servicedesk.admin` (the triage office "Needs Manual
Review": low-confidence, unclassifiable and prediction-less complaints; it
retries a missing classification, forwards to the right office or rejects),
`parks.admin`, `police-nonemergency.admin`, `publicworks.admin`,
`sanitation.admin`, `parking.admin` and `water.admin`. A username that already
exists is skipped, so the command can be run again. Admin → Users shows and
edits each account's office.

Rules: passwords are 12 to 128 characters and never equal the username; five
failed logins for a username within 15 minutes block it for the rest of the
window (429); users are never deleted, only deactivated; nobody can change
their own role or deactivate themselves. Known limitation: logout is
client-side and a password change does not revoke tokens already issued (they
expire within 8 hours); deactivation and role changes apply at once; changing
`JWT_SECRET` signs everyone out. The backend stays bound to 127.0.0.1.

The public API is documented in `contracts/openapi/backend.openapi.json`.

### Operating with one account per office

Each office works with one account, its department admin `<name>.admin`;
there are no reviewer accounts.

1. **One named person per account.** A decision records the account
   (`reviews.reviewer_id`), not the person behind it: give each office account
   to one named person rather than sharing its password.
2. **A locked-out account stops its office's queue**, because the super
   administrator never decides complaints. Recovery: the super administrator
   resets the password under Admin → Users → Reset password, or runs
   `npm run users:reset-password -- --username <name>` in
   `complaint-routing-system\backend` (printed once). A sign-in block after
   five failed attempts lifts by itself within 15 minutes.
3. **Change the generated password at the first sign-in** (user menu →
   Change password); nothing forces it yet (security issue 1 below).
4. **A second person for an office later:** the super administrator creates a
   Reviewer account with that office under Admin → Users. The "Reviewers" link
   for department admins can then be shown again (one line in
   `frontend/layouts/default.vue`).

### Remaining security issues (open; not yet approved for implementation)

Recorded 2026-10-19 after the one-account-per-office consolidation. None is
fixed yet; each needs a decision before work starts.

1. **First sign-in does not force a password change.** Generated passwords
   (`users:create-admin`, `users:create-department-accounts`,
   `users:reset-password`) and initial passwords set in Admin → Users are
   printed or typed once and stay valid until the account owner changes them
   under "Change password"; nothing makes them do so. The nine department
   accounts on the dev database still have their generated passwords until
   their owners change them. Suggested fix: a `must_change_password` flag set
   whenever someone other than the owner sets a password, with every route
   except `GET /api/auth/me` and `POST /api/auth/password` refused (403) until
   it is cleared, and the frontend sending the user to `/account/password`.
2. **Tokens are not invalidated by a password change or sign-out.** Access
   tokens are stateless HS256 JWTs valid for 8 hours; signing out only clears
   the tab's sessionStorage, and changing or resetting a password does not
   revoke tokens already issued, so a stolen token keeps working until it
   expires. Deactivation and role or office changes do apply at once (the
   account is re-read on every request), so deactivating an account is the
   immediate remedy today. Suggested fix: a `password_changed_at` (or
   `token_version`) column checked against the token's `iat` in `ActorGuard`,
   bumped on password change, reset and an explicit "sign out everywhere";
   optionally a shorter token lifetime.
3. **Sign-in rate limiting is per username and in memory.** Five failures per
   username in 15 minutes block that username; the counter lives in the
   backend process (lost on restart, not shared between instances) and does
   not limit one address trying many usernames. Before deployment: also limit
   per client address, or at the reverse proxy.
4. **Transport.** The backend serves plain HTTP on 127.0.0.1 and the frontend
   keeps the token in sessionStorage. Before any deployment beyond this
   machine: HTTPS in front of both (reverse proxy), a strict Content Security
   Policy, and `FRONTEND_ORIGIN` set to the real origin.
5. **Generated passwords are shown in a console window.** They are printed
   once and never logged, but stay in the window's scrollback until it is
   closed; close the window after storing them.
6. **Complaints without a prediction cannot be forwarded or rejected** while
   the ML service is down (every decision references a prediction); the
   triage office can only retry the classification. A database change would
   be needed to decide such complaints by hand.
7. **Accounts from before offices were required.** A reviewer account without
   an office still sees every office; none exists now (no reviewer accounts
   remain on the dev database). The super administrator can reactivate
   deactivated accounts; department admins cannot.
8. **Geocoding contact.** `GEOCODER_USER_AGENT` has no contact address yet,
   which the OpenStreetMap Nominatim usage policy asks for.

### Complaint workflow and location

1. **Complainant** (`/complaints/new`, no account needed): describes the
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
3. **Queue:** the complaint appears in that office's queue (`/review`,
   "Awaiting decision"), with its reference, location, suggested category and
   the office it is with.
4. **Reviewer or department admin of the office:** sees the text, the
   location on a map and the suggestion, and decides whether the complaint is
   for this office:
   - **Approve** — it is ours: with the suggested category, or another of the
     office's own categories;
   - **Forward to another office** — it is not ours: it moves to that office's
     queue (marked "Forwarded here"), which then approves, forwards or rejects
     it and chooses the category;
   - **Reject** — not a valid complaint (false, a joke, spam), with a required
     reason: it is kept and listed under "Rejected", never deleted and never
     used as training data.
   The machine never makes the final assignment. Each decision is a new review
   row beside the unchanged prediction, and audited.
5. **Department admin:** also manages the office's reviewer accounts.
6. **Super administrator:** views every complaint, decision and the audit
   trail (`/audit`), read-only; manages the department admin and reviewer
   accounts.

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
| `/complaints/new` | the public (signed out) | submit a complaint in four steps (describe, location by GPS / map pin / none, confirm, submit); the receipt shows the reference, time and location, never the model's suggestion: nothing is routed until a staff member decides. A signed-in account sees a note instead of the form, with a link to its queue |
| `/login` | everyone | sign in |
| `/review` | reviewer, department admin, superadmin | "Awaiting decision" (with the office now: routed by the model or forwarded, marked "Forwarded here") and "Rejected", with reference, location, suggested category and the office it is with: the own office only for reviewers and department admins; the super administrator sees all, read-only ("Complaints") |
| `/review/:id` | reviewer, department admin, superadmin | the complaint as typed, its location (map, address, coordinates, accuracy, link to OpenStreetMap), "Model suggestion (not yet routed)" with the labelled confidence and manual-review status, a note when it was forwarded here or rejected, and — while it is with the signed-in reviewer's or department admin's office — Approve (one of the office's categories) / Forward to another office / Reject (with a reason), or on a blind complaint their own category; earlier decisions with the current outcome marked; retry a missing classification. The super administrator gets no decision form; it may reveal a blind-hidden suggestion, assign the complaint to blind labelling, and set label quality or exclude a review |
| `/history` | reviewer, department admin, superadmin | the 500 most recent decided complaints (the own office only for reviewers and department admins), prediction and decision side by side (approved, rejected, referred), with label quality and exclusion |
| `/dashboard` | reviewer, department admin, superadmin | queue and decision figures — a department account's own office only (the complaints that are with it now, named on the page), every office for the super administrator — (awaiting a decision incl. forwarded, approved, rejected), override rate (the share of approved or referred complaints where the office changed the category or department), per-category bars, and how the decisions were made: with the model's suggestion visible, or as blind labels (independent labels that matched or differed from the hidden suggestion); no model-performance figure |
| `/admin` | superadmin, department admin | the super administrator ("Admin"): every account (create department admins and reviewers with an office, edit, deactivate, reset password; older administrator and public-user accounts can be deactivated or turned into reviewers or department admins), the read-only departments and routing table, and Datasets (random blind sample, export, versions and download). A department admin ("Reviewers", not linked from the navigation: offices have one account each): the accounts of their office; rename, deactivate and reset its existing reviewers (creating them is the super administrator's); other offices, department admins and the data tools are not shown |
| `/audit` | superadmin | the read-only audit trail, newest first, filterable by action or entity |
| `/account/password` | any signed-in user | change the own password |

Frontend tests: `npm test` (Vitest, API mocked), `npm run typecheck`,
`npm run types:check` (generated API types match `contracts/openapi/backend.openapi.json`),
`npm run build`. See `frontend/tests/README.md`.

### Data-quality workflow (roadmap step 6)

1. **Blind sampling.** The super administrator: Admin → Datasets → "Assign random sample" assigns
   eligible complaints (a prediction, no review, not yet assigned) at random,
   so blind labels stay representative; a single complaint can also be
   assigned from its review screen. Assignments cannot be undone.
2. **Blind review.** On an assigned complaint without a review the suggestion
   is hidden; the reviewer or department admin picks the category themselves ("Save label"), or
   forwards or rejects it (a forward keeps it blind for the receiving office). The label is stored as confirmed when it matches the hidden
   suggestion and corrected otherwise, with `suggestion_shown = false`, and is
   shown everywhere as "Blind label (matched / differed from the model)", never
   as "Approved".
3. **Label quality and exclusions.** On the review screen the super administrator sets each
   review's label quality (`single_review`, `double_review` — a second,
   independent reviewer agreed — or `adjudicated` — the super administrator resolved a
   disagreement) and can exclude a review from datasets with a reason. An
   exclusion cannot be undone.
4. **Export.** Admin → Datasets → "Create export" writes
   `labelled_complaints_vNNN.csv` and its manifest to `EXPORTS_DIR`: one row
   per complaint whose latest decision approved it (confirmed or corrected), not excluded,
   at or above the chosen label quality (optionally blind labels only), with
   `duplicate_group` for leakage-safe splits. "Download CSV" serves the file
   only while it still matches the SHA-256 recorded at export time. Exports
   never train or change the model. See `backend/src/datasets/README.md`.

### Frontend acceptance (owner checklist, in a browser, on the dev database)

1. **Setup.** Apply the migrations (`npm run db:migrate`, up to 008). Create your own super administrator: `npm run users:create-admin -- --username <you> --display-name "<Your Name>" --role superadmin`, and the office accounts: `npm run users:create-department-accounts` (one department admin per office; note the printed passwords). Start the ML service, the backend and the frontend. Sign in and change the password through "Change password".
2. **Admin → Users.** Every office has its department account `<name>.admin` (Department admin). Open "Create account" and check the role list offers "Department admin" and "Reviewer" and the office is required (cancel unless the office needs another account). Turn any older administrator account into a reviewer (Edit → Role: Reviewer, Office) or deactivate it. Confirm that you cannot change your own role and that other super administrator accounts show "command-line tool only".
3. **Signed out, submit a complaint.** Try "Use my current location" (allow, then once more with location blocked for the site: the message offers the map pin), pin a place on the map, search a place, and confirm: the address, coordinates and (GPS only) accuracy are shown. The receipt shows a reference, the location and no suggestion. Submit a pothole complaint and a garbage complaint written as if it were about the road.
4. **As the Public Works department account (`publicworks.admin`).** Submit is not in the navigation, and opening `/complaints/new` shows the "Signed-in accounts monitor complaints" note with no form. The queue ("Awaiting decision") shows the pothole complaint with its location and office. Open it: the text, the location on a map, the suggestion and confidence. Approve it: only Public Works categories are offered. Open the garbage complaint and **forward** it to Sanitation Department with a note: it leaves your queue; opening it again says it is now with Sanitation.
5. **As the Sanitation department admin (`sanitation.admin`).** The forwarded complaint is in the queue, marked "Forwarded here", with the note. Approve it with a Sanitation category. Submit a nonsense complaint (signed out) that the model sends to Sanitation, then **reject** it: the reason is required; it moves to the "Rejected" tab and stays on record. The navigation shows Review, History and Dashboard only. The **Dashboard** names Sanitation and counts only its complaints. As `servicedesk.admin`, open a low-confidence complaint in "Needs Manual Review" and forward it to the right office, which then approves it with one of its categories.
6. **History** shows the prediction and the decision side by side. On the **Dashboard**, check "Awaiting a decision", the approvals and "Rejected (not valid)" against what you did.
7. **As the super administrator,** open Complaints (every office, read-only, no decision form), the Rejected tab, and Audit: the submissions (with `location_source`), the forward (with the receiving office), the approvals, the rejection and the account changes are listed.
8. **Sign out.** Protected pages redirect to sign-in; a department admin is refused `/audit` (and a reviewer account, where one exists, `/admin` too).
9. **Blind review (step 6).** As the super administrator, Admin → Datasets → sample 2. As a department account, open one: the suggestion is hidden; "Approve: choose the category yourself" offers the office's categories; save a label and check the message says whether it matched the model, and that the review shows as "Blind label (...)".
10. **Label quality and export (step 6).** As the super administrator, set one review to "Adjudicated" and exclude another with a reason (note the "cannot be undone" warning). Admin → Datasets → Create export: the summary shows the records and duplicate groups; "Download CSV" saves the file; the excluded review, the rejected complaint and any location are not in it.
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
