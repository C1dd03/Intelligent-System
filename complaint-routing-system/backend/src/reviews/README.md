# reviews module

The office decisions, append-only, stored beside the prediction with
`final_category` and `final_department` kept separate from the predicted ones.

`POST /api/complaints/:id/reviews` (office staff only: roles `reviewer` and
`department_admin`; the super administrator views and never decides) with
`{ decision, final_category?, forward_to?, correction_note? }` → 201 with the
record, the prediction revealed. Only the office the complaint is with NOW
decides it (403 otherwise, see `complaints/README.md`): at first the office
the prediction named, after a forward the receiving office. A complaint may be
decided more than once: every decision is a new row, earlier ones never
change, and the latest is the current outcome. No endpoint deletes a review or
changes a decision column; PUT, PATCH and DELETE on review paths answer 404.

**What a reviewer or department admin decides (migration 007, `office-actions.ts`):**

| Decision | Meaning | Rules |
|---|---|---|
| `confirmed` | approve with the suggested category | the category must belong to the actor's office (`this category belongs to <office>; forward the complaint to that office instead`) |
| `corrected` + `final_category` | approve with another category | as above: one of the office's own categories |
| `forwarded` + `forward_to` | the complaint belongs to another office: it moves to that office's queue | a seeded department other than the current office; no category (the receiving office chooses it when it approves); optional note |
| `rejected` + `correction_note` | not a valid complaint (false, a joke, spam) | the reason is required (also a database CHECK); no category; the complaint stays with the rejecting office, is kept, never deleted and never exported |
| `referred` | no category, fallback office | still accepted (older flow); the frontend offers forwarding to "Needs Manual Review" instead |

Reviewers without an office (accounts from before offices were required; a
department admin always has one) may approve with any category. A forward is not a decision: the complaint
stays `pending` (for the receiving office) and, if it is assigned to blind
labelling, stays blind. Notes are at most 1000 characters. The audit row
`review.recorded` carries the decision, `final_department` and
`final_category`, never the note.

**Blind labelling (step 6, decision H2).** On a complaint assigned to blind
labelling that has no decision yet, and whose suggestion this reviewer has
not revealed, they send `{ decision: 'blind_label', final_category }` (one of
their office's categories), `forwarded` or `rejected` (or `referred`);
`confirmed` and `corrected` are refused because they presuppose seeing the
suggestion. `blind_label` is stored as `confirmed` when it equals the hidden
prediction and `corrected` otherwise, with `suggestion_shown = false`; the
audit row records `requested_decision: 'blind_label'`. `suggestion_shown =
false` is what marks a stored confirmed/corrected as an independent label
rather than an accepted suggestion; the frontend never shows such a review as
"Approved".

**Who saw the suggestion (Issue B).** The super administrator's
`GET ?reveal=1` on a blind, undecided complaint is audited as
`prediction.revealed`; a reviewer or department admin who never saw it still labels blind.
The rule that a revealer's own later review is recorded with
`suggestion_shown = true` (`resolve-blind-decision.ts`, mirroring
`store.record_reveal`, `store.has_revealed`, `service.review`) is kept,
although only the super administrator can reveal and it never decides.

**Data quality (step 6, decision H3), super administrator only:**

- `PATCH /api/reviews/:reviewId/label-quality` `{ label_quality }` →
  200 with the review; audit `review.label_quality_set` `{ from, to }`.
  `double_review`: a second, independent reviewer agreed; `adjudicated`: the
  super administrator resolved a disagreement. There is no automatic
  double-review workflow.
- `POST /api/reviews/:reviewId/exclusion` `{ reason }` → 200 with the review;
  audit `review.excluded` `{ reason }`. One-way, as in the reference: a blank
  reason is 400 `an exclusion reason is required`, a second exclusion 409
  `review is already excluded`. Excluded reviews are left out of exports.

| File | Purpose |
|---|---|
| `decide-review.ts` | `decideReview(prediction, input, routing)`: a pure port of `store.add_review` with the oracle's messages (confirmed / corrected / referred); derives `final_department = route(final_category)`, `category_changed`, `department_changed`, `override` |
| `office-actions.ts` | pure: `decideOfficeAction` (forwarded, rejected) and `assertOwnOffice` (approve for one's own office only) |
| `resolve-blind-decision.ts` | pure: the blind-labelling rules above and `suggestion_shown`; runs first |
| `reviews.service.ts` | 404 unknown complaint; 403 outside the office or not its current office; 409 `complaint <id> has no prediction to review`; blind resolution; the decision + `review.recorded` audit in one transaction with the actor as `reviewer_id`; label quality and exclusion |
| `reviews.repository.ts` | insert, `findById`, `listFor` (ascending by `reviewed_at_utc`, then `review_id`); the only updates touch `label_quality`, `excluded`, `exclusion_reason`; no delete |
| `reviews.controller.ts` | the decision route and the two data-quality routes |

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
