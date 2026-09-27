# ml module

Structure phase: empty on purpose; registered in app.module.ts when implemented.

Responsibility: HTTP client for the internal ML service (ML_SERVICE_URL); never loads the model, never changes the threshold.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
