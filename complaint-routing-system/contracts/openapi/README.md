# openapi

- `ml-service.openapi.json` — the internal API of the Python ML service
  (`GET /health`, `GET /model`, `POST /predict`), generated from the FastAPI
  application by `scripts/export_ml_openapi.py` (`--check` fails when the
  file is stale). The `/predict` response body follows
  `../prediction-record.schema.json`.
- `backend.openapi.json` — the public API served by the NestJS backend
  (`/api/health`, `/api/ready`, `/api/categories`, `/api/departments`,
  `/api/complaints`, `/api/complaints/{id}`, `/api/complaints/{id}/prediction`,
  `/api/complaints/{id}/reviews`), generated from the controllers with
  `@nestjs/swagger` and explicit `@ApiProperty` decorators by
  `backend/src/openapi/export.ts`: `npm run openapi:export` writes it,
  `npm run openapi:check` exits 1 when it is stale. Generating it never
  connects to the database or the ML service. The `X-Actor-Id` header is
  declared on the routes that use it as a development identity placeholder
  until roadmap step 4. Swagger UI is not served.
