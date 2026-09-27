# Roadmap

Each step ends with a report and waits for approval. No step retrains,
replaces or tunes the model, changes the categories or routing rules, or
enables automatic routing unless a later, separately approved step says so.

| # | Step | Deliverable | Status |
|---|---|---|---|
| 0 | Structure setup | this scaffold and documentation; enhanced with `contracts/`, `scripts/`, `docs/adr/`, model manifest | done, approved 2026-09-27 (commit 0ad4f35; ADRs 0001–0003 accepted) |
| 0b | Host-run configuration | containerisation removed; every component runs directly on the host with per-service `.env.example`, `ml/start.ps1`, `database/local_setup.sql`, documented start order | done, validated and approved 2026-09-27 |
| 1 | ML service | `POST /predict` wrapping `ComplaintRouter` unchanged; `/health`, `/model`; start-up hash verification against the manifest; contract tests against `src/predict.py`; OpenAPI export | done, validated and approved 2026-09-27 |
| 2 | Database | PostgreSQL migrations mirroring `src/feedback/schema.py`; seeds for categories, departments, routing generated from `src/routing.py`; seed-vs-routing test | pending |
| 3 | Backend core | NestJS modules: complaints, predictions (immutable), reviews (append-only), categories, departments, routing (table lookup), ml client, audit | pending |
| 4 | Authentication | users, roles (submitter, reviewer, admin), JWT; reviewer identity on every decision | pending |
| 5 | Frontend | submit form, review screen (text, suggested category, confidence, suggested department, manual-review status, Confirm / Correct / Refer), history, dashboard, admin | pending |
| 6 | Feedback data quality | blind-labelling assignment, label quality, exclusions, versioned export with duplicate groups | pending |
| 7 | Evaluation on collected labels | held-out, grouped, interval-reported evaluation of the current model on real free text | pending |
| 8 | Retraining decision | only after step 7; candidate vs current model on the same hold-out; explicit approval | pending |
| 9 | Selective automatic routing | only after step 8 and only per category where measured precision meets an agreed target | pending |
