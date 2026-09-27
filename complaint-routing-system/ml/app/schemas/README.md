# schemas

Structure phase: empty. Planned pydantic models:

- PredictRequest { text: str }
- PredictResponse { predicted_category, confidence, confidence_type, needs_manual_review, review_reason, predicted_department, normalized_text, model_name, model_version, model_artifact_sha256, threshold_used }
