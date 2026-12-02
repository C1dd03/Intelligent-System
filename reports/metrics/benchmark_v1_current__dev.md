# Resident-style benchmark v1: the deployed model on the dev half

Scored 2026-12-02T10:20:38+00:00 by `src/benchmark_evaluation.py`. Evaluation only: nothing was trained or changed. Public NYC 311 service-request scope, not university data.

## In plain words

- **Right category:** 92 of 149 in-scope complaints, 61.7% (95% interval [53.7–69.2]). Macro-F1 0.613 (bootstrap 95% interval 0.523–0.685).
- **At the 0.65 threshold:** 116 of 149 would be routed automatically (77.9%); 82 of those are right, 70.7% [61.8–78.2]. So 34 complaints would go to the wrong office without review, and 33 would go to manual review (10 of them with the right top category).
- **Weakest categories (recall):** Graffiti & Vandalism 5/15, mostly to Street Lighting & Signals (3) and Building Maintenance (3); Noise & Disturbance 5/15, mostly to Building Maintenance (5) and Street Lighting & Signals (3); Waste & Sanitation 5/15, mostly to Public Health & Pests (4) and Building Maintenance (3).
- **Confidence:** at 0.90 or above, 63 of 82 are right (76.8% [66.6–84.6]); below 0.65, 10 of 33 (30.3% [17.4–47.3]).
- **Out of scope:** 2 of 9 referred (22.2% [6.3–54.7]); routed: Building Maintenance 2, Parks & Grounds 2, Noise & Disturbance 1, Public Health & Pests 1, Road Infrastructure 1.
- **Vocabulary:** on average 56.4% of an in-scope item's words are unknown to the model; 7 items have no known word or word pair at all.

These sentences are generated from the tables below.

## What was scored

- Benchmark v1, dev half: 158 items (sha256 `dd430b315174847eefc20010c8d97dda021592930899694ec61bdf08f9de3bf6`), locked 2026-12-02T10:15:11+00:00; 316 items in all.
- Synthetic resident-style text, not real complaints. Drafted on 2 December 2026 by an AI assistant (Claude) from the seeded cells, without loading or running any model. Before drafting, the same session had read the project's evaluation reports in reports/metrics/, including the error analysis (error_analysis.md) and the demonstration-sentence report (demo_attribution.md), so it knew the deployed model's weak categories. Items were written from their cells, not aimed at those weaknesses or around them, but the influence cannot be ruled out. Candidate models are therefore built in a different session.
- Owner review: The owner reviewed the 61 rows that carry a note, using a second AI session's recommendations: 4 were deleted and the other 57 stay as drafted. The remaining 259 rows were accepted as drafted without row-by-row review. The owner deleted 4 cells (NLB1-051, NLB1-109, NLB1-111, NLB1-240) and relabelled 0; owner_check was filled by the assistant, on the owner's written instruction of 2 December 2026 (the owner did not edit the file). The id lists are in the manifest.
- Model: `models\primary\complaint_pipeline.joblib` (sha256 `eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25`), threshold 0.65, confidence type calibrated_probability, scored through `predict.ComplaintRouter` (scikit-learn 1.9.1).

## Beside split B (indicative only)

| Measure | Split B (descriptor-disjoint) | This benchmark | 95% interval |
|---|---|---|---|
| Accuracy (top category) | 72.3% | 61.7% | [53.7–69.2] |
| Routed at 0.65 | 87.1% | 77.9% | [70.5–83.8] |
| Right among routed | 80.7% | 70.7% | [61.8–78.2] |

Split B scores held-out NYC 311 picklist text (descriptor + descriptor_2 + location_type) whose descriptors were never seen in training; this benchmark scores hand-written resident sentences. The text, the size (59,016 rows in 88 descriptor groups versus about 150 items) and the label source differ, so the comparison is only indicative. The split-B accuracy is the uncalibrated Linear SVM's (model_comparison.csv); the routing figures are the calibrated split-B model's at 0.65 (confidence_threshold_curve.csv).

## Overall (in-scope items)

| Measure | Value | 95% interval |
|---|---|---|
| Accuracy (top category) | 61.7% (92/149) | Wilson [53.7–69.2]; bootstrap [53.7–69.1] |
| Macro-F1 | 0.6127 | bootstrap 0.5234–0.6846 |
| Macro precision / recall | 0.7189 / 0.6200 |  |

A complaint counts as right when its top category is right, whether or not it was referred, as split B did.

## At the threshold (0.65)

| Measure | Value | 95% interval |
|---|---|---|
| Routed automatically | 116/149 = 77.9% | [70.5–83.8] |
| Right among routed | 82/116 = 70.7% | [61.8–78.2] |
| Routed and wrong | 34 |  |
| Referred | 33 |  |
| Referred but right (top category) | 10 |  |
| Referred and wrong | 23 |  |

## Reliability (in-scope items)

