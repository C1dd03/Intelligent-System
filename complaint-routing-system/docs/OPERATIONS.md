# Operations: running the system on this machine

For the owner who starts, checks and maintains the four components on this
one Windows machine. Background is in `../README.md` ("Running locally") and
`../ARCHITECTURE.md`. Office staff have their own guide, `STAFF_GUIDE.md`.

## 1. Components and ports

| Component | Tracked default | Used on this machine | Health URL |
|---|---|---|---|
| PostgreSQL (Windows service `postgresql-x64-18`) | 5432 | 5432 | none |
| ML service | 8000 | 8000 (no `ml/.env`, so the default) | http://127.0.0.1:8000/health |
| Backend | 3001 | 3002 (`PORT` in `backend/.env`) | http://127.0.0.1:3002/api/health and http://127.0.0.1:3002/api/ready |
| Frontend | 3000 | 3003 (`NUXT_PORT` in `frontend/.env`) | none; open http://localhost:3003 |

The tracked defaults are in the `.env.example` files and in `../README.md`.
The local values come from the git-ignored `.env` files: `backend/.env` sets
`PORT=3002` and `FRONTEND_ORIGIN=http://localhost:3003`; `frontend/.env` sets
`NUXT_PORT=3003` and `NUXT_PUBLIC_API_BASE=http://localhost:3002/api`. They
differ because ports 3000 and 3001 are used by another application on this
machine. Do not change the tracked defaults.

## 2. Start order and commands

Start the components in this order, from the repository root, each long-running
command in its own PowerShell window. First-time setup (database roles,
migrations, seeds, environments, `npm install`) is in `../README.md`, "Start
order".

1. PostgreSQL must be running:

   ```powershell
   Get-Service postgresql-x64-18
   ```

