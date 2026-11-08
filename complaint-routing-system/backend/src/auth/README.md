# auth module (roadmap step 4)

Login, bearer tokens, password change and the login rate limit. Complainants
need no account. Department admins and reviewers are created by the super
administrator only, for now (no self-registration); the first super administrator comes from
`npm run users:create-admin`, the office accounts from
`npm run users:create-department-accounts`, and `npm run users:reset-password`
sets a new password for any account.

| File | Purpose |
|---|---|
| `password.ts` | scrypt hashing with Node's crypto (F1): `scrypt$32768$8$1$<salt>$<hash>`, 16-byte salt, 64-byte key, 64 MiB maxmem; `verifyPassword` reads the parameters from the stored string, compares with `timingSafeEqual`, and returns false (never throws) for a malformed string |
| `password-policy.ts` | `checkPassword` (12 to 128 code points, not equal to the username; no composition rules), `checkUsername` (`^[a-z0-9._-]{3,64}$`), `checkDisplayName` (1 to 100 code points, not blank) |
| `token.service.ts` | HS256 JWTs signed with `JWT_SECRET` (`AUTH_SECRET` provider), issuer `complaint-routing-backend`, claims `sub`/`iat`/`exp`, 8 hours (`ACCESS_TOKEN_TTL_SECONDS = 28800`); secret, algorithm and issuer passed explicitly on every call; `verify` throws 401 `invalid or expired token` |
| `jwt-secret.ts` | `assertJwtSecret`: `main.ts` refuses to start when `JWT_SECRET` is empty, the `.env.example` placeholder, or shorter than 32 characters (not checked at module construction, so `openapi:export` and the tests build the app without a production secret) |
| `login-limiter.ts` | in-memory, per username: 5 failures within 15 minutes block further attempts with 429 until the window passes; a success clears the count; counts reset on restart (acceptable for one local process); injectable clock |
| `auth.service.ts` | `login`: every failure (unknown user, inactive, no password, wrong password) answers the same 401 `invalid username or password`; the reason goes only to the audit log (`auth.login_failed`); a dummy hash is verified for unknown users so timing matches. `changePassword`: wrong current password 400; new password through the policy; `user.password_changed` audited |
| `auth.controller.ts` | `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/password` (204) |

Endpoints and the access matrix are listed in `complaint-routing-system/README.md`.

Known limitation (F2): logout is client-side, and a password change does not
revoke tokens already issued; they expire within 8 hours. Deactivating a user
or changing their role applies at once because the guard re-reads the user on
every request. Changing `JWT_SECRET` signs everyone out.

No password, hash or secret is ever returned, logged or audited.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
