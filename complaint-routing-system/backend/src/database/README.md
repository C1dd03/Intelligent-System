# database

Two parts with two roles. They never share credentials.

## Runtime connection (roadmap step 3) — role `complaints`

| File | Purpose |
|---|---|
| `database.module.ts` | `@Global()` module providing one `pg.Pool` (`PG_POOL`) built from `configuration().database.url`, the least-privilege runtime role; lazy connection, so the app starts with PostgreSQL down and `GET /api/ready` reports it |
| `database.service.ts` | `DatabaseService.query(sql, params)` (always parameterised) and `withTransaction(fn)` (BEGIN / fn(client) / COMMIT, ROLLBACK and rethrow on error); ends the pool in `onModuleDestroy`; `Queryable` is the interface repositories accept (pool, transaction client or the service) |

The running backend uses only this part. It never imports `migration-config.ts`
and never connects as the owner role (`test/api/complaints.db-spec.ts` A19 checks
`current_user`). The create-admin CLI (`src/users/create-admin.cli.ts`) also
connects as the runtime role; it reuses only `loadBackendEnv` and
`explainConnectionError` from the runner.

Migrations applied so far: `001_initial_schema.sql` (step 2) and
`002_user_credentials.sql` (step 4: `users.password_hash`, `users.is_active`,
and `UPDATE (display_name, role, password_hash, is_active)` for the runtime
role).

## Migration and seed runner (roadmap step 2) — role `complaints_owner`

| File | Purpose |
|---|---|
| `migration-config.ts` | owner-role connection from `backend/.env` (`DATABASE_MIGRATION_USER` / `_PASSWORD` or `DATABASE_MIGRATION_URL`), read with Node's built-in `util.parseEnv` (existing variables win; assigned to the current `process.env` so Jest test files see them); `describeMigrationTarget` (no password); `explainConnectionError` (credential-free messages for ECONNREFUSED, 28P01, 3D000) |
| `migrator.ts` | `checksum` (CRLF-insensitive SHA-256), `listMigrations` (`NNN_description.sql`, sorted, duplicates rejected), `verify` (`schema_migrations` ledger; changed or missing applied files are problems), `migrate` (one transaction per file, rollback on error), `seed` (categories, departments, routing in one transaction; requires all migrations applied), `findDatabaseDir` |
| `cli.ts` | `npm run db:migrate`, `db:seed`, `db:status`; exit 0/1; never prints credentials |
| `*.spec.ts` | unit tests without a database (run by `npm test`) |

Must not: retrain or modify the model, change categories or routing rules, or
route automatically.
