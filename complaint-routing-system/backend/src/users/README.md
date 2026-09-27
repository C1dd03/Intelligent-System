# users module (roadmap step 4)

Accounts and roles (`submitter`, `reviewer`, `admin`). Users are never deleted,
because reviews, blind assignments and audit rows reference them: deactivate
instead. An admin cannot change their own role or deactivate themselves, so at
least one active admin always remains.

| File | Purpose |
|---|---|
| `users.repository.ts` | `findById` (used by `ActorGuard` on every request; never the hash), `findByUsername` (login only; includes `password_hash` and `is_active`), `list`, `viewById`, `create`, `update`, `setPasswordHash`; all SQL parameterised |
| `users.service.ts` | admin operations with the policy checks, 409 on a duplicate username, the self-protection rule, and one audit row per write (`user.created` `{ role }`, `user.updated` `{ changed, role?, is_active? }`, `user.password_reset`) |
| `users.controller.ts` | admin only: `GET /api/users` (`has_password`, never the hash), `POST /api/users`, `PATCH /api/users/:id`, `POST /api/users/:id/password` (204) |
| `create-admin.cli.ts` | `npm run users:create-admin -- --username <name> --display-name "<name>"`: connects as the runtime role from `backend/.env`, creates an active admin with a generated 20-character password, audits `user.created` (actor null, `via: cli`), prints the password once; an existing username exits 1 without changes. `createAdmin()` is exported for the database tests |

The reviewer identity recorded on every decision is `reviews.reviewer_id`,
always the token's user (the request body cannot supply it).

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
