# predictions module

Structure phase: empty on purpose; registered in app.module.ts when implemented.

Responsibility: ML predictions as IMMUTABLE records: model version, artifact hash, threshold used, predicted category, confidence, confidence type, needs-manual-review, reason, predicted department.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
