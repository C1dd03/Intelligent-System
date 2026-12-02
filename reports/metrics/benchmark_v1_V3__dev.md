# Resident-style benchmark v1: candidate V3 on the dev half

Scored 2026-12-02T15:10:56+00:00 by `src/benchmark_evaluation.py`. Evaluation only: nothing was trained or changed. Public NYC 311 service-request scope, not university data.

## In plain words

- **Right category:** 115 of 149 in-scope complaints, 77.2% (95% interval [69.8–83.2]). Macro-F1 0.772 (bootstrap 95% interval 0.698–0.829).
- **At the 0.65 threshold:** 127 of 149 would be routed automatically (85.2%); 108 of those are right, 85.0% [77.8–90.2]. So 19 complaints would go to the wrong office without review, and 22 would go to manual review (7 of them with the right top category).
- **Weakest categories (recall):** Graffiti & Vandalism 5/15, mostly to Building Maintenance (5) and Street Lighting & Signals (2); Water & Sewer 8/15, mostly to Building Maintenance (3); Building Maintenance 12/15, mostly to Street Lighting & Signals (2) and Public Health & Pests (1).
- **Confidence:** at 0.90 or above, 88 of 97 are right (90.7% [83.3–95.0]); below 0.65, 7 of 22 (31.8% [16.4–52.7]).
- **Out of scope:** 3 of 9 referred (33.3% [12.1–64.6]); routed: Building Maintenance 2, Parks & Grounds 2, Public Health & Pests 1, Road Infrastructure 1.
- **Vocabulary:** on average 38.2% of an in-scope item's words are unknown to the model; 2 items have no known word or word pair at all.

These sentences are generated from the tables below.

## What was scored

- Benchmark v1, dev half: 158 items (sha256 `dd430b315174847eefc20010c8d97dda021592930899694ec61bdf08f9de3bf6`), locked 2026-12-02T10:15:11+00:00; 316 items in all.
- Synthetic resident-style text, not real complaints. Drafted on 2 December 2026 by an AI assistant (Claude) from the seeded cells, without loading or running any model. Before drafting, the same session had read the project's evaluation reports in reports/metrics/, including the error analysis (error_analysis.md) and the demonstration-sentence report (demo_attribution.md), so it knew the deployed model's weak categories. Items were written from their cells, not aimed at those weaknesses or around them, but the influence cannot be ruled out. Candidate models are therefore built in a different session.
- Owner review: The owner reviewed the 61 rows that carry a note, using a second AI session's recommendations: 4 were deleted and the other 57 stay as drafted. The remaining 259 rows were accepted as drafted without row-by-row review. The owner deleted 4 cells (NLB1-051, NLB1-109, NLB1-111, NLB1-240) and relabelled 0; owner_check was filled by the assistant, on the owner's written instruction of 2 December 2026 (the owner did not edit the file). The id lists are in the manifest.
- Model: `models/candidates/V3/complaint_pipeline.joblib` (sha256 `bcb55974554e7f42c7137979aa801ad9592490550c7775a58d81074b699afad1`), threshold 0.65, confidence type calibrated_probability, scored through `predict.ComplaintRouter` (scikit-learn 1.9.1).

## Beside split B (indicative only)

| Measure | Split B (descriptor-disjoint) | This benchmark | 95% interval |
|---|---|---|---|
| Accuracy (top category) | 72.3% | 77.2% | [69.8–83.2] |
| Routed at 0.65 | 87.1% | 85.2% | [78.7–90.0] |
| Right among routed | 80.7% | 85.0% | [77.8–90.2] |

Split B scores held-out NYC 311 picklist text (descriptor + descriptor_2 + location_type) whose descriptors were never seen in training; this benchmark scores hand-written resident sentences. The text, the size (59,016 rows in 88 descriptor groups versus about 150 items) and the label source differ, so the comparison is only indicative. The split-B accuracy is the uncalibrated Linear SVM's (model_comparison.csv); the routing figures are the calibrated split-B model's at 0.65 (confidence_threshold_curve.csv).

## Overall (in-scope items)

| Measure | Value | 95% interval |
|---|---|---|
| Accuracy (top category) | 77.2% (115/149) | Wilson [69.8–83.2]; bootstrap [70.5–83.2] |
| Macro-F1 | 0.7720 | bootstrap 0.6979–0.8290 |
| Macro precision / recall | 0.8407 / 0.7729 |  |

A complaint counts as right when its top category is right, whether or not it was referred, as split B did.

## At the threshold (0.65)

| Measure | Value | 95% interval |
|---|---|---|
| Routed automatically | 127/149 = 85.2% | [78.7–90.0] |
| Right among routed | 108/127 = 85.0% | [77.8–90.2] |
| Routed and wrong | 19 |  |
| Referred | 22 |  |
| Referred but right (top category) | 7 |  |
| Referred and wrong | 15 |  |

