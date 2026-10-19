# frontend tests

```
npm test               # Vitest (environment nuxt + happy-dom); the API is always mocked
npm run typecheck      # nuxt typecheck (vue-tsc)
npm run types:check    # types/api.d.ts matches contracts/openapi/backend.openapi.json
```

No frontend test calls the backend, the ML service or the database:
`tests/helpers.ts` stubs `$fetch`. No test asks for a real position or loads
map tiles: the browser's `navigator.geolocation` is replaced per test, and
`tests/leaflet-fake.ts` stands in for Leaflet (`vi.mock('leaflet', ...)`),
recording the map, tiles, marker and circle and letting a test click the map
or drag the marker.

| Spec | Cases |
|---|---|
| `utils.spec.ts` | T1 code points, 5000/5001, blank detection; T2 every confidence type, null confidence, decision margin never a %; T3 string, array and network errors, and a failed download's JSON error body read from a real Blob (non-JSON Blobs and non-Blob errors unchanged) |
| `auth.spec.ts` | T4 store: login persists to sessionStorage, logout clears, expiry, restore with a failing /auth/me; T5 useApi: Authorization only when logged in, 401 logs out and redirects with reason=expired, 401 on /auth/login does not; T6 middleware: anonymous redirect, submitter 403, reviewer 403 on /admin, public allowed |
| `departments.spec.ts` | T16 offices: the queue's scope line, a 403 explained, a complaint forwarded to the office (note shown, decided there) and one now with another office (no form), a rejected complaint with its reason, the super administrator read-only, the office required when creating an office admin and refused when cleared |
| `review-components.spec.ts` | T7 SuggestionPanel (labels, chip and reason, threshold from `threshold_used`, null category, blind); T8 DecisionForm (approve with the office's categories as confirmed / corrected, a suggestion of another office not preselected, forward with every other office and an optional note, reject only with a reason, the triage office forwards or rejects, an account without an office sees every category, never `reviewer_id`); T13 blind mode (the office's categories, Save label, `blind_label` payload, forward); Issue C (one click one emit, the repeat warning in the dialog) |
| `step6.spec.ts` | T14 review page (Issue C repeat warning and double-click guard, blind label shown as matched/differed never "Confirmed", the super administrator's blind assignment, reveal note, label quality and exclusion with required reason and "cannot be undone"); T15 admin Datasets tab (sample 1–500 and result, export criteria and summary, versions table, download with the bearer token and its 409 shown with the backend's message from a real Blob error body); T16 history chips |
| `pages.spec.ts` | T10 admin users (rules, own controls disabled, 409 message); T11 dashboard (null override rate, no accuracy wording; blind labels shown apart from decisions with the suggestion visible) |
| `submit-flow.spec.ts` | T9 the four-step submit page: a signed-in account sees a note instead of the form and sends nothing; text limits; GPS fix shown, confirmed with the looked-up address and accuracy, sent with a `submission_key`; GPS refused / unavailable / timed out explained with the pin offered; a moved GPS marker becomes a pin without accuracy; a coarse fix warns; place search only on request, through the backend, hidden when unavailable; a failed lookup keeps the coordinates; "not about a specific place" sends null; a retry repeats the key, a double submit sends one request, new content gets a new key; 400 messages; prediction_error still a receipt; the receipt never shows the suggestion |
| `location.spec.ts` | location helpers (ranges, configured centre, longitude wrap, formatting, the API body: accuracy for GPS only, label only when found; v4 keys without `randomUUID`); `useGeolocation` (the browser's fix, error codes, out-of-range and useless accuracy refused, insecure page and missing API without asking); `LocationMap` (configured centre, tiles and attribution, click, drag, keyboard centre pin, circle, read-only, removed on unmount); `LocationDetails` |
| `roles.spec.ts` | T18 role rules mirrored from the backend (exact roles; only the super administrator manages accounts and gives the office admin role); page access (office admins and the retired admin role refused admin pages); navigation per role (Submit only when signed out); the admin page offers "Office admin" only, keeps older administrator and public-user accounts editable, never other superadmin accounts; the queue's reference, location and office columns, the "Forwarded here" mark and the Rejected tab; the super administrator's read-only complaint with the location map; the audit page (filters, paging by `before_id`) |
| `a11y.spec.ts` | T17 every page declares a document title, `lang="en"`, the sign-in page has one h1 "Sign in" |
| `boundary.spec.ts` | T12 no source references `:8000`, `ML_SERVICE`, `DATABASE_` or `postgres` |
