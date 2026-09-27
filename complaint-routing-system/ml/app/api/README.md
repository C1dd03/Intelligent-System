# api

Structure phase: no routes beyond /health in main.py.

Planned (roadmap step 1): `POST /predict` -> wraps `predict.ComplaintRouter.predict` from the repository's src/ unchanged; `GET /health`.
The threshold is read from model metadata and is never an input.
