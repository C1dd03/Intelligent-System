# services

`predictor.py` — `PredictionService`: verifies the artifact, imports
`predict.ComplaintRouter` from the repository's `src/` and instantiates it
once, computes the model identity the same way `src/feedback/service.py`
does, and renames the router's result keys to the contract's names while
adding `latency_ms` and `predicted_at_utc`. No re-implementation of
preprocessing, scoring, thresholding or routing.
