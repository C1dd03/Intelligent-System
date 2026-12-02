# Candidate guard: split B (descriptor-disjoint), uncalibrated

Written 2026-12-02T14:58:41+00:00 by `src/candidate_model.py guard --report` from `candidate_guard__V1.json`, `__V2.json` and `__V3.json`. Evaluation only: nothing is deployed. Public NYC 311 service-request data, not university data.

## What was run

- Each candidate was fitted **uncalibrated** on split B's training part (143,984 rows, `train_models.split_descriptor_disjoint`, seed 42) and scored on its test part (59,016 rows). The test part is the recorded split B (its labels equal `models/primary/predictions__descriptor_disjoint.csv` row for row; descriptor overlap 0, text overlap 0).
- V2 and V3 were trained on the training part augmented with the hand-written resident vocabulary (`src/resident_vocabulary.py`, knowledge added by hand); the test part was not augmented.
- Rule (U9): a candidate passes if its macro-F1 is at least **0.7878**, the deployed model's split-B 0.8078 minus 0.02.
- **For V2 and V3 the guard is optimistic.** The word lists are written per complaint type, and split B tests unseen descriptors of those same types, so the appended terms can carry the label into held-out descriptors. It is reported only as a check for regressions, not as evidence of generalisation.
- Fits ran one at a time, one fit per process, each under a 60-minute limit.

## Results

| Model | Features | Augmented | Accuracy | Macro-F1 | Passes | Fit (s) | Vocabulary (word + char) |
|---|---|---|---|---|---|---|---|
| V0 (deployed configuration, split-B record) | word | no | 0.7232 | 0.8078 | reference | 123.4 | – |
| V1 | word + char | no | 0.6544 | 0.7662 | **no** | 493.1 | 2,408 + 6,974 char |
| V2 | word | yes | 0.7466 | 0.8128 | **yes** | 42.9 | 6,113 |
| V3 | word + char | yes | 0.7384 | 0.7965 | **yes** | 250.2 | 6,113 + 8,560 char |

Passing: V2, V3.

## Per-category F1 on split B

| Category | V0 | V1 | V2 | V3 |
|---|---|---|---|---|
| Building Maintenance | 0.7249 | 0.7258 | 0.7249 | 0.7257 |
| Graffiti & Vandalism | 1.0000 | 1.0000 | 0.8867 | 0.9656 |
| Noise & Disturbance | 0.8548 | 0.8351 | 0.8702 | 0.8702 |
| Parking & Vehicles | 0.9478 | 0.7994 | 0.9987 | 0.9991 |
| Parks & Grounds | 0.9368 | 0.8420 | 0.9292 | 0.7341 |
| Public Health & Pests | 0.7906 | 0.4873 | 0.7906 | 0.7314 |
| Road Infrastructure | 0.5715 | 0.6337 | 0.6290 | 0.6655 |
| Street Lighting & Signals | 0.8177 | 0.9731 | 0.8486 | 0.8532 |
| Waste & Sanitation | 0.4457 | 0.3774 | 0.4621 | 0.4320 |
| Water & Sewer | 0.9883 | 0.9883 | 0.9883 | 0.9883 |

## Fits

| Variant | Started (UTC) | Fit (s) | Predict (s) | Convergence warnings | Rows fitted | Rows augmented |
|---|---|---|---|---|---|---|
| V1 | 2026-12-02T14:45:23+00:00 | 493.1 | 6.4 | 0 | 143,984 | – |
| V2 | 2026-12-02T14:44:32+00:00 | 42.9 | 0.6 | 0 | 143,984 | 43,212 (30.0%) in 842 of 1,010 texts |
| V3 | 2026-12-02T14:53:58+00:00 | 250.2 | 6.7 | 0 | 143,984 | 43,212 (30.0%) in 842 of 1,010 texts |

scikit-learn 1.9.1, Python 3.13.14. V0's fit time is the recorded split-B Linear SVM fit (`model_comparison.csv`); it was not refitted.
