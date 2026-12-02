# Architecture decision records

One file per decision, numbered, with a status of *Proposed*, *Accepted* or
*Superseded*. Decisions listed as *Proposed* are awaiting the project owner's
approval and must not be acted on until accepted.

| ADR | Title | Status |
|---|---|---|
| 0001 | Location and integration of the model artifact | Accepted 2026-09-27 (build from repository root, hash-verified) |
| 0002 | System of record for complaints, predictions and reviews | Accepted 2026-09-27 (PostgreSQL; Python store as reference) |
| 0003 | Database migration tool | Accepted 2026-09-27 (plain SQL migrations) |
| 0004 | Deploy candidate model V2 | Accepted 2026-12-02 (resident-style benchmark; previous model kept for rollback) |
