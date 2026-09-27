# Model artifact location (no file was copied or moved)

The deployed pipeline and its metadata live at the repository root and are
read **in place** by the ML service:

| Required by the layout | Actual file | SHA-256 |
|---|---|---|
| `ml/model/complaint_pipeline.joblib` | `models/primary/complaint_pipeline.joblib` | `eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25` |
| `ml/model/metadata.json` | `models/primary/model_metadata.json` | `c2e4c3d82396cb1c05fd83e28f05f650557b0e5868c7638d6d5da75baacfae28` |

The artifact is the audited output of `src/finalize_model.py` (Linear SVM in
`CalibratedClassifierCV`, threshold 0.65 in the metadata, 10 categories) and
stays the single source of truth; a second copy would drift.

`MODEL_MANIFEST.json` records both hashes. `app/core/artifact.py` compares
the files named by `MODEL_PATH` / `METADATA_PATH` (defaults: the paths above)
with the manifest before the model is loaded and refuses to start on any
difference (ADR 0001, accepted 2026-09-27). `scripts/verify_model_artifact.py`
performs the same check from the command line.
