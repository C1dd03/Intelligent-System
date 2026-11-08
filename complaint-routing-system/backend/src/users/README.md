# users module (step 4, offices in step 6b, super administrator in migration 006, office workflow, department admins in migration 008)

The kinds of users. Each office works with one department account, its
department admin, which has the reviewer's permissions too; separate reviewer
accounts are optional. Permissions come from `role` and `department_name`,
never from the username:

| User | Role | Account |
|---|---|---|
| Complainant | none | no account: anyone submits a complaint without signing in |
| Department admin (the office's only account) | `department_admin`, always with an office | created by the super administrator (or `users:create-department-accounts`); decides like a reviewer, sees its own office's dashboard figures, and renames, resets and deactivates the office's existing reviewers; never submits |
| Reviewer (optional; none at present) | `reviewer`, with an office (`department_name`) | created and reactivated by the super administrator only (for now); monitors and decides, never submits |
| Super administrator | `superadmin` | created and reset with the command-line tool only; monitors, never submits |

Only the public submits: `POST /api/complaints` refuses every signed-in
account with 403.

The roles `admin` (the retired administrator) and `submitter` (public-user
accounts, no longer needed) belong to older accounts only: no account receives
them any more (400 `the administrator role is retired: ...` / `public users do
not need accounts: ...`), and they reach no staff route. The super
administrator can rename, reset, deactivate or turn such accounts into
reviewers or department admins (with an office).

Users are never deleted, because reviews, blind assignments and audit rows
reference them: deactivate instead. Nobody can change their own role or
deactivate themselves.

**Who manages whom (`account-rules.ts`).** The super administrator manages
every account but superadmin ones (`GET/POST/PATCH /api/users`, password
reset) and gives the roles department admin and reviewer; for now only it
creates accounts (`POST /api/users` is `superadmin`-only at the guard) and
reactivates them (`assertCanChangeActive`: 403 `accounts are created and
reactivated by the super administrator only`). A department admin lists the
accounts of their own office and renames, deactivates and resets the office's
existing reviewers only: never another office's account (also not by moving
one there), another department admin, or a role above reviewer (403 `a
department admin manages the reviewers of their own office only`). Letting
department admins create reviewers again later means changing
`grantableRoles`, `assertCanCreate` / `assertCanChangeActive` and the create
route's `@RequireActor`.
Superadmin accounts are created and changed only with the command-line tool:
no API call can grant, remove or modify the highest role, not even a
superadmin's (403 `super administrator accounts are created and changed with
the command-line tool only`). Everyone may change their own display name and
reset their own password. `ActorGuard` checks exact roles (`roleSatisfies`):
reviewers and department admins reach the complaint, history, dashboard and
decision routes (department admins also the user routes, scoped as above);
the super administrator reaches the complaint (read), history, dashboard,
data-quality, dataset, user and audit routes, never the decision route.

**Offices (migrations 004, 007, 008).** Reviewers and department admins
(office staff, `OFFICE_ROLES` / `isOfficeRole`) carry `department_name`, one
of the seeded departments; a new account needs one (400 `reviewers and
department admins belong to an office: department_name is required`), so does
an account turned into office staff, and it cannot be cleared. A department
admin always has one (CHECK `users_department_admin_has_office`). Other roles
never carry one: the database CHECK `users_department_office_staff_only`
refuses it, the service answers 400 `department_name applies to reviewers and
department admins only`, and changing office staff to another role clears it
in the same write. The fallback "Needs Manual Review" is a valid office: it
receives what the model could not route and forwards it. Reviewers without an
office exist only from before offices were required; they see every office.

| File | Purpose |
|---|---|
| `users.repository.ts` | `findById` (used by `ActorGuard` on every request; never the hash), `findByUsername` (login only; includes `password_hash` and `is_active`), `list`, `listByDepartment` (a department admin's view), `viewById`, `create`, `update`, `setPasswordHash`; all SQL parameterised. `ROLES`, `OFFICE_ROLES`, `isOfficeRole` |
| `users.service.ts` | the account operations with the policy checks, 409 on a duplicate username, the self-protection rule, the office rule, and one audit row per write (`user.created` `{ role, department_name }`, `user.updated` `{ changed, role?, is_active?, department_name? }`, `user.password_reset`), the actor recorded |
| `users.controller.ts` | super administrator and department admin: `GET /api/users` (`has_password`, never the hash; a department admin's own office only), `POST /api/users` (a department admin or reviewer with `department_name`), `PATCH /api/users/:id`, `POST /api/users/:id/password` (204) |
| `account-rules.ts` | `managedRoles` (existing accounts an actor may change), `grantableRoles` (department admin and reviewer for the super administrator, reviewer for a department admin), `assertCanManage` (roles and offices), `roleSatisfies` (exact roles for the guard); pure, unit-tested |
| `create-admin.cli.ts` | `npm run users:create-admin -- --username <name> --display-name "<name>" [--role superadmin]`: connects as the runtime role from `backend/.env`, creates an active super administrator with a generated 20-character password, audits `user.created` (actor null, `via: cli`, the role), prints the password once; an existing username exits 1 without changes; `--role admin` is refused (retired). `createAdmin()` is exported for the database tests |
| `reset-password.cli.ts` | `npm run users:reset-password -- --username <name>`: for a lost password, sets a new generated 20-character password for an existing account (the only way for a superadmin account), audits `user.password_reset` (actor null, `via: cli`), prints the password once; an unknown username exits 1 without changes. Runtime role from `backend/.env`. `resetPassword()` is exported for the database tests |
| `deactivate-users.cli.ts` | `npm run users:deactivate -- --username <name> [--username <name> ...] [--apply]`: for consolidating accounts. Without `--apply` a dry run: the plan (username, role, office, decisions, `deactivate` / `already_inactive`), nothing changed. Every name must exist, appear once and not be a super administrator, or the run stops before any change. With `--apply` one transaction sets `is_active = false` on the named active accounts only, each audited `user.updated` `{ changed: ['is_active'], is_active: false, via: 'cli' }` (actor null); nothing is deleted, ids, hashes and history stay; the sessions stop at once. Runtime role from `backend/.env`. `planDeactivation()` / `deactivateUsers()` are exported for the database tests |
| `create-department-accounts.cli.ts` | `npm run users:create-department-accounts [-- --with-reviewers]`: for every seeded department, creates `<name>.admin` (department admin), and with `--with-reviewers` also `<name>.reviewer` (reviewer), `<name>` = the local part of the department's contact e-mail, display names "`<department>` admin" / "`<department>` reviewer", generated passwords printed once, audited `user.created` with the role and `department_name`; a username that already exists is skipped and reported (`exists`, or `username_taken` by another kind of account). Re-running creates only what is missing. `createDepartmentAccounts()` is exported for the database tests |

The reviewer identity recorded on every decision is `reviews.reviewer_id`,
always the token's user (the request body cannot supply it), whether a
reviewer or a department admin decided.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
