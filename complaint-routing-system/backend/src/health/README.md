# health

- `GET /api/health` → 200 `{ status: 'ok', service: 'backend' }` (liveness).
- `GET /api/ready` → 200 when every check passes, 503 otherwise:

```
{ status: 'ready' | 'not_ready',
  database:   { ok, error? },                       -- SELECT 1 through the runtime pool
  ml_service: { ok, model_version?, model_artifact_sha256?, threshold_used?, matches_manifest?, error? } }
```

The ML check calls the service's `/health` and compares `model_artifact_sha256`
with `artifact.sha256` in `ml/model/MODEL_MANIFEST.json`, read from the file
(found by walking up from the sources; never copied into code). Errors carry no
credentials. Used by the frontend's status indicator and by operators checking a
local start-up.
