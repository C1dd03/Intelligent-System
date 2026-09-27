# openapi

Structure phase: empty on purpose.

- `backend.yaml` — the public API served by the NestJS backend (written in the backend step; generated from controllers or authored here and validated against them).
- `ml-service.yaml` — the internal API of the Python ML service (`GET /health`, `POST /predict`), written in the ML-service step. The response body is `../prediction-record.schema.json`.
