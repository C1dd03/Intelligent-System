# services

Structure phase: empty. Planned: a thin adapter that instantiates `predict.ComplaintRouter` once, computes the model identity the same way `src/feedback/service.py` does, and returns predictions. No re-implementation of preprocessing, scoring, thresholding or routing.
