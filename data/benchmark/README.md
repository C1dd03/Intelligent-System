# Resident-style benchmark

A small, hand-written test set of complaints worded the way a resident types
them into the city's complaint form. It exists because the deployed model was
trained and evaluated only on NYC 311 picklist text (a few words per row, such
as `pothole` or `loud music party residential building house`). The
application receives full sentences instead, and no labelled text of that
kind exists yet.

The items are **synthetic**. They are not real complaints and they hold no
personal data. The project routes public NYC 311 service requests to city
offices. It is not university data.

## Version 1 (`v1/`)

| | |
|---|---|
| Items | 320 drafted: 30 per category for the 10 categories, plus 20 out of scope (category `none`). **316 locked** after the owner deleted 4 |
| Halves | each category 15 `dev` + 15 `sealed`; out of scope 10 + 10. Locked: 158 dev + 158 sealed (dev: Street Lighting & Signals 14, out of scope 9; sealed: Public Health & Pests 14, Road Infrastructure 14) |
| Styles | short (4–10 words), medium (one sentence, 11–25), long (2–4 sentences, 26–70). 10/10/10 per category and 5/5/5 per half. Out of scope: 4/3/3 in dev and 3/4/3 in sealed |
| Cells | each item comes from a cell (category, NYC complaint type, style) drawn with seed 42 by `python src/benchmark.py plan`. Within a category, complaint types are used round-robin in a seeded order (counts differ by at most one). Out-of-scope cells use the nine types excluded when the data was prepared (`reports/metrics/data_preparation_stats.json`) |
| Ids | `NLB1-001` to `NLB1-320`, in a seeded random order, so an id does not reveal the category |

### Who wrote it and who reviewed it

- **Drafted** on 2 December 2026 by an AI assistant (Claude), one text per
  cell, following these rules:
  - first person and everyday words;
  - about one item in five casual (a typo, no punctuation or all lowercase);
  - neighbourhood and borough names allowed, but no names, phone numbers,
    emails, house numbers or street addresses;
  - none of the ten demonstration sentences in `src/demo_attribution.py`.

  No model was loaded or run while the text was written. The `note` column
  marks rows whose category is debatable.

  **Prior knowledge of the model's weaknesses.** Before drafting, the
  session that wrote the set had read the project's evaluation reports in
  `reports/metrics/`. These included the error analysis (`error_analysis.md`)
  and the demonstration-sentence report (`demo_attribution.md`). So it knew
  which categories the deployed model confuses and which demo sentences it
  got wrong. Each item was written from its cell, without aiming at those
  weaknesses or around them. Even so, that knowledge cannot be ruled out as
  an influence on the wording. For that reason the candidate models (Phase 2)
  are built and selected in a different session.
- **Reviewed** by the project owner, row by row:
  - correct `category` where it is wrong (one of the 10 categories, or `none`);
  - delete rows no resident would write;
  - write `ok` in `owner_check` for every row kept.

  The owner's category is the label; the cell's category is only where the
  item started. Rows that were deleted may be replaced by new rows for the
  same category and half, with new ids, and those are reviewed the same way.

### How v1 was actually reviewed (2 December 2026)

The review was partial:

- **The 61 rows with a note:** the owner reviewed them using a second AI
  session's recommendations. Four were deleted (NLB1-051, NLB1-109,
  NLB1-111, NLB1-240) and the other 57 stay as drafted. No category was
  corrected.
- **The other 259 rows:** accepted as drafted, without row-by-row review.
- **Replacements:** none were drafted; the owner chose to lock with 316
  items.
- **`owner_check`:** the owner did not edit the file. On the owner's
  written instruction, the assistant wrote `ok` in `owner_check` on every
  kept row, using `python src/benchmark.py apply-review`. That command
  reads `v1/owner_review.json` and refuses unless the draft is the exact
  file that was reviewed.
- **Where it is recorded:** the full id lists of the reviewed rows and the
  rows accepted without review are in `v1/owner_review.json` and
  `v1/benchmark_manifest.json`. The owner's instructions are quoted
  verbatim in `owner_review.json`.

### Files

| File | What it is |
|---|---|
| `v1/cells.csv` | the 320 cells: id, half, category, complaint_type, style |
| `v1/benchmark_draft.csv` | the reviewed draft: 316 rows, the cells plus `text`, `owner_check`, `note`. Contains the sealed rows: not to be opened after the lock |
| `v1/owner_review.json` | the review record: method, the reviewed and accepted id lists, deletions, relabels (none) and the SHA-256 of the draft as drafted |
| `v1/benchmark_dev.csv`, `v1/benchmark_sealed.csv` | the locked halves (id, category, complaint_type, style, text), written by `python src/benchmark.py lock` on 2 December 2026 |
| `v1/benchmark_manifest.json` | counts, deletions, the review summary and id lists, the drafting note, and the SHA-256 of every file above |

Results: the deployed model on the development half is in
`reports/metrics/benchmark_v1_current__dev.md`; scoring is done by
`src/benchmark_evaluation.py`.

Before the lock, a draft could be checked at any time with:

```
python src/benchmark.py validate data/benchmark/v1/benchmark_draft.csv
```

It accepts UTF-8 with or without BOM and any line endings, so a file saved by
Excel as "CSV UTF-8" works. It exits non-zero on any failure. The rules are
listed at the top of `src/benchmark.py`.

## The two halves, and the sealed rule

- **dev** is for measuring and for development. A model can be scored on it as
  often as needed, and its errors may inform later work.
- **sealed** is for one final comparison. After the set is locked, nobody
  opens or reads `benchmark_sealed.csv` or `benchmark_draft.csv`, which also
  contains the sealed rows. Only `src/benchmark_evaluation.py` reads the sealed
  half, once, to score the current model and one chosen candidate together. It
  records the time in the manifest and refuses a second scoring.

## Versioning

On the owner's approval the `lock` step writes the two halves and a manifest
holding the SHA-256 of the draft, the cells and both halves. From then on,
`v1` is never edited. Any change to the items, labels or cells makes a new
version in `v2/`, with its own ids and manifest, and is reported separately.

## Limitation

The text was written by one writer to resemble resident complaints. Only 61
of the 320 drafted rows were reviewed individually; the labels of the other
259 are the writer's. Results on it show how the model handles full-sentence
wording. They are not a measurement on real complaints, which need real text
labelled with the offices' decisions.
