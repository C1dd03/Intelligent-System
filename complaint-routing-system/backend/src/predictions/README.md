# predictions module

ML predictions as IMMUTABLE records: model name and version, artifact hash,
threshold used, model input and normalised text, predicted category,
confidence and its type, needs-manual-review flag and reason, predicted
department, latency.

| File | Purpose |
|---|---|
| `predictions.repository.ts` | `insert(client, complaintId, mlPrediction)` stores every contract field as the ML service returned it (`predicted_at_utc` takes the database default); `latestFor` (`ORDER BY predicted_at_utc DESC, prediction_id DESC`); `listFor` (ascending). No update or delete method |
| `consistency.ts` | decision E3 as a pure function: `findInconsistency(prediction, rawText, table)` rejects a `model_input_text` that differs from the stored text, an unknown category, or a department that differs from the expected one |

The database also rejects UPDATE/DELETE/TRUNCATE by trigger and the runtime
role has no such privilege.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
