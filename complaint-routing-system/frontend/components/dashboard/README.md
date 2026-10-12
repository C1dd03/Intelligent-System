# components/dashboard

- `SummaryCards.vue` — complaints, pending, reviewed, decisions, blind-assigned, excluded, and the override rate labelled as the share of reviewed complaints where the reviewer changed the category or department. Confirmed / Corrected / Referred keep their step 5 meaning (every latest review by stored decision) and note how many of them are blind labels; a "How the decisions were made" card separates decisions made with the model's suggestion visible from blind labels (matched / differed / referred), which are independent human labels and never a confirmation of a visible suggestion. No model-performance figure.
- `CategoryBars.vue` — suggested vs final counts per category as `v-progress-linear` bars (no chart library).
