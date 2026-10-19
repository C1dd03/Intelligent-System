# users module (step 4, offices in step 6b, super administrator in migration 006, office workflow)

Three kinds of users:

| User | Role | Account |
|---|---|---|
| Complainant | none | no account: anyone submits a complaint without signing in |
| Office admin | `reviewer`, with an office (`department_name`) | created by the super administrator; monitors and decides, never submits |
| Super administrator | `superadmin` | created and reset with the command-line tool only; monitors, never submits |

Only the public submits: `POST /api/complaints` refuses every signed-in
account with 403.

The roles `admin` (the retired administrator) and `submitter` (public-user
accounts, no longer needed) belong to older accounts only: no account receives
them any more (400 `the administrator role is retired: ...` / `public users do
not need accounts: ...`), and they reach no staff route. The super
administrator can rename, reset, deactivate or turn such accounts into office
admins (with an office).

Users are never deleted, because reviews, blind assignments and audit rows
reference them: deactivate instead. Nobody can change their own role or
deactivate themselves.

**Who manages whom (`account-rules.ts`).** Only the super administrator
manages accounts (`GET/POST/PATCH /api/users`, password reset), and the only
role it gives is office admin. Superadmin accounts are created and changed only
with the command-line tool: no API call can grant, remove or modify the highest
role, not even a superadmin's (403 `super administrator accounts are created
and changed with the command-line tool only`). Everyone may change their own
display name and reset their own password. `ActorGuard` checks exact roles
(`roleSatisfies`): office admins reach the complaint, history, dashboard and
decision routes; the super administrator reaches the complaint (read), history,
dashboard, data-quality, dataset, user and audit routes, never the decision route.

**Offices (migrations 004, 007).** An office admin carries `department_name`,
one of the seeded departments; a new office admin needs one (400 `an office
admin belongs to an office: department_name is required`), so does an account
turned into one, and it cannot be cleared. Other roles never carry one: the
database CHECK refuses it, the service answers 400 `department_name applies to
reviewers only`, and changing an office admin to another role clears it in the
same write. The fallback "Needs Manual Review" is a valid office: it receives
what the model could not route and forwards it. Office admins without an office
exist only from before offices were required; they see every office.

| File | Purpose |
|---|---|
| `users.repository.ts` | `findById` (used by `ActorGuard` on every request; never the hash), `findByUsername` (login only; includes `password_hash` and `is_active`), `list`, `viewById`, `create`, `update`, `setPasswordHash`; all SQL parameterised |
| `users.service.ts` | the super administrator's operations with the policy checks, 409 on a duplicate username, the self-protection rule, the office rule, and one audit row per write (`user.created` `{ role, department_name }`, `user.updated` `{ changed, role?, is_active?, department_name? }`, `user.password_reset`) |
| `users.controller.ts` | super administrator only: `GET /api/users` (`has_password`, never the hash), `POST /api/users` (an office admin with `department_name`), `PATCH /api/users/:id`, `POST /api/users/:id/password` (204) |
| `account-rules.ts` | `managedRoles` (existing accounts an actor may change), `grantableRoles` (office admin only), `assertCanManage`, `roleSatisfies` (exact roles for the guard); pure, unit-tested |
| `create-admin.cli.ts` | `npm run users:create-admin -- --username <name> --display-name "<name>" [--role superadmin]`: connects as the runtime role from `backend/.env`, creates an active super administrator with a generated 20-character password, audits `user.created` (actor null, `via: cli`, the role), prints the password once; an existing username exits 1 without changes; `--role admin` is refused (retired). `createAdmin()` is exported for the database tests |
| `reset-password.cli.ts` | `npm run users:reset-password -- --username <name>`: for a lost password, sets a new generated 20-character password for an existing account (the only way for a superadmin account), audits `user.password_reset` (actor null, `via: cli`), prints the password once; an unknown username exits 1 without changes. Runtime role from `backend/.env`. `resetPassword()` is exported for the database tests |
| `create-department-reviewers.cli.ts` | `npm run users:create-department-reviewers`: for every seeded department without a scoped reviewer, creates one (username = local part of the department's contact e-mail, display name = the department, generated password printed once, audited `user.created` with `department_name`); departments that already have one, or whose username is taken, are skipped and reported. Re-running changes nothing. `createDepartmentReviewers()` is exported for the database tests |

The reviewer identity recorded on every decision is `reviews.reviewer_id`,
always the token's user (the request body cannot supply it).

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
