# core

`artifact.py` — SHA-256 verification of the model artifact and its metadata
against `../../model/MODEL_MANIFEST.json`. `verify_artifact` raises
`ArtifactMismatchError` on any difference or missing file; `main.py` calls it
before loading the model, so a mismatch stops the service from starting
(ADR 0001).
