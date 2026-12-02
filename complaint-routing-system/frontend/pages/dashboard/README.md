# pages/dashboard

`index.vue` (reviewer, department admin, super administrator) — figures from
`GET /api/dashboard/summary` (one call on load and on each Refresh), across the
whole window width (`fullWidth` page meta), as cards:

- **Header**: the title, the scope line ("Figures for <office>: the complaints
  that are with your office now", or "Figures for every office"), the load time
  ("Updated …", "Refreshing…" while a refresh runs) and a Refresh button. The
  first load shows placeholders and "Loading the figures…"; a failed Refresh
  shows the error and keeps the earlier figures and their time.
- **Where complaints stand**: complaints, awaiting a decision and decided as
  cards with icons (awaiting in the warning colour, decided in success), "Open
  the queue" and "Open History", and the status bar with its legend.
- **Decisions**: approved (suggested / other category), rejected, Referred only
  while older referrals exist, and the override rate with its definition, as
  tiles; then how the decisions were made, with the blind-label explanation in
  a callout.
- **Per category**: suggested and final counts as a table with bars.
- **Data quality and model**: blind-assigned, excluded reviews, the exported
  dataset count (super administrator only) and the model versions seen.

From 1280px the sections form a 12-column grid that fills the window height:
the overview across the top, decisions (7 columns) beside per category (5),
data quality and model below. It fits one screen at 1920×1080 and larger
(the super administrator with every figure present: 19px over at 1920×1080);
smaller screens scroll. Below 1280px the sections stack. Cards have subtle
borders and, in light, soft shadows; hover transitions are switched off for
reduced motion. The backend decides the scope. No accuracy wording: evaluation
is a later step. The cards' shared styles are in the page's scoped style.
