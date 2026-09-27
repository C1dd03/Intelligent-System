# Database (PostgreSQL) — schema, migrations, seeds only

No database logic is implemented in the structure phase. This folder fixes the
principles the migrations must follow and holds the seed data for the fixed
reference tables.

## Principles (inherited from the ML repository's `src/feedback/schema.py`)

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

## Local setup (PostgreSQL installed on this machine)

The backend connects to a PostgreSQL server running on the host
(`DATABASE_HOST=localhost`, `DATABASE_PORT=5432` in `backend/.env`). Create
the development role, database and the `pgcrypto` extension once with
`local_setup.sql`, run as a superuser:

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h localhost -U postgres -f complaint-routing-system\database\local_setup.sql
```

Change the password in that file and in `backend/.env` before any real use.

## Seeds

`seeds/categories.sql`, `seeds/departments.sql` and `seeds/routing.sql` are
**generated from `src/routing.py`** (`CATEGORY_TO_DEPARTMENT`,
`FALLBACK_DEPARTMENT`, `DEPARTMENT_CONTACTS`) so the database cannot drift
from the ML repository's routing table without a visible diff. They are
plain `INSERT` statements against tables the migrations will define
(`categories`, `departments`, `category_routing`). Regenerate them with the
script noted at the top of each file whenever `routing.py` changes; a test in
the backend phase should compare seed and table.

## Migrations

`migrations/` is empty on purpose. Plain SQL migrations were chosen in ADR
0003 (accepted 2026-09-27); they are written in the database step. The first
migration must create:
`users`, `complaints`, `predictions` (immutable), `reviews` (append-only),
`categories`, `departments`, `category_routing`, `blind_assignments`,
`dataset_versions`, `dataset_members`, `audit_log`.
