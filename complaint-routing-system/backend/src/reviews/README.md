# reviews module

Human decisions (confirmed / corrected / referred), append-only, stored beside
the prediction with `final_category` and `final_department` kept separate from
the predicted ones.

`POST /api/complaints/:id/reviews` (reviewer or admin) with
`{ decision, final_category?, correction_note? }` → 201 with the record, the
prediction revealed. `label_quality` is not accepted (step 6); stored reviews
take `single_review`. No endpoint updates or deletes a review; PUT, PATCH and
DELETE on review paths answer 404.

| File | Purpose |
|---|---|
| `decide-review.ts` | `decideReview(prediction, input, routing)`: a pure port of `store.add_review` with the oracle's messages; derives `final_department = route(final_category)`, `category_changed`, `department_changed`, `override` |
| `reviews.service.ts` | 404 unknown complaint; 409 `complaint <id> has no prediction to review`; `suggestion_shown` false for the first review of a blind-assigned complaint (`service.review`); review + `review.recorded` audit in one transaction with the actor as `reviewer_id` |
| `reviews.repository.ts` | insert and `listFor` (ascending by `reviewed_at_utc`, then `review_id`); no update or delete |

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
