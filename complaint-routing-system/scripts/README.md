# scripts — repository tooling (no application logic)

| Script | Purpose | Touches the ML repository? |
|---|---|---|
| `verify_model_artifact.py` | hashes the deployed artifact and metadata and compares them with `ml/model/MODEL_MANIFEST.json`; exit 1 on mismatch | read-only |
| `generate_seeds.py` | regenerates `database/seeds/*.sql` from `src/routing.py`; `--check` fails if the seeds have drifted | read-only |

Both run with the repository's Python environment and no extra dependencies.
