# scripts — repository tooling (no application logic)

| Script | Purpose | Touches the ML repository? |
|---|---|---|
| `verify_model_artifact.py` | hashes the deployed artifact and metadata and compares them with `ml/model/MODEL_MANIFEST.json`; exit 1 on mismatch | read-only |
| `generate_seeds.py` | regenerates `database/seeds/*.sql` and `database/seeds/routing.snapshot.json` (the snapshot the database tests compare the seeded tables against) from `src/routing.py`; `--check` fails if any of the four files has drifted | read-only |
| `export_ml_openapi.py` | writes `contracts/openapi/ml-service.openapi.json` from the FastAPI application without loading the model; `--check` fails if the file is stale | read-only |
| `export_duplicate_fixture.py` | runs the reference `text_hash` / `duplicate_groups` (`src/feedback/dataset.py`) over a fixed list of normalised texts and writes `backend/test/fixtures/duplicate-groups.json`, which the backend's TypeScript port must reproduce exactly; `--check` fails if the file is stale | read-only |

The first two run with the repository's Python environment and no extra
dependencies; `export_ml_openapi.py` and `export_duplicate_fixture.py` need the
ML service environment (`ml/.venv`, see `ml/README.md`).
