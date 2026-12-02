# Resident-style benchmark v1: final comparison on the sealed half

Scored once, 2026-12-02T15:12:44+00:00, by `src/benchmark_evaluation.py --half sealed --final`. Evaluation only: nothing was deployed.

## Comparison (in-scope items)

| Measure | Value |
|---|---|
| Accuracy, deployed model | 63.5% |
| Accuracy, candidate V2 | 74.3% |
| Difference (candidate − deployed) | +10.8 points, paired bootstrap 95% interval [+4.7, +16.9] |
| Deployed right, candidate wrong | 3 |
| Candidate right, deployed wrong | 19 |
| Exact two-sided McNemar p | 0.0009 |

With about 150 sealed items, overall differences smaller than about 7–10 points cannot be told apart from noise; per-category figures from 14–15 items are rougher still.

## What was scored

- Benchmark v1, sealed half: 158 items (sha256 `67c389c61e525befdf6474d6e42d59b5b22a65c4a7f6d7d679b36e267b3cdd07`), locked 2026-12-02T10:15:11+00:00; 316 items in all.
- Synthetic resident-style text, not real complaints. Drafted on 2 December 2026 by an AI assistant (Claude) from the seeded cells, without loading or running any model. Before drafting, the same session had read the project's evaluation reports in reports/metrics/, including the error analysis (error_analysis.md) and the demonstration-sentence report (demo_attribution.md), so it knew the deployed model's weak categories. Items were written from their cells, not aimed at those weaknesses or around them, but the influence cannot be ruled out. Candidate models are therefore built in a different session.
- Owner review: The owner reviewed the 61 rows that carry a note, using a second AI session's recommendations: 4 were deleted and the other 57 stay as drafted. The remaining 259 rows were accepted as drafted without row-by-row review. The owner deleted 4 cells (NLB1-051, NLB1-109, NLB1-111, NLB1-240) and relabelled 0; owner_check was filled by the assistant, on the owner's written instruction of 2 December 2026 (the owner did not edit the file). The id lists are in the manifest.

## Deployed model

`models/primary/complaint_pipeline.joblib` (sha256 `eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25`), threshold 0.65, confidence type calibrated_probability.

- **Right category:** 94 of 148 in-scope complaints, 63.5% (95% interval [55.5–70.8]). Macro-F1 0.629 (bootstrap 95% interval 0.536–0.701).
- **At the 0.65 threshold:** 125 of 148 would be routed automatically (84.5%); 87 of those are right, 69.6% [61.1–77.0]. So 38 complaints would go to the wrong office without review, and 23 would go to manual review (7 of them with the right top category).
- **Weakest categories (recall):** Graffiti & Vandalism 4/15, mostly to Street Lighting & Signals (4) and Building Maintenance (2); Noise & Disturbance 6/15, mostly to Street Lighting & Signals (5) and Parks & Grounds (2); Parking & Vehicles 8/15, mostly to Parks & Grounds (3).
- **Confidence:** at 0.90 or above, 66 of 89 are right (74.2% [64.2–82.1]); below 0.65, 7 of 23 (30.4% [15.6–50.9]).
- **Out of scope:** 4 of 10 referred (40.0% [16.8–68.7]); routed: Building Maintenance 2, Noise & Disturbance 2, Parks & Grounds 2.
- **Vocabulary:** on average 53.0% of an in-scope item's words are unknown to the model; 3 items have no known word or word pair at all.

### Overall (in-scope items)

| Measure | Value | 95% interval |
|---|---|---|
| Accuracy (top category) | 63.5% (94/148) | Wilson [55.5–70.8]; bootstrap [55.4–70.9] |
| Macro-F1 | 0.6289 | bootstrap 0.5358–0.7012 |
| Macro precision / recall | 0.7046 / 0.6352 |  |

A complaint counts as right when its top category is right, whether or not it was referred, as split B did.

### At the threshold (0.65)

