# Complaint Routing System — application scaffold

Web/mobile application around the **existing, unchanged** machine-learning
model developed in the parent repository (`../`): a complaint is classified
into one of ten service categories, a configurable table routes the category
to a department, and a human confirms, corrects or refers the suggestion.
Confirmed and corrected complaints become a labelled dataset for a later,
separately approved retraining phase.

**Status: structure only.** Folders, minimal bootstrap files, Docker
composition and documentation exist; no UI, business logic, authentication or
database logic is implemented yet. See `ROADMAP.md` for the order of work and
`ARCHITECTURE.md` for the boundaries.

```
frontend/   Nuxt 3 + Vue 3 + Vuetify        talks to the backend only
backend/    NestJS + TypeScript              auth, complaints, reviews, routing, DB, ML client, datasets
ml/         Python service (FastAPI planned) loads the existing model, predicts, nothing else
database/   PostgreSQL migrations and seeds  predictions immutable, human decisions separate
contracts/  JSON Schema of shared records    one source for frontend types, backend DTOs, ML schemas
scripts/    tooling                          verify the artifact hash; regenerate seeds from src/routing.py
docs/adr/   decision records                 the open decisions, status Proposed
docker/     postgres init, nginx placeholder
```

Verify the artifact and the seeds at any time (read-only):

```bash
python complaint-routing-system/scripts/verify_model_artifact.py
python complaint-routing-system/scripts/generate_seeds.py --check
```

## Where the ML lives

The trained pipeline, its metadata, the prediction code and the routing table
are **not** in this folder and were **not** copied or moved:

| Asset | Location (repository root) |
|---|---|
| Deployed pipeline | `models/primary/complaint_pipeline.joblib` |
| Metadata (threshold 0.65, categories, calibration) | `models/primary/model_metadata.json` |
| Prediction entry point | `src/predict.py` (`ComplaintRouter.predict`) |
| Routing table | `src/routing.py` |
| Preprocessing, configuration, category mapping | `src/preprocessing.py`, `src/config.py`, `src/category_mapping.py` |
| Reference feedback-capture semantics | `src/feedback/` (SQLite prototype, 18 tests) |

The ML service (`ml/`) wraps `ComplaintRouter` unchanged; its Docker build
context is the repository root so the image contains `src/` and the artifact
without duplicating either on disk. `ml/model/README.md` records this and the
approval needed before any copy.

## Running (once implementation phases begin)

```bash
cp .env.example .env
docker compose up --build
# frontend  http://localhost:3000
# backend   http://localhost:3001/api
# ml-service and postgres are internal to the compose network
```

Nothing in this folder retrains, replaces or tunes the model, changes the ten
categories or the routing rules, or routes anything automatically.
