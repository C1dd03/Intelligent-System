# users module (roadmap step 4, department scope in step 6b, superadmin in migration 006)

Accounts and roles (`submitter` = public user, `reviewer` = department
reviewer, `admin`, `superadmin`). Users are never deleted, because reviews,
blind assignments and audit rows reference them: deactivate instead. Nobody
can change their own role or deactivate themselves, so at least one active
administrator always remains.

**Who manages whom (`account-rules.ts`).** Admins create and change submitter
and reviewer accounts. Superadmins also create and change admin accounts.
Superadmin accounts are created and changed only with the command-line tool
(`--role superadmin`): no API call can grant, remove or modify the highest
role, not even a superadmin's (403 `super administrator accounts are created
and changed with the command-line tool only`). An admin touching an admin
account gets 403 `administrators manage submitter and reviewer accounts only;
...`. Everyone may change their own display name and reset their own password.
`ActorGuard` lets a superadmin through every route open to admins (oversight:
complaints, history, dashboard, datasets, user management) and through the
superadmin-only `GET /api/audit`; routes that name only `reviewer` (recording a
review decision) admit reviewers only.

**Department scope (migration 004).** A reviewer may carry `department_name`,
one of the seeded departments. Such a reviewer sees and decides only the
complaints routed to that department (see `complaints/README.md`); a reviewer
without one sees every department. Admins and submitters never carry a
department: the database CHECK refuses it, the service answers 400
`department_name applies to reviewers only`, and changing a scoped reviewer
to another role clears the department in the same write. The fallback
department "Needs Manual Review" is a valid scope: its reviewer triages what
the model could not route. Admins do not record decisions.

| File | Purpose |
|---|---|
| `users.repository.ts` | `findById` (used by `ActorGuard` on every request; never the hash), `findByUsername` (login only; includes `password_hash` and `is_active`), `list`, `viewById`, `create`, `update`, `setPasswordHash`; all SQL parameterised |
| `users.service.ts` | admin operations with the policy checks, 409 on a duplicate username, the self-protection rule, and one audit row per write (`user.created` `{ role }`, `user.updated` `{ changed, role?, is_active? }`, `user.password_reset`) |
| `users.controller.ts` | admin only: `GET /api/users` (`has_password`, never the hash), `POST /api/users` (optional `department_name`), `PATCH /api/users/:id` (`department_name`: a name or null), `POST /api/users/:id/password` (204) |
| `account-rules.ts` | `managedRoles`, `assertCanManage`, `roleSatisfies` (the guard's role hierarchy), `isAdministrator`; pure, unit-tested |
| `create-admin.cli.ts` | `npm run users:create-admin -- --username <name> --display-name "<name>" [--role superadmin]`: connects as the runtime role from `backend/.env`, creates an active admin (or superadmin) with a generated 20-character password, audits `user.created` (actor null, `via: cli`, the role), prints the password once; an existing username exits 1 without changes. `createAdmin()` is exported for the database tests |
| `create-department-reviewers.cli.ts` | `npm run users:create-department-reviewers`: for every seeded department without a scoped reviewer, creates one (username = local part of the department's contact e-mail, display name = the department, generated password printed once, audited `user.created` with `department_name`); departments that already have one, or whose username is taken, are skipped and reported. Re-running changes nothing. `createDepartmentReviewers()` is exported for the database tests |

The reviewer identity recorded on every decision is `reviews.reviewer_id`,
always the token's user (the request body cannot supply it).

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
