# Architecture

## Components and boundaries

```
 Nuxt frontend  ──HTTP/JSON──▶  NestJS backend  ──HTTP/JSON (internal)──▶  Python ML service
 (browser / mobile web)          business layer                              existing pipeline
                                      │
                                      └──SQL──▶  PostgreSQL
```

| Component | Owns | Must not |
|---|---|---|
| **frontend** | presentation, client state, calls to the backend API | call the ML service or PostgreSQL; contain business rules |
| **backend** | authentication and authorisation, users, complaints, predictions (as records), reviews, categories, departments, routing table, dashboard, audit, database access, ML-service client | retrain, change categories, change routing rules, route automatically |
| **ml** | loading the existing artifact, `predict` over an internal API, health | access PostgreSQL; contain frontend or NestJS code; retrain; change the threshold |
| **database** | schema, migrations, seeds | store ML logic |

Network enforcement (docker-compose): only `frontend` and `backend` publish
host ports; `ml-service` and `postgres` are reachable by service name from the
internal network only.

## Flow

1. A complaint is submitted in the frontend and sent to the backend.
2. The backend stores the complaint exactly as submitted and calls
   `POST /predict` on the ML service.
3. The ML service normalises the text with the existing preprocessing, scores
   it with the existing calibrated pipeline, applies the existing 0.65
   threshold read from metadata, routes the category with the existing table,
   and returns: predicted category, confidence, confidence type,
   needs-manual-review flag and reason, predicted department, model version,
   artifact hash, threshold used.
4. The backend stores that prediction as an **immutable** record.
5. A reviewer confirms, corrects or refers. The backend stores the decision
   beside the prediction (`final_category`, `final_department`, decision,
   reviewer, time, note, override flags, whether the suggestion was shown).
   A corrected category is routed by the same routing table.
6. Later, confirmed and corrected complaints are exported as a versioned,
   duplicate-grouped dataset. Retraining is a separate phase with its own
   evaluation and approval; it is never automatic.

## Integration with the existing ML system

- `src/predict.py::ComplaintRouter.predict` is the only prediction entry
  point. The ML service calls it; it does not re-implement preprocessing,
  scoring, thresholding or routing.
- The threshold is whatever `model_metadata.json` records (0.65). The service
  exposes it in every response and never accepts it as an input.
- The ten categories and the routing mapping come from `src/routing.py`. The
  database seeds in `database/seeds/` are generated from that table so the
  two cannot drift silently; a test should compare them.
- The record semantics in `src/feedback/schema.py` (predictions immutable,
  reviews append-only, decision columns immutable, data-quality columns
  editable, blind labelling, versioned export with duplicate groups) are the
  specification for the PostgreSQL schema.

## Enhancements over the required tree (structure level only)

| Addition | Why |
|---|---|
| `contracts/` with `prediction-record.schema.json`, `review-record.schema.json`, `openapi/` | one source for the shapes the frontend, backend and ML service share; derived from `src/predict.py` output and `src/feedback/schema.py`, so nothing is invented |
| `ml/model/MODEL_MANIFEST.json` + `ml/app/core/` | the audited hashes of the artifact and metadata; the service verifies them before loading and refuses to start on a mismatch |
| `scripts/verify_model_artifact.py`, `scripts/generate_seeds.py` | repeatable tooling: hash check, and seeds regenerated from `src/routing.py` with a `--check` mode for CI |
| `backend/src/{common,config,health,datasets}` | cross-cutting concerns, typed configuration, liveness/readiness for compose health checks, and a home for the labelled-dataset workflow (blind labelling, label quality, exclusions, versioned exports) that the original tree had nowhere to put |
| `frontend/app.vue`, `error.vue`, `public/`, `tests/` | Nuxt root and error components, static assets, component tests |
| `docs/adr/` | the open decisions written as proposed ADRs instead of living only in a chat report |
| compose health checks and `depends_on: condition: service_healthy` | the backend waits for a healthy database and ML service |

## Known conflicts to resolve (see the setup report)

1. The required tree places the artifact at `ml/model/`; the real artifact is
   at `models/primary/`. Decision: keep one copy at `models/primary/` and
   build the ML image from the repository root, or copy at build time.
2. The existing SQLite feedback prototype and the planned NestJS + PostgreSQL
   backend both store complaints and reviews. Decision: PostgreSQL becomes
   the system of record and the Python store remains the reference
   implementation and test oracle, or the Python store is retired.
3. Node and Python package versions in the bootstrap files are placeholders
   until `npm install` / `pip install` are run and pinned.
