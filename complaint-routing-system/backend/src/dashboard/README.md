# dashboard module (roadmap step 5)

`GET /api/dashboard/summary` (reviewer or admin): read-only aggregates,
mirroring `src/feedback/store.py::stats()` plus per-category counts. Read-only
parameterised SQL through `DatabaseService`; the response never contains
complaint text and no accuracy, precision or recall figure exists here
(evaluation is roadmap step 7).

```
{ complaints, reviewed, pending,                       -- pending = complaints - reviewed
  decisions: { confirmed, corrected, referred },      -- over the LATEST review per complaint (reviewed_at_utc DESC, review_id DESC),
                                                      --   by stored decision; includes blind labels (unchanged since step 5)
  blind_labels: { matched, differed, referred },      -- latest reviews made WITHOUT seeing the suggestion (suggestion_shown = false):
                                                      --   independent labels; matched = stored confirmed, differed = stored corrected
  with_suggestion_shown: { confirmed, corrected, referred },  -- latest reviews made with the suggestion visible
                                                      --   decisions = with_suggestion_shown + blind_labels, per decision
  override_rate,                                      -- latest reviews with override / latest reviews, 4 decimals; null when none
  blind_assigned, excluded, dataset_versions,         -- excluded counts latest reviews with excluded = true
  model_versions_seen: [...],                         -- distinct predictions.model_version, sorted
  by_category: [{ category, predicted, final }] }     -- all 10 categories by name; predicted = latest prediction
                                                      --   (predicted_at_utc DESC, prediction_id DESC), final = latest review
```

Files: `dashboard.repository.ts` (the queries), `dashboard.controller.ts`
(DTOs with `@ApiProperty`), `dashboard.module.ts`. Tests:
`test/api/dashboard.db-spec.ts` (D1–D6; D6: blind matched / differed /
referred, visible decisions, and a blind label followed by a visible review
counted only as the latter). `src/feedback/store.py::stats()` returns the same
two breakdowns.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
