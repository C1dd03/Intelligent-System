# database module

Structure phase: empty on purpose; registered in app.module.ts when implemented.

Responsibility: PostgreSQL connection and repositories; the only component that talks to the database.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
