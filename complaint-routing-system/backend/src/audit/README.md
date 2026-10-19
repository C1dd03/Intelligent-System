# audit module

`AuditService.record(client, entry)` inserts into the append-only `audit_log`
using the transaction client it is given, so the audit row commits or rolls back
with the write it describes.

| Action | Entity | Details |
|---|---|---|
| `complaint.submitted` | complaint | `{ channel, location_source }` (`gps`, `map_pin` or null; never the coordinates) |
| `prediction.recorded` | prediction | `{ complaint_id, model_version, predicted_category, needs_manual_review }` |
| `prediction.failed` | complaint | `{ reason, message }` |
| `review.recorded` | review | `{ complaint_id, prediction_id, decision, requested_decision, suggestion_shown, final_category, final_department, override }` (decision also forwarded / rejected; never the note or reason) |

`details` never contains `raw_text`, `normalized_text` or `model_input_text`
(the service refuses those keys). No update or delete endpoint.

**Read endpoint (superadmin only).** `GET /api/audit` (`audit-trail.controller.ts`)
returns the trail newest first, with the acting account's username. Query:
`limit` 1..500 (default 100), `action` (exact, e.g. `user.updated`), `entity_id`
(exact), `before` (a time), and `before_id` for paging (the last `audit_id` of
the previous page; exact even when several entries share a timestamp). Admins,
reviewers and submitters get 403, anonymous callers 401.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
