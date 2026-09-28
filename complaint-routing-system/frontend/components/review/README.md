# components/review

- `SuggestionPanel.vue` — "Model suggestion (not yet routed)": the suggested category (or "No category suggested"), the confidence with its honest label (`utils/confidence.ts`), the suggested department, the manual-review chip with `review_reason` verbatim or "Confident suggestion (at or above the {threshold_used} threshold)", and the model version. Blind: the hidden notice.
- `DecisionForm.vue` — Confirm / Correct / Refer with "Will go to: {department}" read from `GET /api/categories` and the fallback department; a confirmation dialog; emits exactly `{ decision, final_category?, correction_note? }` (the reviewer comes from the token).
- `ReviewHistoryList.vue` — every review: decision, final category and department, time, reviewer ("You" or the first 8 characters of the id).
