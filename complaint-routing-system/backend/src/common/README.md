# common

Cross-cutting pieces, no domain logic (roadmap step 3).

| File | Purpose |
|---|---|
| `errors.ts` | domain errors, one HTTP status each: `ValidationError` 400, `UnauthenticatedError` 401, `ForbiddenError` 403, `NotFoundError` 404, `ConflictError` 409, `TooManyRequestsError` 429, `MlRejectedError` 502, `MlUnavailableError` 503, `DatabaseUnavailableError` 503; `isDatabaseUnavailable` recognises PostgreSQL/socket connection codes |
| `domain-exception.filter.ts` | global filter: Nest's `{ statusCode, message, error }` body; `HttpException` passed through; ML client failures 503/502; database unreachable 503 without credentials; anything else 500 `internal error`, logged with name and code only |
| `actor.ts` | identity and access (steps 3-4): `ActorGuard` reads `Authorization: Bearer <token>`, verifies it with `TokenService`, re-reads the user from the database on every request, requires `is_active`, and enforces the roles a route declares; `@RequireActor(...roles)`, `@OptionalActor()`, `@CurrentActor()`; 401 `missing bearer token` / invalid token / unknown or inactive user, 403 for a disallowed role. The step 3 header `X-Actor-Id` grants nothing |
| `text.ts` | complaint text rule: non-blank string, at most `MAX_COMPLAINT_TEXT_CHARS = 5000` code points (= the ML service's `ML_MAX_TEXT_CHARS`), never trimmed |
| `paths.ts` | `findSystemRoot` / `manifestPath`: locate `complaint-routing-system/` and `ml/model/MODEL_MANIFEST.json` from `src/` or `dist/` |
| `rows.ts` | `serializeRow`: PostgreSQL timestamps to ISO-8601 strings |

Later: pagination helpers, request logging (if needed by the frontend step).
