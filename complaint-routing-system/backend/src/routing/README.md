# routing module

Category → department lookup from the seeded table (`category_routing`,
`departments`, `categories`, generated from `src/routing.py`). Read-only; read on
every call (no cache; the tables are small). No text inspection, no keywords, no
automatic dispatch.

| File | Purpose |
|---|---|
| `routing-table.ts` | `RoutingTable`, an in-memory snapshot with pure lookups: `route(category)` (null, blank or unknown → the fallback department, as `src/routing.py::route`), `isKnownCategory`, `knownCategories`, `fallbackDepartment`, `expectedPredictedDepartment` (decision E3: fallback when the category is null or `needs_manual_review` is true, otherwise the table entry), `categoryEntries` |
| `routing.service.ts` | `RoutingService.snapshot()` loads the three tables; convenience `route`, `isKnownCategory`, `fallbackDepartment`, `expectedPredictedDepartment` |

No write method exists; the runtime role could not write these tables anyway.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
