# openapi

- `ml-service.openapi.json` — the internal API of the Python ML service
  (`GET /health`, `GET /model`, `POST /predict`), generated from the FastAPI
  application by `scripts/export_ml_openapi.py` (`--check` fails when the
  file is stale). The `/predict` response body follows
  `../prediction-record.schema.json`.
- `backend.yaml` — the public API served by the NestJS backend; written in the
  backend step (generated from controllers or authored here and validated
  against them). Not present yet.
