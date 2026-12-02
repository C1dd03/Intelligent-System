# Candidate selection on the development half (benchmark v1)

Written 2026-12-02T15:11:10+00:00 by `src/candidate_model.py select`, from the development-half reports of `src/benchmark_evaluation.py` (deployed model: `benchmark_v1_current__dev`, Phase 1B; candidates: `benchmark_v1_<V>__dev`). Evaluation only: nothing is deployed. Public NYC 311 service-request scope, not university data.

## Rule (U9 step 3, fixed before scoring)

- Among the refitted candidates, choose the one with the highest development macro-F1.
- It must beat the deployed model's development macro-F1 (0.6127) by at least 0.03. Otherwise: no candidate, and the sealed half is not scored.

## Development results (158 items: 149 in scope, 9 out of scope)

| Model | Guard macro-F1 (split B) | Accuracy | Macro-F1 [bootstrap 95%] | Δ macro-F1 vs V0 | Routed at 0.65 | Right among routed | Routed and wrong | Out of scope referred | Mean OOV share | No active word feature |
|---|---|---|---|---|---|---|---|---|---|---|
| V0 (deployed) | 0.8078 (record) | 61.7% (92/149) [53.7–69.2] | 0.6127 [0.523–0.685] | – | 116/149 = 77.9% | 82/116 = 70.7% [61.9–78.2] | 34 | 2/9 | 56.4% | 7 |
| V1 | 0.7662 (fails) | not refitted | | | | | | | | |
| V2 | 0.8128 | 84.6% (126/149) [77.9–89.5] | 0.8468 [0.785–0.898] | +0.2341 | 134/149 = 89.9% | 119/134 = 88.8% [82.4–93.1] | 15 | 3/9 | 38.2% | 2 |
| V3 | 0.7965 | 77.2% (115/149) [69.8–83.2] | 0.7720 [0.698–0.829] | +0.1593 | 127/149 = 85.2% | 108/127 = 85.0% [77.8–90.2] | 19 | 3/9 | 38.2% | 2 |

Accuracy intervals are Wilson 95%; macro-F1 intervals are a bootstrap over items (2,000 resamples, seed 42). Accuracy counts the top category whether or not the item was referred, as split B did. The OOV share and the no-active-feature count use each model's own word vectorizer; character n-grams are not counted.

## Per-category recall on the development half

| Category | V0 (deployed) | V2 | V3 |
|---|---|---|---|
| Building Maintenance | 10/15 | 12/15 | 12/15 |
| Graffiti & Vandalism | 5/15 | 8/15 | 5/15 |
| Noise & Disturbance | 5/15 | 12/15 | 12/15 |
| Parking & Vehicles | 9/15 | 14/15 | 12/15 |
| Parks & Grounds | 14/15 | 14/15 | 14/15 |
| Public Health & Pests | 12/15 | 15/15 | 14/15 |
| Road Infrastructure | 10/15 | 12/15 | 12/15 |
| Street Lighting & Signals | 14/14 | 14/14 | 13/14 |
| Waste & Sanitation | 5/15 | 13/15 | 13/15 |
| Water & Sewer | 8/15 | 12/15 | 8/15 |

## Paired with the deployed model (in-scope items; informational, not the rule)

| Candidate | Accuracy difference | Paired bootstrap 95% | Deployed right, candidate wrong | Candidate right, deployed wrong | Exact McNemar p |
|---|---|---|---|---|---|
| V2 | +22.8 points | [+16.1, +29.5] | 1 | 35 | 0.0000 |
| V3 | +15.4 points | [+8.7, +22.2] | 5 | 28 | 0.0001 |

## Decision

**Chosen: V2.** It has the highest development macro-F1 (0.8468), +0.2341 above the deployed model's 0.6127, which meets the required 0.03. Ranking by development macro-F1: V2 0.8468, V3 0.7720.

Next (U11): one scoring of the sealed half with `python src/benchmark_evaluation.py --half sealed --final --candidate models/candidates/V2`.

## Caveats

- The development half informed the hand-written resident vocabulary used by V2 and V3 (`src/resident_vocabulary.py` lists the 149 ids), so their development scores are optimistic. V1 used no development information. The sealed half, which no one has read, is the fair test.
- 149 in-scope items: differences of a few points are within noise, and per-category figures rest on 14–15 items each.
- The text is synthetic resident-style wording, not real complaints.

## Threshold curve on the development half (exploratory)

Exploratory only, on the 0.00–0.95 grid of `finalize_model.tune_threshold`, in-scope items. No threshold is chosen or changed; every model is measured at 0.65.

| Threshold | V0 (deployed) coverage / accuracy | V2 coverage / accuracy | V3 coverage / accuracy |
|---|---|---|---|
| 0.00 | 100.0% / 61.7% | 100.0% / 84.6% | 100.0% / 77.2% |
| 0.05 | 100.0% / 61.7% | 100.0% / 84.6% | 100.0% / 77.2% |
| 0.10 | 100.0% / 61.7% | 100.0% / 84.6% | 100.0% / 77.2% |
| 0.15 | 100.0% / 61.7% | 100.0% / 84.6% | 100.0% / 77.2% |
| 0.20 | 100.0% / 61.7% | 100.0% / 84.6% | 100.0% / 77.2% |
| 0.25 | 100.0% / 61.7% | 100.0% / 84.6% | 100.0% / 77.2% |
| 0.30 | 100.0% / 61.7% | 100.0% / 84.6% | 100.0% / 77.2% |
| 0.35 | 98.7% / 61.9% | 99.3% / 85.1% | 100.0% / 77.2% |
| 0.40 | 96.6% / 62.5% | 98.7% / 85.7% | 96.6% / 78.5% |
| 0.45 | 90.6% / 65.2% | 98.0% / 85.6% | 96.0% / 79.0% |
| 0.50 | 89.3% / 66.2% | 94.6% / 86.5% | 92.6% / 81.9% |
| 0.55 | 86.6% / 67.4% | 91.3% / 88.2% | 88.6% / 84.9% |
| 0.60 | 81.9% / 68.8% | 90.6% / 88.9% | 87.2% / 84.6% |
| 0.65 | 77.8% / 70.7% | 89.9% / 88.8% | 85.2% / 85.0% |
| 0.70 | 72.5% / 69.4% | 85.9% / 88.3% | 82.5% / 85.4% |
| 0.75 | 67.8% / 70.3% | 81.2% / 88.4% | 77.8% / 87.1% |
| 0.80 | 63.8% / 71.6% | 80.5% / 88.3% | 75.2% / 86.6% |
| 0.85 | 62.4% / 73.1% | 76.5% / 90.3% | 69.8% / 88.5% |
| 0.90 | 55.0% / 76.8% | 71.8% / 92.5% | 65.1% / 90.7% |
| 0.95 | 49.0% / 78.1% | 67.1% / 94.0% | 58.4% / 90.8% |
