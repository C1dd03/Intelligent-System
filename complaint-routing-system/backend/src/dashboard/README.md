# dashboard module

Structure phase: empty on purpose; registered in app.module.ts when implemented.

Responsibility: read-only aggregates: pending queue size, decisions, override rate, per-category counts.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
