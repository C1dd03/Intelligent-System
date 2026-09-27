# ADR 0001 — Location and integration of the model artifact

**Status:** Accepted (2026-09-27) — option 1, build from the repository root; hash verification mandatory

## Context

The required layout lists `ml/model/complaint_pipeline.joblib` and
`ml/model/metadata.json`. The audited artifact is
`models/primary/complaint_pipeline.joblib` (SHA-256
`eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25`) with
`models/primary/model_metadata.json`, produced by `src/finalize_model.py` and
recorded in `EXPERIMENT_CONFIG.md`. A second copy would drift from the audit.

## Options

1. **Build the ML image from the repository root** (current default in
   `docker-compose.yml`): the Dockerfile copies `src/` and `models/primary/`
   into the image; no copy on disk; paths via `MODEL_PATH` / `METADATA_PATH`.
2. **Bind-mount** `../models/primary` read-only into the container for local
   development.
3. **Verified build-time copy** into `ml/model/` by a script that checks the
   hashes in `ml/model/MODEL_MANIFEST.json`; nothing committed.

## Decision

Option 1. The ML image is built from the repository root and reads the
artifact from `models/primary/`; no copy is committed. The service verifies
the hashes against `MODEL_MANIFEST.json` at start-up and refuses to run on a
mismatch (`scripts/verify_model_artifact.py` is the reference check). Options
2 and 3 remain available for local development without changing this
decision.

## Consequences

One artifact, one hash, one audit trail; the ML service cannot silently load a
different model.