| Measure | Value | 95% interval |
|---|---|---|
| Routed automatically | 125/148 = 84.5% | [77.8–89.4] |
| Right among routed | 87/125 = 69.6% | [61.1–77.0] |
| Routed and wrong | 38 |  |
| Referred | 23 |  |
| Referred but right (top category) | 7 |  |
| Referred and wrong | 16 |  |

### Reliability (in-scope items)

| Confidence band | Items | Mean confidence | Observed accuracy | 95% interval |
|---|---|---|---|---|
| 0.00-0.50 | 15 | 0.405 | 20.0% (3/15) | [7.0–45.2] |
| 0.50-0.65 | 8 | 0.578 | 50.0% (4/8) | [21.5–78.5] |
| 0.65-0.80 | 20 | 0.729 | 45.0% (9/20) | [25.8–65.8] |
| 0.80-0.90 | 16 | 0.864 | 75.0% (12/16) | [50.5–89.8] |
| 0.90-1.00 | 89 | 0.975 | 74.2% (66/89) | [64.2–82.1] |

### Per category (in-scope items)

| Category | Items | Recall | 95% | Predicted | Precision | 95% |
|---|---|---|---|---|---|---|
| Building Maintenance | 15 | 73.3% (11/15) | [48.0–89.1] | 23 | 47.8% (11/23) | [29.2–67.0] |
| Graffiti & Vandalism | 15 | 26.7% (4/15) | [10.9–52.0] | 4 | 100.0% (4/4) | [51.0–100.0] |
| Noise & Disturbance | 15 | 40.0% (6/15) | [19.8–64.3] | 9 | 66.7% (6/9) | [35.4–87.9] |
| Parking & Vehicles | 15 | 53.3% (8/15) | [30.1–75.2] | 9 | 88.9% (8/9) | [56.5–98.0] |
| Parks & Grounds | 15 | 93.3% (14/15) | [70.2–98.8] | 23 | 60.9% (14/23) | [40.8–77.8] |
| Public Health & Pests | 14 | 64.3% (9/14) | [38.8–83.7] | 13 | 69.2% (9/13) | [42.4–87.3] |
| Road Infrastructure | 14 | 64.3% (9/14) | [38.8–83.7] | 16 | 56.2% (9/16) | [33.2–76.9] |
| Street Lighting & Signals | 15 | 73.3% (11/15) | [48.0–89.1] | 25 | 44.0% (11/25) | [26.7–62.9] |
| Waste & Sanitation | 15 | 66.7% (10/15) | [41.7–84.8] | 11 | 90.9% (10/11) | [62.3–98.4] |
| Water & Sewer | 15 | 80.0% (12/15) | [54.8–93.0] | 15 | 80.0% (12/15) | [54.8–93.0] |

### Most frequent confusions

| Actual | Predicted | Items | % of actual |
|---|---|---|---|
| Noise & Disturbance | Street Lighting & Signals | 5 | 33.3% |
| Graffiti & Vandalism | Street Lighting & Signals | 4 | 26.7% |
| Parking & Vehicles | Parks & Grounds | 3 | 20.0% |
| Graffiti & Vandalism | Building Maintenance | 2 | 13.3% |
| Road Infrastructure | Street Lighting & Signals | 2 | 14.3% |
| Water & Sewer | Road Infrastructure | 2 | 13.3% |
| Building Maintenance | Street Lighting & Signals | 2 | 13.3% |
| Graffiti & Vandalism | Public Health & Pests | 2 | 13.3% |
| Noise & Disturbance | Parks & Grounds | 2 | 13.3% |
| Noise & Disturbance | Building Maintenance | 2 | 13.3% |

### Out-of-scope items (label none)

4 of 10 referred to manual review (40.0% [16.8–68.7]). Routed to: Building Maintenance (2), Noise & Disturbance (2), Parks & Grounds (2).

### By style (in-scope items)

