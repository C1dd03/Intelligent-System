# backend tests

Two suites:

| Command | Config | Files | Needs |
|---|---|---|---|
| `npm test` | `package.json` (`rootDir: src`) | `src/**/*.spec.ts` | nothing |
| `npm run test:db` | `test/jest-db.config.json` | `test/database/*.db-spec.ts`, `test/api/*.db-spec.ts` | a running PostgreSQL, `backend/.env`, `database/local_setup.sql` applied |

## Unit tests (`npm test`, no database, no ML service)

| Spec | Proves |
|---|---|
| `config/configuration.spec.ts` | environment defaults and overrides |
| `database/migrator.spec.ts`, `database/migration-config.spec.ts` | runner units (step 2) |
| `ml/prediction-contract.spec.ts` | U1: the ML response validator accepts a valid body and rejects each defect; its field lists equal `contracts/prediction-record.schema.json` |
| `ml/ml-client.spec.ts` | U2: against an in-process HTTP server — valid 200; 500, closed port and timeout are `unavailable`; 422 is `rejected` with the detail; non-JSON or invalid body is `invalid_response`; the request body is exactly `{"text": ...}` |
| `reviews/decide-review.spec.ts` | U3: every rule of `store.add_review` with the oracle messages, including the low-confidence confirm and the null-category cases |
| `predictions/consistency.spec.ts` | U4: the three expected-department branches, `model_input_text` mismatch, unknown category; `route()` semantics |
| `common/text.spec.ts` | U5: blank text rejected; 5000 code points accepted, 5001 rejected; 5000 emoji accepted |
| `auth/password.spec.ts` | step 4 U1: scrypt hash verifies, wrong password fails, random salt, format, malformed strings verify false |
| `auth/token.service.spec.ts` | step 4 U2: round trip; expired, foreign secret, wrong issuer, `alg: none`, HS512 and garbage rejected |
| `auth/auth-rules.spec.ts` | step 4 U3 `assertJwtSecret`, U4 login limiter (5 failures, 15-minute window, reset, per username), U5 password policy and username rules |

## Database and HTTP tests (`npm run test:db`)

`npm run test:db` **wipes and rebuilds** the database named by
`DATABASE_TEST_NAME` (default `complaints_test`) in `beforeAll` of every spec
(`test/database/support.ts::resetTestDatabase`). It refuses a name that does
not end in `_test` or equals `DATABASE_NAME`, and it fails, never skips, when
the database is unreachable.

`test/database/*.db-spec.ts` (step 2): migration ledger, seeds, immutability
triggers, privileges, constraints; `credentials.db-spec.ts` (step 4, B13):
migration 002 columns, the runtime role's column-level UPDATE grant, denied
DELETE/TRUNCATE and the scrypt CHECK.

`test/api/*.db-spec.ts` (steps 3-4) run the real Nest application
(`test/api/app.ts`: `AppModule` with the pool pointed at the test database as
the runtime role, the ML base URL pointed at `test/api/ml-stub.ts`, an
in-process ML server whose answers each test programs and which records every
request, and `AUTH_SECRET` replaced by a fixed test secret). Callers
authenticate with `Authorization: Bearer <token>`; `createLoginUser` makes a
user with a known password and `t.bearer(userId)` signs a token:

| Spec | Cases |
|---|---|
| `complaints.db-spec.ts` | A1 stored exactly as typed; A2 prediction equals the stub response, stub received `{"text"}`; A3 invalid submissions store nothing and reach no model; A10 low-confidence stored and confirmed through the table; A11 null-category stored, confirm refused, refer succeeds; A13 ML unavailable (500, dropped connection, timeout, closed port) → 201 without prediction, review 409, retry 201 then 409, submitter 403; A14 rejected ML answers (department, `model_input_text`, unknown category, contract) store nothing and retry 502; A15 ids, list validation, filters; A17 audit rows and no text in details; A19 `current_user` is the runtime role |
| `reviews.db-spec.ts` | A4 confirmed; A5 corrected routes through the table (+ audit row); A6 prediction preserved after correction; A7 referred; A8 invalid decisions with oracle messages, 401/403, no row inserted; A9 second review appended, PUT/PATCH/DELETE 404; A12 blind assignment withholds and records `suggestion_shown` |
| `service.db-spec.ts` | A16 categories and departments equal `routing.snapshot.json`; A18 health and readiness (manifest match, mismatch 503, ML down 503); A20 the full flow over HTTP |
| `auth.db-spec.ts` | B1 login and `/api/auth/me`; B2 identical 401 for every failure with audit reasons; B3 rate limit 429; B4 `X-Actor-Id` grants nothing; B5 expired/tampered/foreign tokens, deactivation and demotion apply at once; B6 the access matrix for anonymous, submitter, reviewer, admin; B7 anonymous vs authenticated submission; B8 `reveal=1` admin-only; B9 `reviewer_id` is the token user; B11 password change; B14 CORS preflight allows `Authorization` |
| `users.db-spec.ts` | B10 admin user management (create, validate, list, update, self-protection, reset, 403 for non-admins, audit without secrets); B12 `createAdmin` |
