# dashboard module (roadmap step 5; office scope)

`GET /api/dashboard/summary` (reviewer, department admin or super
administrator): read-only aggregates, mirroring `src/feedback/store.py::stats()`
plus per-category counts. Read-only parameterised SQL through
`DatabaseService`; the response never contains complaint text and no accuracy,
precision or recall figure exists here (evaluation is roadmap step 7).

**Office scope (enforced here, not in the frontend).** The controller asks
`ComplaintsService.scopeOf(actor)` — the same rule as the complaint lists —
and passes the scope to `DashboardRepository.summary(scope)`:

- office staff (a department admin, or a reviewer with an office): every
  figure covers only the complaints that are **with their office now**
  (`currentOfficeClause`: the latest review's `final_department`, else the
  latest prediction's department; the fallback office also holds complaints
  with neither) — the office's queue and the complaints it decided last;
  `department` names the office and `dataset_versions` is null (exports are a
  system-wide super administrator tool);
- the super administrator (and a reviewer from before offices were required):
  every complaint, `department` null.

Every complaint is with exactly one office, so the offices' figures add up to
the super administrator's (tested in D7). A complaint forwarded away leaves the
forwarding office's figures and counts for the receiving office.

```
{ department,                                         -- the office covered; null = every office
  complaints, reviewed, pending,                       -- pending = complaints - reviewed
  forwarded, rejected,                                 -- of the pending: forwarded (to this office); latest decision rejected
  decisions: { confirmed, corrected, referred },      -- over the LATEST review per complaint (reviewed_at_utc DESC, review_id DESC),
                                                      --   by stored decision; includes blind labels (unchanged since step 5)
  blind_labels: { matched, differed, referred },      -- latest reviews made WITHOUT seeing the suggestion (suggestion_shown = false):
                                                      --   independent labels; matched = stored confirmed, differed = stored corrected
  with_suggestion_shown: { confirmed, corrected, referred },  -- latest reviews made with the suggestion visible
                                                      --   decisions = with_suggestion_shown + blind_labels, per decision
  override_rate,                                      -- latest reviews with override / latest reviews, 4 decimals; null when none
  blind_assigned, excluded,                           -- of the covered complaints; excluded counts latest reviews with excluded = true
  dataset_versions,                                   -- rows in dataset_versions; null for an office
  model_versions_seen: [...],                         -- distinct predictions.model_version of the covered complaints, sorted
  by_category: [{ category, predicted, final }] }     -- all 10 categories by name; predicted = latest prediction
                                                      --   (predicted_at_utc DESC, prediction_id DESC), final = latest review
```

Files: `dashboard.repository.ts` (the queries), `dashboard.controller.ts`
(DTOs with `@ApiProperty`; the scope), `dashboard.module.ts` (imports
`ComplaintsModule` for the scope rule). Tests: `test/api/dashboard.db-spec.ts`
(D1–D7; D6: blind matched / differed / referred, visible decisions, and a blind
label followed by a visible review counted only as the latter; D7: office
scope, a forward moving a complaint between offices' figures, and the offices
adding up to the total). `src/feedback/store.py::stats()` returns the same two
breakdowns.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
