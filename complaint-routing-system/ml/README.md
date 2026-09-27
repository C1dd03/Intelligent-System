# ML service

Independent Python service whose only job is to load the **existing** trained
pipeline and answer prediction requests over an internal HTTP API for the
backend. It does not access PostgreSQL, contains no frontend or NestJS code,
and does not retrain, tune or replace anything.

```
ml/
  app/
    main.py        bootstrap: FastAPI app with /health (structure phase)
    config.py      paths from environment, falling back to the repository layout
    api/           HTTP routes (POST /predict to be added in roadmap step 1)
    schemas/       request / response models
    services/      thin wrapper around predict.ComplaintRouter -- no re-implementation
  model/           NOT the artifact: a README recording where the artifact is (see below)
  tests/           contract tests to be added in step 1
  requirements.txt web layer only; ML pins come from the repository root
  Dockerfile       built from the repository root so src/ and models/primary/ are included
```

## The model artifact

The required layout lists `ml/model/complaint_pipeline.joblib` and
`ml/model/metadata.json`. The real files are
`models/primary/complaint_pipeline.joblib` and
`models/primary/model_metadata.json` at the repository root, produced by
`src/finalize_model.py` and audited in `EXPERIMENT_CONFIG.md`. **They were not
copied or moved.** `app/config.py` resolves them from `MODEL_PATH` /
`METADATA_PATH` (set by docker-compose) or, when unset, from the repository
layout. See `model/README.md` for the integration options awaiting approval.

## Contract (to implement in step 1)

`POST /predict` `{ "text": "<complaint as typed>" }` →

```json
{
  "predicted_category": "Waste & Sanitation",
  "confidence": 0.93,
  "confidence_type": "calibrated_probability",
  "needs_manual_review": false,
  "review_reason": null,
  "predicted_department": "Sanitation Department",
  "normalized_text": "...",
  "model_name": "linear_svm",
  "model_version": "linear_svm@2026-09-20T22:50:32+00:00",
  "model_artifact_sha256": "...",
  "threshold_used": 0.65
}
```

Every field is what `predict.ComplaintRouter.predict` already returns, plus
the model identity that `src/feedback/service.py` already computes. The
threshold is read from metadata and is never an input.
