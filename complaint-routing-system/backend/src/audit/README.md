# audit module

`AuditService.record(client, entry)` inserts into the append-only `audit_log`
using the transaction client it is given, so the audit row commits or rolls back
with the write it describes.

| Action | Entity | Details |
|---|---|---|
| `complaint.submitted` | complaint | `{ channel }` |
| `prediction.recorded` | prediction | `{ complaint_id, model_version, predicted_category, needs_manual_review }` |
| `prediction.failed` | complaint | `{ reason, message }` |
| `review.recorded` | review | `{ complaint_id, prediction_id, decision, final_category, override }` |

`details` never contains `raw_text`, `normalized_text` or `model_input_text`
(the service refuses those keys). No update, delete or read endpoint in this
step; a read endpoint may come with the dashboard.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
