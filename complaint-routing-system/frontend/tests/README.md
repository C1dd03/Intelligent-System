# frontend tests

```
npm test               # Vitest (environment nuxt + happy-dom); the API is always mocked
npm run typecheck      # nuxt typecheck (vue-tsc)
npm run types:check    # types/api.d.ts matches contracts/openapi/backend.openapi.json
```

No frontend test calls the backend, the ML service or the database:
`tests/helpers.ts` stubs `$fetch`.

| Spec | Cases |
|---|---|
| `utils.spec.ts` | T1 code points, 5000/5001, blank detection; T2 every confidence type, null confidence, decision margin never a %; T3 string, array and network errors |
| `auth.spec.ts` | T4 store: login persists to sessionStorage, logout clears, expiry, restore with a failing /auth/me; T5 useApi: Authorization only when logged in, 401 logs out and redirects with reason=expired, 401 on /auth/login does not; T6 middleware: anonymous redirect, submitter 403, reviewer 403 on /admin, public allowed |
| `review-components.spec.ts` | T7 SuggestionPanel (labels, chip and reason, threshold from `threshold_used`, null category, blind); T8 DecisionForm (confirm, correct with the excluded category and "Will go to", refer, blind, never `reviewer_id`) |
| `pages.spec.ts` | T9 submit page (disabled states, exact text, receipt without suggestion, 400 messages, prediction_error still a receipt); T10 admin users (rules, own controls disabled, 409 message); T11 dashboard (null override rate, no accuracy wording) |
| `boundary.spec.ts` | T12 no source references `:8000`, `ML_SERVICE`, `DATABASE_` or `postgres` |
