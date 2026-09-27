# components/review

Structure phase: empty on purpose.

Purpose: review panel: complaint text, suggested category, confidence, suggested department, manual-review status, Confirm / Correct / Refer.

Boundary: the frontend calls the NestJS backend only; it never calls the ML service or the database.
