# openapi

- `ml-service.openapi.json` — the internal API of the Python ML service
  (`GET /health`, `GET /model`, `POST /predict`), generated from the FastAPI
  application by `scripts/export_ml_openapi.py` (`--check` fails when the
  file is stale). The `/predict` response body follows
  `../prediction-record.schema.json`.
- `backend.openapi.json` — the public API served by the NestJS backend
  (`/api/health`, `/api/ready`, `/api/categories`, `/api/departments`,
  `/api/auth/login`, `/api/auth/me`, `/api/auth/password`, `/api/complaints`,
  `/api/complaints/{id}`, `/api/complaints/{id}/prediction`,
  `/api/complaints/{id}/reviews`, `/api/users`, `/api/users/{id}`,
  `/api/users/{id}/password`), generated from the controllers with
  `@nestjs/swagger` and explicit `@ApiProperty` decorators by
  `backend/src/openapi/export.ts`: `npm run openapi:export` writes it,
  `npm run openapi:check` exits 1 when it is stale. Generating it never
  connects to the database or the ML service. Authentication is declared as
  a bearer security scheme (JWT from `POST /api/auth/login`); protected
  routes carry it, `POST /api/complaints` notes that the token is optional.
  Swagger UI is not served.
