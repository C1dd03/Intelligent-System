# pages/history

`index.vue` (reviewer, department admin or super administrator) shows the
reviewed complaints across the whole window width (`fullWidth: true` in the
page meta).

**Requests.** One request on load and on Refresh: `GET
/complaints?status=reviewed&limit=500`. The backend sorts by submission time,
newest first, and limits the list to the own office (every office for the super
administrator). The super administrator's load also lists the accounts once
(`GET /users`) to show reviewer names. If that call fails, the short ids stay
and no error is shown.

**Page parts.**

- **Header:** the title, a subtitle naming the office (or every office) and
  Refresh. Refresh keeps the rows on screen while it loads.
- **Toolbar** (shown once rows have loaded):
  - "Find by reference or words" searches the full reference, the complaint
    text, the location label, and the suggested and final category and office.
    Case is ignored.
  - The Decision select. A row must match both.
  - The "m of n shown" count, highlighted while a filter is on, and Clear
    filters, which clears both.
  - Nothing here sends a request.
- **Table:** four columns. Below 960px each row is a stacked block with an
  80px label column.
  - Complaint: the excerpt as the row's one link. Under it, "Submitted" with
    the time and the short reference (the full one on hover), then the location
    label when there is one.
  - Model suggestion: category, office, and the confidence as text. A meter
    is drawn only for a probability.
  - Decision:
    - a badge in its status colour (approved green, rejected red, referred
      amber), on one line from 1280px, with the Override and Excluded tags
      beside it (Excluded shows its reason on hover);
    - "Decided" with the review time;
    - the reviewer (avatar, "You" for your own decisions) and the label
      quality, as text.
  - Final: the category or "No category", and the office.
- **Limit note:** shown only when exactly 500 came back, saying older ones are
  not listed.

**States.** Exactly one shows at a time:

- placeholder rows on the first load;
- the error alone when the first load failed;
- "No reviewed complaints yet." with a link to the queue ("Open Complaints"
  for the super administrator);
- "No reviewed complaints match." when the filters hide every row;
- otherwise the table.

**Speed.** Each row carries two icons and no chips, so 500 rows stay quick to
filter. Rows open the review screen with `?from=history`, so its back link
returns here.
