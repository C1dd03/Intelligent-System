# dashboard module (roadmap step 5)

`GET /api/dashboard/summary` (reviewer or admin): read-only aggregates,
mirroring `src/feedback/store.py::stats()` plus per-category counts. Read-only
parameterised SQL through `DatabaseService`; the response never contains
complaint text and no accuracy, precision or recall figure exists here
(evaluation is roadmap step 7).

```
{ complaints, reviewed, pending,                       -- pending = complaints - reviewed
  decisions: { confirmed, corrected, referred },      -- over the LATEST review per complaint (reviewed_at_utc DESC, review_id DESC)
  override_rate,                                      -- latest reviews with override / latest reviews, 4 decimals; null when none
  blind_assigned, excluded, dataset_versions,         -- excluded counts latest reviews with excluded = true
  model_versions_seen: [...],                         -- distinct predictions.model_version, sorted
  by_category: [{ category, predicted, final }] }     -- all 10 categories by name; predicted = latest prediction
                                                      --   (predicted_at_utc DESC, prediction_id DESC), final = latest review
```

Files: `dashboard.repository.ts` (the queries), `dashboard.controller.ts`
(DTOs with `@ApiProperty`), `dashboard.module.ts`. Tests:
`test/api/dashboard.db-spec.ts` (D1–D5).

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