| Style | Items | Accuracy | 95% interval |
|---|---|---|---|
| short | 49 | 59.2% (29/49) | [45.2–71.8] |
| medium | 49 | 71.4% (35/49) | [57.6–82.2] |
| long | 50 | 60.0% (30/50) | [46.2–72.4] |

### Vocabulary coverage (word vectorizer)

- Mean share of an item's words that are out of vocabulary: 53.0% in scope, 69.1% out of scope.
- Items with at least one out-of-vocabulary word: 154.
- Items with no active word feature: 3 (NLB1-015, NLB1-086, NLB1-101).
- Most frequent out-of-vocabulary words (items containing them): block (23), night (22), people (13), corner (12), like (10), keeps (9), weeks (9), come (8), going (8), near (8), morning (7), landlord (7), week (7), month (7), old (7), bags (6), right (6), getting (6), ve (6), coming (6), cars (6), sitting (5), neighbor (5), clean (5), red (5).

## Candidate V2

`models/candidates/V2/complaint_pipeline.joblib` (sha256 `0ed1dbfc3d32cf679b31f0b18ad607ebb7009d02696e433326160899c58c05b2`), threshold 0.65, confidence type calibrated_probability.

- **Right category:** 110 of 148 in-scope complaints, 74.3% (95% interval [66.7–80.7]). Macro-F1 0.742 (bootstrap 95% interval 0.663–0.809).
- **At the 0.65 threshold:** 129 of 148 would be routed automatically (87.2%); 102 of those are right, 79.1% [71.3–85.2]. So 27 complaints would go to the wrong office without review, and 19 would go to manual review (8 of them with the right top category).
- **Weakest categories (recall):** Graffiti & Vandalism 5/15, mostly to Building Maintenance (4) and Public Health & Pests (2); Public Health & Pests 9/14, mostly to Building Maintenance (3); Noise & Disturbance 10/15, mostly to Building Maintenance (2) and Street Lighting & Signals (2).
- **Confidence:** at 0.90 or above, 85 of 101 are right (84.2% [75.8–90.0]); below 0.65, 8 of 19 (42.1% [23.1–63.7]).
- **Out of scope:** 2 of 10 referred (20.0% [5.7–51.0]); routed: Building Maintenance 2, Noise & Disturbance 2, Waste & Sanitation 2, Parks & Grounds 1, Road Infrastructure 1.
- **Vocabulary:** on average 41.9% of an in-scope item's words are unknown to the model; 0 items have no known word or word pair at all.

### Overall (in-scope items)

| Measure | Value | 95% interval |
|---|---|---|
| Accuracy (top category) | 74.3% (110/148) | Wilson [66.7–80.7]; bootstrap [66.9–81.8] |
| Macro-F1 | 0.7423 | bootstrap 0.6626–0.8087 |
| Macro precision / recall | 0.8073 / 0.7424 |  |

A complaint counts as right when its top category is right, whether or not it was referred, as split B did.

### At the threshold (0.65)

| Measure | Value | 95% interval |
|---|---|---|
| Routed automatically | 129/148 = 87.2% | [80.8–91.6] |
| Right among routed | 102/129 = 79.1% | [71.3–85.2] |
| Routed and wrong | 27 |  |
| Referred | 19 |  |
| Referred but right (top category) | 8 |  |
| Referred and wrong | 11 |  |

### Reliability (in-scope items)

| Confidence band | Items | Mean confidence | Observed accuracy | 95% interval |
|---|---|---|---|---|
| 0.00-0.50 | 3 | 0.359 | 0.0% (0/3) | [0.0–56.1] |
| 0.50-0.65 | 16 | 0.578 | 50.0% (8/16) | [28.0–72.0] |
| 0.65-0.80 | 15 | 0.726 | 53.3% (8/15) | [30.1–75.2] |
| 0.80-0.90 | 13 | 0.862 | 69.2% (9/13) | [42.4–87.3] |
| 0.90-1.00 | 101 | 0.978 | 84.2% (85/101) | [75.8–90.0] |

