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
SHA-256; a PostgreSQL-only column, the reference does not hash manifests),
`004_reviewer_departments.sql` (department-scoped review: `users.department_name`,
reviewers only), `005_complaint_location.sql` (the optional complaint location:
`location_lat`, `location_lng`, `location_source` gps/map_pin,
`location_accuracy_m` for GPS only, `location_label`, with range and
completeness CHECKs; and `submission_key`, unique, for safe retries; the
location is never sent to the model and not exported), `006_superadmin_role.sql`
(the `superadmin` role in `users_role_check`), `007_office_workflow.sql` (the
office decisions `forwarded` and `rejected` in `reviews.decision`; a category
exactly for confirmed/corrected; a required reason for rejected),
`008_department_admin.sql` (the `department_admin` role: an office may carry
on reviewers and department admins, `users_department_office_staff_only`, and a
department admin always has one, `users_department_admin_has_office`).

Applying 005 to 008 to an existing database changes no row: the new
columns are NULL for every existing complaint, existing roles stay valid, and
every existing review and account satisfies the new CHECKs. Run `npm run db:status` to see
what is pending, then `npm run db:migrate`.
