# migrations

Plain SQL, applied in ascending order by the runner in
`backend/src/database/` (`npm run db:migrate`), each file in its own
transaction, recorded in `schema_migrations` with a SHA-256 checksum.

Rules:

- **Naming:** `NNN_description.sql`, three digits, lowercase letters, digits
  and underscores (`^\d{3}_[a-z0-9_]+\.sql$`). Numbers are unique; the runner
  rejects duplicates and any other name. Non-`.sql` files are ignored.
- **Never edit an applied file.** The runner compares checksums and refuses
  every command while an applied file differs from disk or is missing. Add a
  new numbered file instead.
- **No transaction statements** (`BEGIN`, `COMMIT`, `ROLLBACK`) inside a
  file; the runner provides the transaction and rolls the file back on error.
- **Every new table needs explicit grants for the runtime role `complaints`**
  (the owner role owns the table; the runtime role gets nothing by default).
  Follow the pattern at the end of `001_initial_schema.sql`, and keep
  predictions/reviews/audit_log semantics: no DELETE or TRUNCATE for the
  runtime role, UPDATE only where the record rules allow it.
- Column names for tables mirrored from `src/feedback/schema.py` stay
  identical to the oracle.

Files so far: `001_initial_schema.sql` (roadmap step 2), `002_user_credentials.sql`
(step 4), `003_dataset_manifest_hash.sql` (step 6 follow-up: the manifest's
SHA-256; a PostgreSQL-only column, the reference does not hash manifests).
