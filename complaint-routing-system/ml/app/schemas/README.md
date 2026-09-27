# schemas

`prediction.py` — pydantic models:

- `PredictRequest { text: str }` (extra fields forbidden; no threshold or category input exists)
- `PredictResponse` — the fields of `contracts/prediction-record.schema.json`
- `ModelInfo` — identity, both hashes, categories, `verified_against_manifest`
- `HealthResponse`
