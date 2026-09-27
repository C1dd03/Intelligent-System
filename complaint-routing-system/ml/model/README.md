# Model artifact location (no file was copied or moved)

The deployed pipeline and its metadata live at the repository root:

| Required by the layout | Actual file | SHA-256 |
|---|---|---|
| `ml/model/complaint_pipeline.joblib` | `models/primary/complaint_pipeline.joblib` | `eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25` |
| `ml/model/metadata.json` | `models/primary/model_metadata.json` | recorded in the setup report |

The artifact is the audited output of `src/finalize_model.py` (Linear SVM in
`CalibratedClassifierCV`, threshold 0.65 in the metadata, 10 categories) and
must stay the single source of truth; a second copy would drift.

## Integration options (approval needed before implementation)

1. **Build from the repository root (current default).** The ML image's
   build context is `..`, and the Dockerfile copies `src/` and
   `models/primary/` into the image. No duplicate on disk. `docker-compose.yml`
   already does this.
2. **Bind-mount at run time.** Mount `../models/primary` read-only into the
   container; useful for local development without rebuilding.
3. **Copy into `ml/model/` at build time only** with a script that also
   verifies the SHA-256 above. Still no committed duplicate.

Whichever is chosen, `app/config.py` reads the paths from `MODEL_PATH` and
`METADATA_PATH`, and the service must refuse to start if the artifact's hash
differs from the audited value.
