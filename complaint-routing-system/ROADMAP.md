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
| 6b | Department-scoped review | `users.department_name` (migration 004); a reviewer tied to a department sees and decides only the complaints the existing routing table sent there (latest prediction's department, or a review's final department); the fallback department's reviewer triages low-confidence and prediction-less complaints; admins supervise (history, dashboard, data quality, users) and no longer record decisions; `npm run users:create-department-reviewers` creates one scoped account per department (since migration 008 `npm run users:create-department-accounts`: a department admin and a reviewer per department). The model, the threshold, the categories and the routing table are unchanged; nothing is dispatched automatically | done 2026-10-16, approved 2026-12-03 |
| 7 | Evaluation on collected labels | held-out, grouped, interval-reported evaluation of the current model on real free text | pending (real labels still needed; the deployed V2 must be re-checked on them) |
| 8 | Retraining decision | only after step 7; candidate vs current model on the same hold-out; explicit approval | done 2026-12-02, ahead of step 7 by the owner's decision: with no real labelled complaints yet, a synthetic resident-style benchmark served as the hold-out (`EXPERIMENT_CONFIG.md` §§14–16). Candidate V2 was deployed under a decision rule agreed in advance (ADR 0004); the previous model is kept for rollback. Threshold, categories and routing unchanged |
| 9 | Selective automatic routing | only after step 8 and only per category where measured precision meets an agreed target | pending |
