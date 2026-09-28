# pages/review

- `index.vue` (reviewer or admin) — the pending queue (`GET /api/complaints?status=pending&limit=100`): time, excerpt, suggested category / "No suggestion" / "Hidden (blind labelling)", confidence, status chip.
- `[id].vue` — the review screen: the text exactly as typed, `SuggestionPanel`, the missing-prediction notice with "Retry classification" (503 and 502 messages), the blind notice with the admin-only "Reveal suggestion", `DecisionForm`, the saved decision with an Override chip, and `ReviewHistoryList`.