## Reliability (in-scope items)

| Confidence band | Items | Mean confidence | Observed accuracy | 95% interval |
|---|---|---|---|---|
| 0.00-0.50 | 11 | 0.433 | 18.2% (2/11) | [5.1–47.7] |
| 0.50-0.65 | 11 | 0.555 | 45.5% (5/11) | [21.3–72.0] |
| 0.65-0.80 | 15 | 0.730 | 73.3% (11/15) | [48.0–89.1] |
| 0.80-0.90 | 15 | 0.853 | 60.0% (9/15) | [35.7–80.2] |
| 0.90-1.00 | 97 | 0.981 | 90.7% (88/97) | [83.3–95.0] |

## Per category (in-scope items)

| Category | Items | Recall | 95% | Predicted | Precision | 95% |
|---|---|---|---|---|---|---|
| Building Maintenance | 15 | 80.0% (12/15) | [54.8–93.0] | 28 | 42.9% (12/28) | [26.5–60.9] |
| Graffiti & Vandalism | 15 | 33.3% (5/15) | [15.2–58.3] | 5 | 100.0% (5/5) | [56.6–100.0] |
| Noise & Disturbance | 15 | 80.0% (12/15) | [54.8–93.0] | 12 | 100.0% (12/12) | [75.8–100.0] |
| Parking & Vehicles | 15 | 80.0% (12/15) | [54.8–93.0] | 14 | 85.7% (12/14) | [60.1–96.0] |
| Parks & Grounds | 15 | 93.3% (14/15) | [70.2–98.8] | 21 | 66.7% (14/21) | [45.4–82.8] |
| Public Health & Pests | 15 | 93.3% (14/15) | [70.2–98.8] | 16 | 87.5% (14/16) | [64.0–96.5] |
| Road Infrastructure | 15 | 80.0% (12/15) | [54.8–93.0] | 14 | 85.7% (12/14) | [60.1–96.0] |
| Street Lighting & Signals | 14 | 92.9% (13/14) | [68.5–98.7] | 18 | 72.2% (13/18) | [49.1–87.5] |
| Waste & Sanitation | 15 | 86.7% (13/15) | [62.1–96.3] | 13 | 100.0% (13/13) | [77.2–100.0] |
| Water & Sewer | 15 | 53.3% (8/15) | [30.1–75.2] | 8 | 100.0% (8/8) | [67.6–100.0] |

## Most frequent confusions

| Actual | Predicted | Items | % of actual |
|---|---|---|---|
| Graffiti & Vandalism | Building Maintenance | 5 | 33.3% |
| Noise & Disturbance | Building Maintenance | 3 | 20.0% |
| Water & Sewer | Building Maintenance | 3 | 20.0% |
| Parking & Vehicles | Building Maintenance | 2 | 13.3% |
| Graffiti & Vandalism | Street Lighting & Signals | 2 | 13.3% |
| Building Maintenance | Street Lighting & Signals | 2 | 13.3% |
| Road Infrastructure | Building Maintenance | 2 | 13.3% |
| Graffiti & Vandalism | Public Health & Pests | 1 | 6.7% |
| Graffiti & Vandalism | Parks & Grounds | 1 | 6.7% |
| Building Maintenance | Public Health & Pests | 1 | 6.7% |

## Out-of-scope items (label none)

3 of 9 referred to manual review (33.3% [12.1–64.6]). Routed to: Building Maintenance (2), Parks & Grounds (2), Public Health & Pests (1), Road Infrastructure (1).

## By style (in-scope items)

| Style | Items | Accuracy | 95% interval |
|---|---|---|---|
| short | 50 | 86.0% (43/50) | [73.8–93.0] |
| medium | 49 | 81.6% (40/49) | [68.6–90.0] |
| long | 50 | 64.0% (32/50) | [50.1–75.9] |

## Vocabulary coverage (word vectorizer)

- Mean share of an item's words that are out of vocabulary: 38.2% in scope, 55.4% out of scope.
- Items with at least one out-of-vocabulary word: 145.
- Items with no active word feature: 2 (NLB1-079, NLB1-211).
- Most frequent out-of-vocabulary words (items containing them): block (20), people (13), cars (12), morning (12), like (11), corner (11), big (10), week (10), near (9), keeps (8), days (7), kids (7), coming (5), hit (5), come (5), right (5), just (5), long (5), bedroom (5), going (5), weekend (4), weeks (4), months (4), month (4), came (4).

## Caveats

- About 149 in-scope items: overall figures have intervals about ±7–8 points wide, and per-category figures rest on 14–15 items each, so they are rough.
- The text is synthetic, written by one writer; it shows how the model handles full-sentence wording, not how it performs on real complaints.
- The confidence bands and the threshold figures describe this model only; no threshold is changed or proposed here.
