# ml module

HTTP client for the internal Python ML service (`ML_SERVICE_URL`), roadmap step 3.

| File | Purpose |
|---|---|
| `ml-client.ts` | `MlClient.predict(text)`: `POST {ML_SERVICE_URL}/predict` with exactly `{"text": text}` using Node's built-in `fetch` and `AbortSignal.timeout` (10 s); returns a validated `MlPrediction` or throws `MlClientError` with `reason` `unavailable` (network, timeout, 5xx), `rejected` (4xx, e.g. 422 too long, with the service's `detail`) or `invalid_response` (non-JSON or contract failure). `health()`: `GET /health`, 3 s timeout |
| `prediction-contract.ts` | hand-written validator mirroring `contracts/prediction-record.schema.json` (`PREDICTION_FIELDS`, `PREDICTION_REQUIRED`, `predictionProblems`, `isMlPrediction`); a unit test asserts it cannot drift from the schema |
| `ml-client-error.ts` | the typed failure |
| `ml.module.ts` | provides `ML_BASE_URL` from configuration (overridden by the HTTP tests to point at a stub server) |

Never loads the model, never sends or overrides the threshold (it is reported
by the service and stored as `threshold_used`), never touches the database.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
