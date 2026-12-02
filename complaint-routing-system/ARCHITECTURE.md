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
| **backend** | authentication and authorisation (reviewers, department admins and the super administrator; complainants need no account), users, complaints and their locations, predictions (as records), reviews, categories, departments, routing table, dashboard, audit, database access, ML-service client, the rate-limited address-lookup proxy | retrain, change categories, change routing rules, route automatically |
| **ml** | loading the existing artifact, `predict` over an internal API, health | access PostgreSQL; contain frontend or NestJS code; retrain; change the threshold |
| **database** | schema, migrations, seeds | store ML logic |

All four run directly on the host during development:

| Component | Address | Configured where |
|---|---|---|
| Nuxt frontend | `http://localhost:3000` | `frontend/.env` (`NUXT_PORT`, `NUXT_PUBLIC_API_BASE`) |
| NestJS backend | `http://localhost:3001/api` | `backend/.env` (`PORT`, `BACKEND_HOST`, `FRONTEND_ORIGIN`) |
| Python ML service | `http://localhost:8000` | `ml/.env` (`ML_SERVICE_HOST`, `ML_SERVICE_PORT`); the backend reaches it through `ML_SERVICE_URL` |
| PostgreSQL | `localhost:5432` | `backend/.env` (`DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_NAME` or `DATABASE_URL`) |

Boundary enforcement without a private network: the ML service and the
backend bind to `127.0.0.1` by default, so they are reachable from this
machine only; the frontend's only service setting is the backend URL (it has
no ML-service or database configuration); the ML service has no database
client (a test asserts it); only the backend holds `ML_SERVICE_URL` and the
database credentials.

Two outside services, for the complaint map only: the browser loads map
**tiles** (images) from `NUXT_PUBLIC_MAP_TILE_URL` (default the OpenStreetMap
tile servers) and nothing else from outside; **address lookups** go from the
browser to the backend (`/api/geocode/*`), which alone calls the geocoder
(`GEOCODER_URL`, default OpenStreetMap Nominatim) with rate limiting, caching
and an identifying User-Agent. Neither receives complaint text, and neither
is needed: with tiles or lookups unavailable the form still submits (GPS
coordinates, or no location).

## Flow

1. A complaint is submitted in the frontend and sent to the backend, with an
   optional location the submitter confirmed (GPS fix or map pin).
2. The backend stores the complaint exactly as submitted (the location in its
   own columns) and calls `POST /predict` on the ML service with the text
   only: the location never reaches the model.
3. The ML service normalises the text with the existing preprocessing, scores
   it with the existing calibrated pipeline, applies the existing 0.65
   threshold read from metadata, routes the category with the existing table,
   and returns: predicted category, confidence, confidence type,
   needs-manual-review flag and reason, predicted department, model version,
   artifact hash, threshold used.
4. The backend stores that prediction as an **immutable** record.
5. The complaint waits in the review queue of the department the prediction
   named (fallback office below the threshold). A reviewer or department admin of that office
   approves it (with one of the office's categories), forwards it to another
   office (whose queue it then joins) or rejects it as not valid; the model
   never makes the final assignment; the super administrator only views. The
   backend stores the decision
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
| `backend/src/{common,config,health,datasets}` | cross-cutting concerns, typed environment configuration (`config/configuration.ts`), liveness/readiness endpoints, and a home for the labelled-dataset workflow (blind labelling, label quality, exclusions, versioned exports) that the original tree had nowhere to put |
| `frontend/app.vue`, `error.vue`, `public/`, `tests/` | Nuxt root and error components, static assets, component tests |
| `docs/adr/` | the decisions written as ADRs instead of living only in a chat report |
| per-service `.env.example`, `ml/start.ps1`, `database/local_setup.sql` | everything needed to run the four components directly on the host in the documented order (README.md, "Running locally") |

## Conflicts and how they were resolved

1. The required tree places the artifact at `ml/model/`; the real artifact is
   at `models/primary/`. Resolved (ADR 0001): one copy at `models/primary/`,
   read in place by the ML service and hash-verified at start-up. Since
   2026-12-02 the deployed copy is `models/candidates/V2/` (ADR 0004), read and
   verified the same way; `models/primary/` is kept for rollback.
2. The existing SQLite feedback prototype and the planned NestJS + PostgreSQL
   backend both store complaints and reviews. Resolved (ADR 0002): PostgreSQL
   is the system of record; the Python store remains the reference
   implementation and test oracle.
3. Package versions: the ML service is pinned (`ml/requirements.txt`); the
   Node packages are pinned by the lockfiles created when `npm install` first
   ran (see README.md).
