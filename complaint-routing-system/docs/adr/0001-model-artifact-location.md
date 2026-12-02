# ADR 0001 — Location and integration of the model artifact

**Status:** Accepted (2026-09-27) — single artifact at `models/primary/`, read in place, hash verification mandatory. Amended the same day when containers were removed: the "build from the repository root" mechanism no longer applies; the decision (one copy, in place, verified) is unchanged. Amended 2026-12-02 by ADR 0004: the deployed artifact is now `models/candidates/V2/complaint_pipeline.joblib`, read in place and hash-verified in the same way. `models/primary/` stays unchanged as the rollback and research baseline.

## Context

The required layout lists `ml/model/complaint_pipeline.joblib` and
`ml/model/metadata.json`. The audited artifact is
`models/primary/complaint_pipeline.joblib` (SHA-256
`eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25`) with
`models/primary/model_metadata.json`, produced by `src/finalize_model.py` and
recorded in `EXPERIMENT_CONFIG.md`. A second copy would drift from the audit.

## Options

1. **Read the artifact in place** from `models/primary/`: the service
   resolves the paths from `MODEL_PATH` / `METADATA_PATH` or, when unset, from
   the repository layout; no copy on disk.
2. **Verified copy into `ml/model/`** made by a script that checks the hashes
   in `ml/model/MODEL_MANIFEST.json`; nothing committed.
3. **Committed copy** in `ml/model/`, as the required layout literally asks.

## Decision

Option 1. The ML service runs directly on the host and reads the artifact
from `models/primary/`; no copy is made or committed. The service verifies
the hashes against `MODEL_MANIFEST.json` at start-up and refuses to run on a
mismatch (`scripts/verify_model_artifact.py` is the reference check).
Option 3 is rejected because a second copy would drift from the audit.

## Consequences

One artifact, one hash, one audit trail; the ML service cannot silently load a
different model.
