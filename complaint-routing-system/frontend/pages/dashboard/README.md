# pages/dashboard

`index.vue` (reviewer, department admin, super administrator) — figures from
`GET /api/dashboard/summary`: complaints, pending, reviewed, decisions, the
override rate (labelled), per-category bars, model versions seen,
blind-assigned and excluded counts. The backend decides the scope: a
department account gets its own office's figures (the page names the office:
"Figures for <office>: the complaints that are with your office now", and
"forwarded here by another office"), the super administrator every office's
("Figures for every office", with the exported dataset count). No accuracy
wording: evaluation is a later step.
