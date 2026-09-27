# health

Structure phase: empty on purpose.

`GET /api/health` (liveness) and `GET /api/ready` (readiness: database reachable, ML service /health OK and its artifact hash equal to ml/model/MODEL_MANIFEST.json). Used by the frontend's status indicator and by operators checking a local start-up.
