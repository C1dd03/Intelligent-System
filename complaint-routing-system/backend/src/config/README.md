# config

`configuration.ts` — typed environment configuration loaded by
`@nestjs/config` from `backend/.env` (template: `backend/.env.example`):
`PORT`, `BACKEND_HOST`, `FRONTEND_ORIGIN`, `ML_SERVICE_URL`, `DATABASE_HOST`,
`DATABASE_PORT`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_NAME`
(or `DATABASE_URL`), `JWT_SECRET`. Defaults are localhost development values;
`describeConfig` gives a loggable view without secrets. `JWT_SECRET` signs the
bearer tokens (step 4): `main.ts` refuses to start when it is missing, the
`.env.example` placeholder, or shorter than 32 characters
(`src/auth/jwt-secret.ts`).
`configuration.spec.ts` covers the defaults, overrides and URL building.

The confidence threshold is NOT a backend setting: it is reported by the ML
service from the model metadata.
