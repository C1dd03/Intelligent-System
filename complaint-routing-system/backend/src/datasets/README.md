# datasets module (roadmap step 6)

Blind-labelling assignment and the versioned export of human-labelled
complaints, ported from the reference implementation (`src/feedback/store.py`,
`src/feedback/dataset.py`). Label quality and exclusions live in `reviews/`.
Nothing here calls the ML service, trains, evaluates or changes the model.

## Endpoints (admin only)

| Route | What |
|---|---|
| `POST /api/complaints/:id/blind` | assign one complaint (decision H1): 201 assigned, 200 already assigned (no new audit row), 404 unknown, 409 `blind labelling must be assigned before the first review`, 409 `complaint has no prediction yet`; audit `blind.assigned` `{ via: 'manual' }` |
| `POST /api/blind-assignments/sample` `{ count: 1..500 }` | a uniform random sample (`ORDER BY random()`) of eligible complaints (a prediction, no review, no assignment), in one transaction; returns `{ requested, assigned, complaint_ids }`; audit per complaint `{ via: 'sample' }`. Random, not hand-picked, so blind labels stay representative |
| `POST /api/datasets` `{ description?, min_label_quality?, blind_only? }` | export a new version (decision H4) → 201 with the manifest; 503 `the export directory is not available; check EXPORTS_DIR on the server` (no path, nothing recorded) when the directory cannot be created or written |
| `GET /api/datasets` | versions, newest first; never the file path |
| `GET /api/datasets/:versionId/file` | the CSV, only if it still hashes to the stored SHA-256 (else 409 `export file is missing or was modified`) |
| `GET /api/datasets/:versionId/manifest` | the manifest written beside the CSV, only if it still hashes to `dataset_versions.manifest_sha256` (migration 003; else 409, also for versions exported before 003, whose manifest has no stored hash) |

Every failed file check is audited as `dataset.integrity_failed` with
`{ file: 'csv' | 'manifest', reason: 'missing' | 'modified' | 'unverifiable' }`
and the requesting admin as actor; neither the response nor the audit row
contains a path.

There is no unassign: the assignment is part of the record (no DELETE privilege).

## What an export contains

One row per complaint whose **latest** review is `confirmed` or `corrected`,
not excluded, at or above `min_label_quality` (`single_review` <
`double_review` < `adjudicated`), and, with `blind_only`, made without seeing
the suggestion. The prediction columns come from the prediction that review
was made against. `referred` complaints are counted
(`referred_not_exported`), not exported. Columns: the reference row keys, then
`text_hash` (first 16 hex characters of SHA-256 of the normalised text),
`duplicate_group` (identical texts and token-set Jaccard >= 0.8, union-find)
and `is_duplicate`. **Split any future training by `duplicate_group`.**

Files: `labelled_complaints_vNNN.csv` (UTF-8, no BOM, `\n` line endings,
`True`/`False` booleans as pandas writes them) and
`labelled_complaints_vNNN.manifest.json` in `EXPORTS_DIR`, default
`%LOCALAPPDATA%\ComplaintRouting\exports` (`config/configuration.ts`,
`defaultExportsDir`): per Windows user, local application data, not roaming
and not synced by OneDrive, readable by that user, SYSTEM and Administrators.
**Exports contain raw complaint text**; keep `EXPORTS_DIR` outside synced or
shared folders. Each version row records the absolute path, so moving the
folder later makes earlier versions answer 409 until their files are back.

Each export runs in one transaction under `pg_advisory_xact_lock`, so
concurrent exports get consecutive version numbers. Both files are written
first; then `dataset_versions` (with the SHA-256 of the CSV and of the
manifest), `dataset_members` and the `dataset.exported` audit row commit
together, and both files are deleted if anything fails.

| File | Purpose |
|---|---|
| `duplicates.ts` | `textHash`, `duplicateGroups`: line-by-line port of the reference; `test/fixtures/duplicate-groups.json` (from `scripts/export_duplicate_fixture.py`) proves identical output |
| `csv.ts` | RFC 4180 writer and Python `json.dumps` formatting for `structured` |
| `labelled-records.repository.ts` | port of `store.labelled_records` |
| `export.service.ts` | port of `dataset.export_dataset` |
| `datasets.service.ts` | version list, hash-checked file and manifest reads |
| `blind-assignments.service.ts` | manual assignment and random sampling |
| `datasets.controller.ts`, `blind-assignments.controller.ts`, `dto.ts`, `datasets.module.ts` | HTTP layer |
