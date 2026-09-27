# ADR 0003 — Database migration tool

**Status:** Accepted (2026-09-27) — option 1, plain SQL migrations; may be revisited before the database step if the owner prefers TypeORM

## Context

`database/migrations/` is empty. The first migration must create `users`,
`complaints`, `predictions` (immutable: no UPDATE/DELETE), `reviews`
(append-only; decision columns immutable), `categories`, `departments`,
`category_routing`, `blind_assignments`, `dataset_versions`,
`dataset_members`, `audit_log`, and load `database/seeds/*.sql`.

## Options

1. **Plain SQL migrations** run by a small runner (or `node-pg-migrate` in
   SQL mode): triggers and constraints written exactly as intended; no ORM
   abstraction hiding them.
2. **TypeORM migrations** integrated with NestJS entities: convenient
   repositories; triggers still need raw SQL.
3. **Prisma**: good typing; triggers and immutability rules need raw SQL
   migrations and Prisma's client would need guarding against updates.

## Decision

Option 1: numbered plain-SQL migration files under `database/migrations/`
applied by a small runner (or `node-pg-migrate` in SQL mode), so that the
immutability triggers and constraints are visible as SQL and reviewable in a
diff. The backend uses a lightweight query layer rather than an ORM that
could bypass them.

## Consequences

Whatever the tool, a test must prove that `UPDATE`/`DELETE` on `predictions`
and `UPDATE` of decision columns on `reviews` fail, and that the seeds equal
`src/routing.py` (`scripts/generate_seeds.py --check`).

## Implementation note (2026-09-27, roadmap step 2)

The runner is a small TypeScript program in `backend/src/database/` using the
`pg` package: `NNN_description.sql` files applied in order, one transaction
each, recorded in `schema_migrations` with a CRLF-insensitive SHA-256
checksum; any applied file that changed or disappeared blocks every command.
Seeds run in one transaction after all migrations. A two-role model is in
place: `complaints_owner` owns the tables and is used only by the runner and
the database tests; the runtime role `complaints` has least privilege
(SELECT/INSERT on application tables, UPDATE of the three data-quality
columns of `reviews`, SELECT on reference tables, nothing on
`schema_migrations`). The tests required above are `backend/test/database/
immutability.db-spec.ts`, `privileges.db-spec.ts` and `seeds.db-spec.ts`
(`npm run test:db`).