| Confidence band | Items | Mean confidence | Observed accuracy | 95% interval |
|---|---|---|---|---|
| 0.00-0.50 | 16 | 0.410 | 25.0% (4/16) | [10.2–49.5] |
| 0.50-0.65 | 17 | 0.574 | 35.3% (6/17) | [17.3–58.7] |
| 0.65-0.80 | 21 | 0.717 | 66.7% (14/21) | [45.4–82.8] |
| 0.80-0.90 | 13 | 0.868 | 38.5% (5/13) | [17.7–64.5] |
| 0.90-1.00 | 82 | 0.984 | 76.8% (63/82) | [66.6–84.6] |

## Per category (in-scope items)

| Category | Items | Recall | 95% | Predicted | Precision | 95% |
|---|---|---|---|---|---|---|
| Building Maintenance | 15 | 66.7% (10/15) | [41.7–84.8] | 30 | 33.3% (10/30) | [19.2–51.2] |
| Graffiti & Vandalism | 15 | 33.3% (5/15) | [15.2–58.3] | 5 | 100.0% (5/5) | [56.6–100.0] |
| Noise & Disturbance | 15 | 33.3% (5/15) | [15.2–58.3] | 8 | 62.5% (5/8) | [30.6–86.3] |
| Parking & Vehicles | 15 | 60.0% (9/15) | [35.7–80.2] | 10 | 90.0% (9/10) | [59.6–98.2] |
| Parks & Grounds | 15 | 93.3% (14/15) | [70.2–98.8] | 20 | 70.0% (14/20) | [48.1–85.5] |
| Public Health & Pests | 15 | 80.0% (12/15) | [54.8–93.0] | 20 | 60.0% (12/20) | [38.7–78.1] |
| Road Infrastructure | 15 | 66.7% (10/15) | [41.7–84.8] | 12 | 83.3% (10/12) | [55.2–95.3] |
| Street Lighting & Signals | 14 | 100.0% (14/14) | [78.5–100.0] | 29 | 48.3% (14/29) | [31.4–65.6] |
| Waste & Sanitation | 15 | 33.3% (5/15) | [15.2–58.3] | 7 | 71.4% (5/7) | [35.9–91.8] |
| Water & Sewer | 15 | 53.3% (8/15) | [30.1–75.2] | 8 | 100.0% (8/8) | [67.6–100.0] |

## Most frequent confusions

| Actual | Predicted | Items | % of actual |
|---|---|---|---|
| Noise & Disturbance | Building Maintenance | 5 | 33.3% |
| Water & Sewer | Building Maintenance | 4 | 26.7% |
| Waste & Sanitation | Public Health & Pests | 4 | 26.7% |
| Noise & Disturbance | Street Lighting & Signals | 3 | 20.0% |
| Graffiti & Vandalism | Street Lighting & Signals | 3 | 20.0% |
| Graffiti & Vandalism | Building Maintenance | 3 | 20.0% |
| Building Maintenance | Public Health & Pests | 3 | 20.0% |
| Waste & Sanitation | Building Maintenance | 3 | 20.0% |
| Water & Sewer | Street Lighting & Signals | 3 | 20.0% |
| Waste & Sanitation | Noise & Disturbance | 2 | 13.3% |

## Out-of-scope items (label none)

2 of 9 referred to manual review (22.2% [6.3–54.7]). Routed to: Building Maintenance (2), Parks & Grounds (2), Noise & Disturbance (1), Public Health & Pests (1), Road Infrastructure (1).

## By style (in-scope items)

| Style | Items | Accuracy | 95% interval |
|---|---|---|---|
| short | 50 | 56.0% (28/50) | [42.3–68.8] |
| medium | 49 | 73.5% (36/49) | [59.7–83.8] |
| long | 50 | 56.0% (28/50) | [42.3–68.8] |

## Vocabulary coverage (word vectorizer)

- Mean share of an item's words that are out of vocabulary: 56.4% in scope, 59.2% out of scope.
- Items with at least one out-of-vocabulary word: 155.
- Items with no active word feature: 7 (NLB1-079, NLB1-103, NLB1-139, NLB1-211, NLB1-277, NLB1-284, NLB1-285).
- Most frequent out-of-vocabulary words (items containing them): night (25), block (20), people (13), cars (12), morning (12), like (11), corner (11), big (10), week (10), near (9), keeps (8), storm (7), days (7), windows (7), kids (7), road (7), old (6), bags (6), walk (6), coming (5), hit (5), come (5), black (5), right (5), just (5).

## Caveats

- About 149 in-scope items: overall figures have intervals about ±7–8 points wide, and per-category figures rest on 14–15 items each, so they are rough.
- The text is synthetic, written by one writer; it shows how the model handles full-sentence wording, not how it performs on real complaints.
- The confidence bands and the threshold figures describe this model only; no threshold is changed or proposed here.
