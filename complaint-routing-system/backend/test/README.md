# backend tests

Two suites:

| Command | Config | Files | Needs |
|---|---|---|---|
| `npm test` | `package.json` (`rootDir: src`) | `src/**/*.spec.ts` — configuration, migration runner units | nothing |
| `npm run test:db` | `test/jest-db.config.json` | `test/database/*.db-spec.ts` | a running PostgreSQL, `backend/.env`, `database/local_setup.sql` applied |

`npm run test:db` **wipes and rebuilds** the database named by
`DATABASE_TEST_NAME` (default `complaints_test`) in `beforeAll` of every spec
(`support.ts::resetTestDatabase`: `DROP SCHEMA public CASCADE`, migrate,
seed). It refuses a name that does not end in `_test` or equals
`DATABASE_NAME`, and it fails, never skips, when the database is unreachable.

| Spec | Runs as | Proves |
|---|---|---|
| `migrations.db-spec.ts` | owner | M1 all tables, ledger and triggers exist, second migrate is a no-op; M2 changed checksum reported by name, nothing applied; M3 broken later migration fails by name, is not recorded, leaves no objects |
| `seeds.db-spec.ts` | owner | S1 tables equal `database/seeds/routing.snapshot.json`; S2 idempotent; S3 exactly one fallback department |
| `immutability.db-spec.ts` | owner (+ runtime for I3/I4 inserts) | I1 predictions immutable (UPDATE/DELETE/TRUNCATE); I2 reviews append-only, decision columns immutable; I3 data-quality columns updatable by the runtime role; I4 audit_log append-only |
| `privileges.db-spec.ts` | runtime role `complaints` | P1 reference tables read-only; P2 no UPDATE/DELETE on predictions, no DELETE on reviews, no UPDATE of decision; P3 no TRUNCATE, trigger disabling, DROP or CREATE; P4 no access to `schema_migrations`; P5 happy path on every application table |
| `constraints.db-spec.ts` | runtime role | C1–C5 every CHECK, foreign key and unique constraint of the schema |

Planned for later steps: e2e tests for the complaint → prediction → review
flow once the backend modules exist (step 3).
