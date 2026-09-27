# departments module

`GET /api/departments` → `[{ name, contact_email, is_fallback }]`, sorted by
name, read through `RoutingService`. Read-only; no write method exists. The
contact address is informational: nothing is dispatched or emailed.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
