# api

`routes.py` — the three HTTP routes: `GET /health`, `GET /model`,
`POST /predict`. Handlers validate the request shape, enforce the text-size
guard and delegate to `services.PredictionService`; they contain no ML logic.
