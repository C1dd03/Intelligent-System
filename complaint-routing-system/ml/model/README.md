# Model artifact location (no file was copied or moved)

The deployed pipeline and its metadata live at the repository root and are
read **in place** by the ML service.

## Deployed since 2 December 2026: candidate V2

| Required by the layout | Actual file | SHA-256 |
|---|---|---|
| `ml/model/complaint_pipeline.joblib` | `models/candidates/V2/complaint_pipeline.joblib` | `0ed1dbfc3d32cf679b31f0b18ad607ebb7009d02696e433326160899c58c05b2` |
| `ml/model/metadata.json` | `models/candidates/V2/model_metadata.json` | `057a8fb15afe696ed2bb9e4bcd4087be7c7e8179893a8b604c01923653da5f42` |

V2 is the same pipeline as before: word TF-IDF and a Linear SVM in
`CalibratedClassifierCV`, threshold 0.65 in the metadata, the same 10
categories and routing table. It was trained on the same 203,000 NYC 311 rows,
30% of them with everyday resident words appended from the hand-written list
in `src/resident_vocabulary.py`. It is the output of
`src/candidate_model.py refit --variant V2`. Why it was deployed, and its
limits, are in `EXPERIMENT_CONFIG.md` section 16 and
`docs/adr/0004-deploy-candidate-v2.md`.

The `.joblib` file is git-ignored, like every model file in this repository.
`model_metadata.json` says how to rebuild it and which SHA-256 the rebuild must
match.

## Previous model (kept for rollback)

| Actual file | SHA-256 |
|---|---|
| `models/primary/complaint_pipeline.joblib` | `eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25` |
| `models/primary/model_metadata.json` | `c2e4c3d82396cb1c05fd83e28f05f650557b0e5868c7638d6d5da75baacfae28` |

This is the audited output of `src/finalize_model.py`, deployed from 27
September to 2 December 2026. It is unchanged on disk and remains the research
baseline used by `src/predict.py` and the evaluation scripts. To roll back,
restore `MODEL_MANIFEST.json` and `app/config.py` from commit `a2697e6`, then
restart the ML service.

## Verification

`MODEL_MANIFEST.json` records both hashes of the deployed model, and the
previous model's under `previous`. `app/core/artifact.py` compares the files
named by `MODEL_PATH` / `METADATA_PATH` (defaults: the V2 paths above) with the
manifest before the model is loaded, and refuses to start on any difference
(ADR 0001, accepted 2026-09-27). `scripts/verify_model_artifact.py` performs
the same check from the command line.
