# database

**Now (roadmap step 2):** the plain-SQL migration and seed runner.

| File | Purpose |
|---|---|
| `migration-config.ts` | owner-role connection from `backend/.env` (`DATABASE_MIGRATION_USER` / `_PASSWORD` or `DATABASE_MIGRATION_URL`), loaded with Node's built-in `process.loadEnvFile`; `describeMigrationTarget` (no password); `explainConnectionError` (credential-free messages for ECONNREFUSED, 28P01, 3D000) |
| `migrator.ts` | `checksum` (CRLF-insensitive SHA-256), `listMigrations` (`NNN_description.sql`, sorted, duplicates rejected), `verify` (`schema_migrations` ledger; changed or missing applied files are problems), `migrate` (one transaction per file, rollback on error), `seed` (categories, departments, routing in one transaction; requires all migrations applied), `findDatabaseDir` (walks up to `complaint-routing-system/database`) |
| `cli.ts` | `npm run db:migrate`, `db:seed`, `db:status`; exit 0/1; never prints credentials |
| `*.spec.ts` | unit tests without a database (run by `npm test`) |

The runner uses the owner role only. The running backend never imports it.

**Later (roadmap step 3):** the Nest database module — connection pool for
the runtime role `complaints`, repositories — the only component that talks to
the database. Not implemented yet and not registered in `app.module.ts`.

Must not: retrain or modify the model, change categories or routing rules, or
route automatically.
