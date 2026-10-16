# geocoding module

Address lookup for the complaint map, proxied so the browser talks to the
backend only (map tiles excepted). Public, like complaint submission. Nothing
here stores anything.

| Endpoint | Behaviour |
|---|---|
| `GET /api/geocode/search?q=...&lat=&lng=` | places matching `q` (3 to 200 characters), at most 5, biased towards (`lat`, `lng`) when given: `[{ label, latitude, longitude }]` |
| `GET /api/geocode/reverse?lat=&lng=` | the approximate address of a point: `{ label }`, `label` null when none is known |

Errors: 400 for invalid input (checked before any lookup); 503 `address lookup
is not configured on this server` when `GEOCODER_URL=off`; 502 `address lookup
failed; the selected coordinates are kept` when the service fails or answers
nonsense; 429 when the queue is full or the service rate-limits. The form
treats every failure as "no address": the chosen coordinates are kept and
still submitted.

**Usage policy.** The default upstream is OpenStreetMap Nominatim
(`GEOCODER_URL`, see `backend/.env.example`). Its policy allows at most one
request per second, requires an identifying User-Agent (`GEOCODER_USER_AGENT`,
with a contact address) and forbids bulk use and autocomplete. Hence:
upstream calls run one at a time, at least 1.1 s apart; a request that would
wait more than 8 s is refused (429); answers are cached for 24 hours (500
entries); identical questions in flight share one call; the frontend searches
only when the person presses Search, never while typing. Results are
© OpenStreetMap contributors (ODbL); the map shows the attribution. For
production volumes, point `GEOCODER_URL` at your own Nominatim or a provider
with the same API.

| File | Purpose |
|---|---|
| `geocoding.service.ts` | validation, the throttled single lane, cache, error mapping (`GEOCODER_SETTINGS` holds the URL and User-Agent; `now()` is injectable for tests) |
| `geocoding.controller.ts` | the two endpoints and their OpenAPI description |
| `geocoding.module.ts` | settings from `configuration().geocoder` |

The tests never reach the public service: unit tests stub `fetch`, the HTTP
tests run with lookups off or against a local stub (`test/api/location.db-spec.ts`).
