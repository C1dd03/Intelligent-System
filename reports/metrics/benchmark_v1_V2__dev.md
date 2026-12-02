# Resident-style benchmark v1: candidate V2 on the dev half

Scored 2026-12-02T15:03:33+00:00 by `src/benchmark_evaluation.py`. Evaluation only: nothing was trained or changed. Public NYC 311 service-request scope, not university data.

## In plain words

- **Right category:** 126 of 149 in-scope complaints, 84.6% (95% interval [77.9–89.5]). Macro-F1 0.847 (bootstrap 95% interval 0.785–0.898).
- **At the 0.65 threshold:** 134 of 149 would be routed automatically (89.9%); 119 of those are right, 88.8% [82.4–93.1]. So 15 complaints would go to the wrong office without review, and 15 would go to manual review (7 of them with the right top category).
- **Weakest categories (recall):** Graffiti & Vandalism 8/15, mostly to Building Maintenance (2) and Public Health & Pests (1); Building Maintenance 12/15, mostly to Public Health & Pests (2) and Street Lighting & Signals (1); Noise & Disturbance 12/15, mostly to Building Maintenance (3).
- **Confidence:** at 0.90 or above, 99 of 107 are right (92.5% [85.9–96.2]); below 0.65, 7 of 15 (46.7% [24.8–69.9]).
- **Out of scope:** 3 of 9 referred (33.3% [12.1–64.6]); routed: Parks & Grounds 2, Building Maintenance 1, Noise & Disturbance 1, Public Health & Pests 1, Road Infrastructure 1.
- **Vocabulary:** on average 38.2% of an in-scope item's words are unknown to the model; 2 items have no known word or word pair at all.

These sentences are generated from the tables below.

## What was scored

- Benchmark v1, dev half: 158 items (sha256 `dd430b315174847eefc20010c8d97dda021592930899694ec61bdf08f9de3bf6`), locked 2026-12-02T10:15:11+00:00; 316 items in all.
- Synthetic resident-style text, not real complaints. Drafted on 2 December 2026 by an AI assistant (Claude) from the seeded cells, without loading or running any model. Before drafting, the same session had read the project's evaluation reports in reports/metrics/, including the error analysis (error_analysis.md) and the demonstration-sentence report (demo_attribution.md), so it knew the deployed model's weak categories. Items were written from their cells, not aimed at those weaknesses or around them, but the influence cannot be ruled out. Candidate models are therefore built in a different session.
- Owner review: The owner reviewed the 61 rows that carry a note, using a second AI session's recommendations: 4 were deleted and the other 57 stay as drafted. The remaining 259 rows were accepted as drafted without row-by-row review. The owner deleted 4 cells (NLB1-051, NLB1-109, NLB1-111, NLB1-240) and relabelled 0; owner_check was filled by the assistant, on the owner's written instruction of 2 December 2026 (the owner did not edit the file). The id lists are in the manifest.
- Model: `models/candidates/V2/complaint_pipeline.joblib` (sha256 `0ed1dbfc3d32cf679b31f0b18ad607ebb7009d02696e433326160899c58c05b2`), threshold 0.65, confidence type calibrated_probability, scored through `predict.ComplaintRouter` (scikit-learn 1.9.1).

## Beside split B (indicative only)

| Measure | Split B (descriptor-disjoint) | This benchmark | 95% interval |
|---|---|---|---|
| Accuracy (top category) | 72.3% | 84.6% | [77.9–89.5] |
| Routed at 0.65 | 87.1% | 89.9% | [84.1–93.8] |
| Right among routed | 80.7% | 88.8% | [82.4–93.1] |

Split B scores held-out NYC 311 picklist text (descriptor + descriptor_2 + location_type) whose descriptors were never seen in training; this benchmark scores hand-written resident sentences. The text, the size (59,016 rows in 88 descriptor groups versus about 150 items) and the label source differ, so the comparison is only indicative. The split-B accuracy is the uncalibrated Linear SVM's (model_comparison.csv); the routing figures are the calibrated split-B model's at 0.65 (confidence_threshold_curve.csv).

## Overall (in-scope items)

| Measure | Value | 95% interval |
|---|---|---|
| Accuracy (top category) | 84.6% (126/149) | Wilson [77.9–89.5]; bootstrap [79.2–89.9] |
| Macro-F1 | 0.8468 | bootstrap 0.7847–0.8982 |
| Macro precision / recall | 0.8765 / 0.8467 |  |

A complaint counts as right when its top category is right, whether or not it was referred, as split B did.

## At the threshold (0.65)

| Measure | Value | 95% interval |
|---|---|---|
| Routed automatically | 134/149 = 89.9% | [84.1–93.8] |
| Right among routed | 119/134 = 88.8% | [82.4–93.1] |
| Routed and wrong | 15 |  |
| Referred | 15 |  |
| Referred but right (top category) | 7 |  |
| Referred and wrong | 8 |  |

