# tests

Run from the repository root with the service's environment (see `../README.md`):

```
complaint-routing-system/ml/.venv/Scripts/python.exe -m pytest complaint-routing-system/ml/tests -p no:cacheprovider
```

The deployed model is loaded once per session (`conftest.py`), so every test
runs against the real artifact, not a stub.

| File | What it proves |
|---|---|
| `test_contract.py` | `POST /predict` equals `predict.ComplaintRouter.predict` field by field for the CLI demo sentences and edge cases (empty, whitespace, one character, long text); every response validates against `contracts/prediction-record.schema.json`; identity fields come from the metadata and the manifest; the served threshold is the metadata value, not `config.LOW_CONFIDENCE_THRESHOLD`; identity equals `src/feedback/service.py`'s; empty and low-confidence inputs are referred to the fallback department; departments follow `src/routing.py`; repeated calls are deterministic; malformed, extra-field and oversized requests get 422; the API exposes exactly `/health`, `/model`, `/predict`. |
| `test_boundaries.py` | the files on disk match the manifest; a modified artifact, modified metadata, missing artifact or missing manifest is refused and the application does not start; no database client and no training or data-pipeline module is imported by `app/`; the threshold is never read from the environment or the request; `start.ps1` runs the service module bound to 127.0.0.1 by default; `requirements.txt` pins equal the installed versions. |

Test-only dependencies are in `../requirements-dev.txt`.
