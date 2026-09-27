# categories module

`GET /api/categories` → `[{ category, department }]` for the 10 categories,
sorted by category (the oracle's `/api/categories` shape), read through
`RoutingService`. Read-only; no write method exists.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