### Per category (in-scope items)

| Category | Items | Recall | 95% | Predicted | Precision | 95% |
|---|---|---|---|---|---|---|
| Building Maintenance | 15 | 86.7% (13/15) | [62.1–96.3] | 27 | 48.1% (13/27) | [30.7–66.0] |
| Graffiti & Vandalism | 15 | 33.3% (5/15) | [15.2–58.3] | 5 | 100.0% (5/5) | [56.6–100.0] |
| Noise & Disturbance | 15 | 66.7% (10/15) | [41.7–84.8] | 10 | 100.0% (10/10) | [72.2–100.0] |
| Parking & Vehicles | 15 | 73.3% (11/15) | [48.0–89.1] | 11 | 100.0% (11/11) | [74.1–100.0] |
| Parks & Grounds | 15 | 100.0% (15/15) | [79.6–100.0] | 20 | 75.0% (15/20) | [53.1–88.8] |
| Public Health & Pests | 14 | 64.3% (9/14) | [38.8–83.7] | 11 | 81.8% (9/11) | [52.3–94.9] |
| Road Infrastructure | 14 | 71.4% (10/14) | [45.4–88.3] | 15 | 66.7% (10/15) | [41.7–84.8] |
| Street Lighting & Signals | 15 | 80.0% (12/15) | [54.8–93.0] | 21 | 57.1% (12/21) | [36.5–75.5] |
| Waste & Sanitation | 15 | 86.7% (13/15) | [62.1–96.3] | 14 | 92.9% (13/14) | [68.5–98.7] |
| Water & Sewer | 15 | 80.0% (12/15) | [54.8–93.0] | 14 | 85.7% (12/14) | [60.1–96.0] |

### Most frequent confusions

| Actual | Predicted | Items | % of actual |
|---|---|---|---|
| Graffiti & Vandalism | Building Maintenance | 4 | 26.7% |
| Public Health & Pests | Building Maintenance | 3 | 21.4% |
| Graffiti & Vandalism | Public Health & Pests | 2 | 13.3% |
| Building Maintenance | Street Lighting & Signals | 2 | 13.3% |
| Noise & Disturbance | Building Maintenance | 2 | 13.3% |
| Parking & Vehicles | Parks & Grounds | 2 | 13.3% |
| Noise & Disturbance | Street Lighting & Signals | 2 | 13.3% |
| Graffiti & Vandalism | Street Lighting & Signals | 2 | 13.3% |
| Street Lighting & Signals | Building Maintenance | 2 | 13.3% |
| Water & Sewer | Road Infrastructure | 2 | 13.3% |

### Out-of-scope items (label none)

2 of 10 referred to manual review (20.0% [5.7–51.0]). Routed to: Building Maintenance (2), Noise & Disturbance (2), Waste & Sanitation (2), Parks & Grounds (1), Road Infrastructure (1).

### By style (in-scope items)

| Style | Items | Accuracy | 95% interval |
|---|---|---|---|
| short | 49 | 77.6% (38/49) | [64.1–87.0] |
| medium | 49 | 83.7% (41/49) | [71.0–91.5] |
| long | 50 | 62.0% (31/50) | [48.2–74.1] |

### Vocabulary coverage (word vectorizer)

- Mean share of an item's words that are out of vocabulary: 41.9% in scope, 58.2% out of scope.
- Items with at least one out-of-vocabulary word: 150.
- Items with no active word feature: 0.
- Most frequent out-of-vocabulary words (items containing them): block (23), people (13), corner (12), like (10), keeps (9), weeks (9), come (8), going (8), near (8), morning (7), week (7), month (7), right (6), getting (6), ve (6), coming (6), cars (6), sitting (5), clean (5), theres (5), past (4), smells (4), gets (4), hour (4), big (4).
