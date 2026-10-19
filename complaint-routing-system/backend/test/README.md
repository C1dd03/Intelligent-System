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
| `datasets/duplicates.spec.ts` | step 6 U1: `textHash` and `duplicateGroups` equal `test/fixtures/duplicate-groups.json` (written by `scripts/export_duplicate_fixture.py` from the reference `src/feedback/dataset.py`) for every text; the threshold, chain and empty-text cases |
| `datasets/csv.spec.ts` | step 6 U2: quoting, null, `True`/`False`, header order, no BOM, `\n`; Python `json.dumps` formatting of `structured` |
| `reviews/resolve-blind-decision.spec.ts` | step 6 U3: every blind-labelling rule and message; `suggestion_shown` for a reviewer who revealed the suggestion (Issue B) |
| `config/configuration.spec.ts` (U4) | step 6: the `EXPORTS_DIR` default (`%LOCALAPPDATA%\ComplaintRouting\exports`, with a home-folder fallback, never inside the repository) and override; the geocoder default (Nominatim, identifying User-Agent), `GEOCODER_URL` / `GEOCODER_USER_AGENT` overrides, `off` |
| `complaints/location.spec.ts` | the location rules: ranges and bounds, 6-decimal and 0.1 m rounding, unknown fields, source, accuracy only with `gps`, label limits in characters; `sameLocation` |
| `users/account-rules.spec.ts` | exact roles for the guard (`roleSatisfies`: no hierarchy; the retired admin role reaches nothing) and who may manage whom (`assertCanManage`: only the super administrator, giving the office admin role only; older administrator and public-user accounts manageable; the roles admin and submitter never given: 400; superadmin accounts CLI only) |
| `reviews/office-actions.spec.ts` | the office decisions: forwarded (another known office, no category, optional note), rejected (required reason, no category, stays with the rejecting office), note limits; `assertOwnOffice` (approve with one's own office's categories only; accounts without an office not limited) |
| `geocoding/geocoding.service.spec.ts` | coordinate and query validation before any lookup; disabled → 503 without a call; the identifying User-Agent and parameters; well-formed results only (at most 5); 502 / 429 mapping; 24 h cache, failures not cached; identical questions share one call; calls at least 1.1 s apart and a queue over 8 s refused (fake timers, stubbed `fetch`: no public service) |

## Database and HTTP tests (`npm run test:db`)

`npm run test:db` **wipes and rebuilds** the database named by
`DATABASE_TEST_NAME` (default `complaints_test`) in `beforeAll` of every spec
(`test/database/support.ts::resetTestDatabase`). It refuses a name that does
not end in `_test` or equals `DATABASE_NAME`, and it fails, never skips, when
the database is unreachable.

`test/database/*.db-spec.ts` (step 2): migration ledger, seeds, immutability
triggers, privileges, constraints; `credentials.db-spec.ts` (step 4, B13):
migration 002 columns, the runtime role's column-level UPDATE grant, denied
DELETE/TRUNCATE and the scrypt CHECK; the migration ledger lists 001 to 006.

