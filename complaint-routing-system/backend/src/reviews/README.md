# reviews module

Human decisions (confirmed / corrected / referred), append-only, stored beside
the prediction with `final_category` and `final_department` kept separate from
the predicted ones.

`POST /api/complaints/:id/reviews` (reviewer only; admins supervise and do not
decide, step 6b) with `{ decision, final_category?, correction_note? }` → 201
with the record, the prediction revealed. A reviewer scoped to a department
may decide only complaints inside it (403 otherwise, see
`complaints/README.md`); correcting to a category of another department is
allowed and recorded, after which the complaint also appears in that
department's history. A complaint may be reviewed more than once (as in the
reference store): every review is a new row, earlier ones never change, and
the latest is the current outcome. No endpoint deletes a review or changes a
decision column; PUT, PATCH and DELETE on review paths answer 404.

**Blind labelling (step 6, decision H2).** On a complaint assigned to blind
labelling that has no review yet, and whose suggestion this reviewer has not
revealed, the reviewer sends `{ decision: 'blind_label', final_category }` or
`{ decision: 'referred' }`; `confirmed` and `corrected` are refused because
they presuppose seeing the suggestion. `blind_label` is stored as `confirmed`
when it equals the hidden prediction and `corrected` otherwise, with
`suggestion_shown = false`; the audit row records `requested_decision:
'blind_label'`. `suggestion_shown = false` is what marks a stored
confirmed/corrected as an independent label rather than an accepted
suggestion; the frontend never shows such a review as "Confirmed".

**Who saw the suggestion (Issue B).** An admin's `GET ?reveal=1` on a blind,
unreviewed complaint is audited as `prediction.revealed`; a reviewer who never
saw it still labels blind. The rule that a revealer's own later review is
recorded with `suggestion_shown = true` and cannot be a `blind_label`
(`resolve-blind-decision.ts`, mirroring `store.record_reveal`,
`store.has_revealed`, `service.review`) is kept, although since step 6b only
admins can reveal and admins no longer decide.

**Data quality (step 6, decision H3), admin only:**

- `PATCH /api/reviews/:reviewId/label-quality` `{ label_quality }` →
  200 with the review; audit `review.label_quality_set` `{ from, to }`.
  `double_review`: a second, independent reviewer agreed; `adjudicated`: an
  admin resolved a disagreement. There is no automatic double-review workflow.
- `POST /api/reviews/:reviewId/exclusion` `{ reason }` → 200 with the review;
  audit `review.excluded` `{ reason }`. One-way, as in the reference: a blank
  reason is 400 `an exclusion reason is required`, a second exclusion 409
  `review is already excluded`. Excluded reviews are left out of exports.

| File | Purpose |
|---|---|
| `decide-review.ts` | `decideReview(prediction, input, routing)`: a pure port of `store.add_review` with the oracle's messages; derives `final_department = route(final_category)`, `category_changed`, `department_changed`, `override` (unchanged by step 6) |
| `resolve-blind-decision.ts` | pure: the blind-labelling rules above and `suggestion_shown`; runs before `decideReview` |
| `reviews.service.ts` | 404 unknown complaint; 409 `complaint <id> has no prediction to review`; blind resolution; review + `review.recorded` audit in one transaction with the actor as `reviewer_id`; label quality and exclusion |
| `reviews.repository.ts` | insert, `findById`, `listFor` (ascending by `reviewed_at_utc`, then `review_id`); the only updates touch `label_quality`, `excluded`, `exclusion_reason`; no delete |
| `reviews.controller.ts` | the review route and the two admin data-quality routes |

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