2. ML service (serves http://127.0.0.1:8000):

   ```powershell
   powershell -ExecutionPolicy Bypass -File complaint-routing-system\ml\start.ps1
   ```

3. Backend (serves http://127.0.0.1:3002/api here):

   ```powershell
   cd complaint-routing-system\backend
   npm run start:dev
   ```

4. Frontend (serves http://localhost:3003 here):

   ```powershell
   cd complaint-routing-system\frontend
   npm run dev
   ```

Open http://localhost:3003, not http://127.0.0.1:3003: the dev server listens
on the IPv6 localhost address (`::1`) only.

## 3. Readiness check

```powershell
(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8000/health).Content
(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3002/api/health).Content
(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3002/api/ready).Content
```

Good answers, as seen on 3 December 2026:

- ML service: `"status":"ok"`, `"model_loaded":true`,
  `"model_version":"linear_svm@2026-12-02T15:02:29+00:00"` and
  `"threshold_used":0.65`.
- Backend health: `{"status":"ok","service":"backend"}`.
- Backend ready: `"status":"ready"`, database `"ok":true`, and under
  `ml_service` `"ok":true`, `"threshold_used":0.65` and
  `"matches_manifest":true`.

## 4. Smart App Control

Smart App Control is enforcing on this machine and must stay enabled. It
blocks unsigned native code without cloud reputation, with `os error 4551` or
"An Application Control policy has blocked this file".

- Run Python tools as `python.exe -m <tool>` (`-m pip`, `-m pytest`,
  `-m uvicorn`), never the `Scripts\*.exe` shortcuts.
- The compiled Python packages (`.pyd`) are unsigned and load on cloud
  reputation. A first load may be blocked; such a block has been seen to lift
  by itself within minutes. Retry `ml\start.ps1` up to three times before
  investigating.
- If it keeps failing, open Event Viewer → Applications and Services Logs →
  Microsoft → Windows → CodeIntegrity → Operational. Event 3077 names the
  blocked file.
- The frontend uses the WebAssembly build of its parser because the native
  one is blocked; see `../README.md`, "Windows Smart App Control".

## 5. Accounts

Run these from `complaint-routing-system\backend`. They connect with the
runtime role in `backend/.env` and change the `complaints` database.

| Command | What it does |
|---|---|
| `npm run users:create-admin -- --username <name> --display-name "<name>" --role superadmin` | creates a super administrator with a generated 20-character password, printed once |
| `npm run users:create-department-accounts` | creates `<name>.admin` (department admin) for every office; existing usernames are skipped; passwords printed once |
| `npm run users:deactivate -- --username <name> [--apply]` | without `--apply` a dry run; with it, deactivates the named accounts (never deletes them, never a super administrator) |
| `npm run users:reset-password -- --username <name>` | sets a new generated password for an existing account and prints it once; the only way for a super administrator account |

Passwords are never stored in the repository. Generated passwords are printed
once and never logged; close the console window after storing them. The
database passwords and `JWT_SECRET` are set in the git-ignored
`backend/.env`. There is one department admin per office (nine offices) plus
the super administrator: the nine `<office>.admin` accounts and `super.admin`.
Super administrators reset department admin passwords under Admin → Users →
Reset password.

## 6. Which model is deployed

Candidate V2 has been deployed since 2 December 2026 (ADR 0004,
`adr/0004-deploy-candidate-v2.md`). The ML service reads
`models/candidates/V2/complaint_pipeline.joblib` (SHA-256 `0ed1dbfc…c05b2`)
and its metadata in place, and refuses to start if either hash differs from
`ml/model/MODEL_MANIFEST.json`. `/health` reports the model name, version,
artifact hash and threshold.

Rollback, as ADR 0004 states it: restore `MODEL_MANIFEST.json` and
`ml/app/config.py` from commit `a2697e6`, then restart the ML service. The
previous model stays in `models/primary/`.

Never edit model files by hand. Check them with:

```powershell
& "$env:USERPROFILE\.venvs\ml-complaint\Scripts\python.exe" complaint-routing-system\scripts\verify_model_artifact.py
```

The `.joblib` files are git-ignored (root `.gitignore`, `models/**/*.joblib`),
so a clone of the repository does not contain them. Whether rebuilding V2
reproduces the same hash: not documented.

## 7. Tests, read-only

From `../README.md`, "Tests and verification", limited to the checks that do
not change the `complaints` database:

```powershell
# repository root: research tests, then the ML service tests
& "$env:USERPROFILE\.venvs\ml-complaint\Scripts\python.exe" -m pytest tests -q -p no:cacheprovider
complaint-routing-system\ml\.venv\Scripts\python.exe -m pytest complaint-routing-system\ml\tests -p no:cacheprovider

# complaint-routing-system\backend
npm test
npm run test:db        # wipes complaints_test (DATABASE_TEST_NAME), never complaints
npm run openapi:check

# complaint-routing-system\frontend
npm run types:check
npm test
```

README gives no port override for `test:db`; it reads `backend/.env`. The
README list also contains `npm run db:migrate` and `npm run db:seed`, which
write to the database, and `npm run build`, which must not run while the dev
server runs (section 8).

`npm run typecheck` (nuxt typecheck) cannot run in place while the frontend
dev server is running. Copy `frontend` (without `node_modules` and `.nuxt`) and
`contracts` to a scratch folder, link the real `node_modules` into it with a
directory junction, run the typecheck there, then remove the junction with
`cmd /c rmdir` (never a recursive delete) before deleting the copy.

## 8. Rules of the road

- Never run `nuxt build` (or `npm run build`) while `nuxt dev` is running.
- Never run two frontends at once on 3000 and 3003. Ports 3000 and 3001 belong
  to another application on this machine.
- Commit only on the `fileStructure` branch.
- The `.env` files are git-ignored and must never be committed.
- Never open or re-score `data/benchmark/v1/benchmark_sealed.csv` (or
  `benchmark_draft.csv`, which contains the sealed rows); see
  `data/benchmark/README.md` at the repository root.
- Do not stop Smart App Control or weaken any Windows security setting.