## Reliability (in-scope items)

| Confidence band | Items | Mean confidence | Observed accuracy | 95% interval |
|---|---|---|---|---|
| 0.00-0.50 | 8 | 0.437 | 50.0% (4/8) | [21.5–78.5] |
| 0.50-0.65 | 7 | 0.552 | 42.9% (3/7) | [15.8–75.0] |
| 0.65-0.80 | 14 | 0.709 | 92.9% (13/14) | [68.5–98.7] |
| 0.80-0.90 | 13 | 0.848 | 53.8% (7/13) | [29.1–76.8] |
| 0.90-1.00 | 107 | 0.985 | 92.5% (99/107) | [85.9–96.2] |

## Per category (in-scope items)

| Category | Items | Recall | 95% | Predicted | Precision | 95% |
|---|---|---|---|---|---|---|
| Building Maintenance | 15 | 80.0% (12/15) | [54.8–93.0] | 22 | 54.5% (12/22) | [34.7–73.1] |
| Graffiti & Vandalism | 15 | 53.3% (8/15) | [30.1–75.2] | 8 | 100.0% (8/8) | [67.6–100.0] |
| Noise & Disturbance | 15 | 80.0% (12/15) | [54.8–93.0] | 12 | 100.0% (12/12) | [75.8–100.0] |
| Parking & Vehicles | 15 | 93.3% (14/15) | [70.2–98.8] | 15 | 93.3% (14/15) | [70.2–98.8] |
| Parks & Grounds | 15 | 93.3% (14/15) | [70.2–98.8] | 17 | 82.4% (14/17) | [59.0–93.8] |
| Public Health & Pests | 15 | 100.0% (15/15) | [79.6–100.0] | 18 | 83.3% (15/18) | [60.8–94.2] |
| Road Infrastructure | 15 | 80.0% (12/15) | [54.8–93.0] | 13 | 92.3% (12/13) | [66.7–98.6] |
| Street Lighting & Signals | 14 | 100.0% (14/14) | [78.5–100.0] | 18 | 77.8% (14/18) | [54.8–91.0] |
| Waste & Sanitation | 15 | 86.7% (13/15) | [62.1–96.3] | 14 | 92.9% (13/14) | [68.5–98.7] |
| Water & Sewer | 15 | 80.0% (12/15) | [54.8–93.0] | 12 | 100.0% (12/12) | [75.8–100.0] |

## Most frequent confusions

| Actual | Predicted | Items | % of actual |
|---|---|---|---|
| Noise & Disturbance | Building Maintenance | 3 | 20.0% |
| Building Maintenance | Public Health & Pests | 2 | 13.3% |
| Water & Sewer | Building Maintenance | 2 | 13.3% |
| Graffiti & Vandalism | Building Maintenance | 2 | 13.3% |
| Building Maintenance | Street Lighting & Signals | 1 | 6.7% |
| Graffiti & Vandalism | Public Health & Pests | 1 | 6.7% |
| Graffiti & Vandalism | Road Infrastructure | 1 | 6.7% |
| Graffiti & Vandalism | Street Lighting & Signals | 1 | 6.7% |
| Graffiti & Vandalism | Waste & Sanitation | 1 | 6.7% |
| Graffiti & Vandalism | Parks & Grounds | 1 | 6.7% |

## Out-of-scope items (label none)

3 of 9 referred to manual review (33.3% [12.1–64.6]). Routed to: Parks & Grounds (2), Building Maintenance (1), Noise & Disturbance (1), Public Health & Pests (1), Road Infrastructure (1).

## By style (in-scope items)

| Style | Items | Accuracy | 95% interval |
|---|---|---|---|
| short | 50 | 92.0% (46/50) | [81.2–96.8] |
| medium | 49 | 87.8% (43/49) | [75.8–94.3] |
| long | 50 | 74.0% (37/50) | [60.4–84.1] |

## Vocabulary coverage (word vectorizer)

- Mean share of an item's words that are out of vocabulary: 38.2% in scope, 55.4% out of scope.
- Items with at least one out-of-vocabulary word: 145.
- Items with no active word feature: 2 (NLB1-079, NLB1-211).
- Most frequent out-of-vocabulary words (items containing them): block (20), people (13), cars (12), morning (12), like (11), corner (11), big (10), week (10), near (9), keeps (8), days (7), kids (7), coming (5), hit (5), come (5), right (5), just (5), long (5), bedroom (5), going (5), weekend (4), weeks (4), months (4), month (4), came (4).

## Caveats

- About 149 in-scope items: overall figures have intervals about ±7–8 points wide, and per-category figures rest on 14–15 items each, so they are rough.
- The text is synthetic, written by one writer; it shows how the model handles full-sentence wording, not how it performs on real complaints.
- The confidence bands and the threshold figures describe this model only; no threshold is changed or proposed here.
