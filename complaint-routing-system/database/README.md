# Database (PostgreSQL) — schema, migrations, seeds

PostgreSQL behind the NestJS backend is the system of record (ADR 0002). The
schema mirrors the SQLite reference implementation in the ML repository's
`src/feedback/schema.py`, and the record rules below are enforced by the
database itself through triggers, constraints and privileges, not only by the
application code of roadmap step 3.

## Principles (inherited from `src/feedback/schema.py`)

- **Predictions are immutable.** The ML output for a complaint (model version,
  artifact hash, threshold used, predicted category, confidence, confidence
  type, needs-manual-review flag and reason, predicted department) is inserted
  once and never updated or deleted. A new prediction is a new row.
- **Human decisions are separate and append-only.** `final_category` and
  `final_department` live in the review table, never in the prediction table.
  Decision columns are immutable; only data-quality columns (`label_quality`,
  `excluded`, `exclusion_reason`) may change. A change of mind is a new row.
- **Routing follows the table.** A corrected category's department is derived
  from the routing table, the same mapping the ML service uses.
- **Complaints are stored exactly as submitted**, with channel, time and any
  structured fields kept separately from the text the model saw.
- **Dataset exports are versioned** and record which reviews they contain and
  each row's duplicate group.
- **The audit log is append-only.**

Cross-table rules (confirmed = the predicted category, corrected = a different
known category, `final_department` = routing of `final_category`, referred =
the fallback department) stay in application code exactly as in
`src/feedback/store.py`; they are not triggers.

## Local setup (PostgreSQL installed on this machine)

Two roles and two databases (`local_setup.sql`):

| Object | Purpose |
|---|---|
| role `complaints_owner` | owns both databases and every table; used **only** by the migration/seed runner and the database tests |
| role `complaints` | the runtime role the backend connects with; least privilege, granted by the migrations: SELECT/INSERT on the application tables, UPDATE of the three data-quality columns of `reviews` and of the account columns of `users` (including `department_name`, migration 004), SELECT on the reference tables; no DELETE, no TRUNCATE, nothing on `schema_migrations` |
| database `complaints` | development database (`DATABASE_NAME`) |
| database `complaints_test` | wiped and rebuilt by every `npm run test:db` run |

No extension is needed: `gen_random_uuid()` is built into PostgreSQL 13+.

One-time, by the project owner, as the PostgreSQL superuser, after changing
both placeholder passwords in the file:

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h localhost -U postgres -f complaint-routing-system\database\local_setup.sql
```

Then copy `backend/.env.example` to `backend/.env` and set `DATABASE_PASSWORD`
(runtime role) and `DATABASE_MIGRATION_PASSWORD` (owner role) to the same
values.

## Migrations (`migrations/`)

Plain SQL files (ADR 0003), `NNN_description.sql`, applied by the small
TypeScript runner in `backend/src/database/` using the `pg` package. Each file
runs in its own transaction and is recorded in `schema_migrations` with a
SHA-256 checksum (CRLF and LF checkouts hash the same). If an applied file
changes on disk or disappears, every command refuses to run until the history
is repaired: fix by adding a new migration, never by editing an applied one.
Rules for new files are in `migrations/README.md`.

```powershell
cd complaint-routing-system\backend
npm run db:status     # applied (with time) and pending migrations; exit 1 on problems
npm run db:migrate    # apply pending files, each in its own transaction
npm run db:seed       # load categories, departments, routing (idempotent; requires all migrations applied)
```

The runner connects as the owner role from `backend/.env`
(`DATABASE_MIGRATION_USER` / `DATABASE_MIGRATION_PASSWORD`, or
`DATABASE_MIGRATION_URL`) and prints only `host:port/database (user)`, never a
URL or a password. The runtime role's `DATABASE_URL` is never used by the
runner.

`001_initial_schema.sql` creates, in foreign-key order: `users` (no
credentials; step 4 adds them), `categories`, `departments`,
`category_routing`, `complaints`, `predictions`, `reviews`,
`blind_assignments`, `dataset_versions`, `dataset_members`, `audit_log`; the
immutability triggers (`predictions` UPDATE/DELETE/TRUNCATE, `reviews`
decision-column UPDATE, DELETE and TRUNCATE, `audit_log`
UPDATE/DELETE/TRUNCATE, with the oracle's exact messages); and the grants for
the runtime role.

## Seeds (`seeds/`)

`categories.sql`, `departments.sql`, `routing.sql` and `routing.snapshot.json`
are **generated from `src/routing.py`** by `scripts/generate_seeds.py`
(`--check` fails if any of the four drifted), so the database cannot differ
from the ML repository's routing table without a visible diff. The SQL files
are idempotent (`ON CONFLICT`). The JSON snapshot is what the database test
`seeds.db-spec.ts` compares the seeded tables against, completing the chain
`routing.py` ⇔ seeds/snapshot ⇔ database.

## Database tests

```powershell
cd complaint-routing-system\backend
npm run test:db
```

Runs `backend/test/database/*.db-spec.ts` against a real PostgreSQL server
using the owner role and the runtime role from `backend/.env`. **It wipes and
rebuilds the database named by `DATABASE_TEST_NAME` (default
`complaints_test`)** on every run; it refuses names that do not end in `_test`
or that equal `DATABASE_NAME`. Covered: migration ledger and checksums, broken
migration rollback, seeds equal to the snapshot, one fallback department,
immutability triggers, runtime-role privileges, and every CHECK / foreign key /
unique constraint. Connection failures fail the run with a clear message; no
test is skipped.