`test/api/*.db-spec.ts` (steps 3-6) run the real Nest application
(`test/api/app.ts`: `AppModule` with the pool pointed at the test database as
the runtime role, the ML base URL pointed at `test/api/ml-stub.ts`, an
in-process ML server whose answers each test programs and which records every
request, `AUTH_SECRET` replaced by a fixed test secret, and `EXPORTS_DIR_PATH`
pointed at a fresh temporary directory, removed again by `close()`, so no test
writes an export into the repository or leaves a folder behind; address
lookups are off, or point at a test's own stub, never the public service). Callers
authenticate with `Authorization: Bearer <token>`; `createLoginUser` makes a
user with a known password and `t.bearer(userId)` signs a token:

| Spec | Cases |
|---|---|
| `complaints.db-spec.ts` | A1 stored exactly as typed; A2 prediction equals the stub response, stub received `{"text"}`, the anonymous submission has a null actor, a signed-in submission is 403 and stores nothing; A3 invalid submissions store nothing and reach no model; A10 low-confidence stored and confirmed through the table; A11 null-category stored, confirm refused, refer succeeds; A13 ML unavailable (500, dropped connection, timeout, closed port) → 201 without prediction, review 409, retry 201 then 409, submitter 403; A14 rejected ML answers (department, `model_input_text`, unknown category, contract) store nothing and retry 502; A15 ids, list validation, filters; A17 audit rows and no text in details; A19 `current_user` is the runtime role |
| `reviews.db-spec.ts` | A4 confirmed; A5 corrected routes through the table (+ audit row); A6 prediction preserved after correction; A7 referred; A8 invalid decisions with oracle messages, 401/403, no row inserted; A9 second review appended, PUT/PATCH/DELETE 404; A12 blind assignment withholds and records `suggestion_shown` (step 6: the first review is a `blind_label`) |
| `blind.db-spec.ts` | step 6 E3 assign, `blind_label` → confirmed / corrected with `suggestion_shown` false, referred, confirmed/corrected refused, normal decisions after the first review; Issue B (a reviewer who never saw the suggestion stays blind after an admin reveal; an admin who revealed is recorded as having seen it and cannot blind-label; reveals audited only when something was withheld); E4 assignment rules, idempotence, 401/403; E5 random sample of eligible complaints only; no ML call |
| `datasets.db-spec.ts` | step 6 E1 the reference export scenario (v001, 3 rows, referred counted, duplicate groups, SHA-256, members, v002, listing); E2 `min_label_quality`, `blind_only`, latest review wins, prediction fields from the reviewed prediction; E6 label quality and one-way exclusion (400/403/404/409); E7 hash-checked download (403, 404, modified 409, deleted 409); E8 concurrent exports; E9 audit rows and no complaint text; E10 runtime role, no ML call; E11 the manifest is served only when it matches `manifest_sha256` (valid 200; modified, missing and pre-003 unverifiable 409), every failed check audited as `dataset.integrity_failed` without paths; E12 an export directory that cannot be created is a 503 naming no path and records nothing |
| `dashboard.db-spec.ts` | D1 empty; D2 latest review wins, exclusions; D3 per-category counts; D4 access; D5 no complaint text; D6 blind labels (matched / differed / referred) apart from decisions with the suggestion visible, a blind label followed by a visible review counted only as the latter, `decisions` = the sum of both |
| `service.db-spec.ts` | A16 categories and departments equal `routing.snapshot.json`; A18 health and readiness (manifest match, mismatch 503, ML down 503); A20 the full flow over HTTP |
| `auth.db-spec.ts` | B1 login and `/api/auth/me`; B2 identical 401 for every failure with audit reasons; B3 rate limit 429; B4 `X-Actor-Id` grants nothing; B5 expired/tampered/foreign tokens, deactivation and demotion apply at once; B6 the access matrix for anonymous, an old submitter account, office admin, the retired admin role and superadmin (complaints, decisions, dashboard, datasets, audit, users, the public geocode route); B7 only anonymous callers submit: every signed-in role 403 (nothing stored, the model not called), an invalid token 401; B8 `reveal=1` for the super administrator only; B9 `reviewer_id` is the token user; B11 password change; B14 CORS preflight allows `Authorization` |
| `users.db-spec.ts` | B10 the super administrator creates, validates, lists, updates and resets office admins (office required, the retired admin role refused), self rules, nobody else reaches the user API, audit without secrets; B12 `createAdmin` creates super administrators only; B13 superadmin accounts CLI-only, the retired admin role reaches nothing but such an account can be turned into an office admin; B15 complainants need no account (submitter never given; old submitter accounts manageable; anonymous submission works); B16 `resetPassword` (CLI) for any account, a superadmin included, audited `via: cli`; B14 `GET /api/audit` superadmin only, newest first, filters, exact paging by `before_id`, input validation, read-only, no secrets |
| `departments.db-spec.ts` | offices (migrations 004, 007): S1 schema rules; S2 scope by prediction and fallback, 403 outside, retry by the fallback office; S3 an office decides only its own complaints and approves with its own categories, the super administrator never decides, the triage office forwards; S6 forward → the receiving office's queue, only the current office decides, approve there, reject with a required reason, rejected kept and listed, dashboard count, exports without rejected complaints; S7 a forward keeps blind labelling; S4 the super administrator creates office admins with a required office, the retired admin role refused, an older admin account turned into an office admin; S5 the CLI creates one account per office |
| `location.db-spec.ts` | migrations 005/006 over HTTP: L1 a GPS fix stored (rounded), returned, never sent to the model, audited as its source only; L2 a pin with its label, and no location; L3 invalid locations 400 with nothing stored or sent; L4 the database CHECKs; L5 `submission_key` replay (one complaint, one ML call, one audit row), 409 for other content, racing requests store one; L6 the `referred` filter follows the latest decision; L7 scope tampering by URL and query; L8 a superadmin never records a decision; L9 exports contain no location; L10 lookups public, validated first, 503 when off; L11 lookups through a stub upstream (User-Agent, mapping, cache, 502) |
