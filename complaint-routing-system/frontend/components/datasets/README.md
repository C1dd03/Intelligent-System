# components/datasets

Roadmap step 6 (feedback data quality), admin only.

- `DatasetsPanel.vue` — the admin page's "Datasets" tab: a uniform random
  blind-labelling sample (`POST /api/blind-assignments/sample`), a versioned
  export of the labelled complaints with its manifest summary
  (`POST /api/datasets`), and the recorded versions with a CSV download that
  the backend checks against the stored SHA-256 (a changed or missing file
  shows the backend's 409 message). The download goes through `useApi` with
  the bearer token and is saved from a temporary object URL.

Exports contain raw complaint text; nothing here trains or changes the model.
