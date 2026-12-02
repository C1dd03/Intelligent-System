# Model improvement on resident-style text: summary (December 2026)

This is a factual summary of the work done on 2 December 2026 to measure and
improve the complaint-routing model on full-sentence complaints. The project
routes public service complaints to city offices. Its model is trained on
public NYC 311 service-request data; it is not university data. Every figure
below comes from a committed file listed under "Sources".

## 1. The problem

The model in use since September 2026 was a calibrated Linear SVM on word
TF-IDF features. It was trained on 203,000 NYC 311 rows of short picklist text
(descriptors such as `pothole`): about 5.3 words per row, with only 1,412
distinct texts among the 203,000 rows. The same configuration, fitted on the
training part of NYC 311's split B and tested on held-out rows whose
descriptors were never seen in training, scored 72.3% accuracy and a macro-F1
of 0.8078.

The application receives full sentences typed by residents. No labelled set
of that kind of text existed to measure the model on, and the application
database held almost nothing real: 5 complaints and 1 review.

## 2. What was done

**A resident-style benchmark.** A seeded plan (seed 42) drew 320 cells, each a
category, an NYC complaint type and a length style. There were 30 cells for
each of the 10 categories and 20 for out-of-scope complaints. An AI assistant
(Claude) wrote one resident-style complaint per cell, without running any
model, and marked 61 rows whose category was uncertain. The owner reviewed
those 61 rows, using a second AI session's recommendations. They deleted 4 and
corrected no category. The other 259 rows were accepted without row-by-row
review. The remaining 316 items were locked by SHA-256 into a development half
(158 items) and a sealed half (158 items). The sealed half was scored once, on
2 December 2026 at 15:12:44 UTC, and the scoring script refuses a second run.

**Three candidates, fixed in advance.** Each kept the classifier, its
calibration, the 10 categories and the 0.65 confidence threshold:
- V1 added character n-grams (3–5 characters) to the word features.
- V2 kept the word features and augmented the training text with a
  hand-written list of 421 everyday terms for the 51 complaint types, such as
  "garbage truck" and "spray paint". Two to four of these terms were appended
  to 60,931 of the 203,000 training rows (30%), at training time only.
- V3 combined both changes.

**A guard on split B.** A candidate had to keep its split-B macro-F1 at 0.7878
or above, which is the old model's 0.8078 minus 0.02. V1 failed with 0.7662
and was dropped. V2 (0.8128) and V3 (0.7965) passed.

**Selection on the development half.** The rule was set before scoring: pick
the highest development macro-F1, and it must beat the old model's 0.6127 by at
least 0.03. V2 scored 0.8468 and V3 0.7720, so V2 was chosen.

**The deployment rule, agreed before the sealed result was seen.** Switch only
if, on the sealed half, all four of these held:
1. the 95% interval of the accuracy gain is above zero;
2. fewer complaints are routed to the wrong office at 0.65;
3. no category gets clearly worse;
4. the candidate passed the guard.

**Who did what.**
- One AI session drafted the test set and scored the old model on the
  development half.
- A separate AI session built, selected and scored the candidates and wrote
  the resident vocabulary. It had not drafted the test set, and it never
  opened the sealed half or the draft file.
- The owner reviewed the uncertain rows and approved the deployment.
- According to the owner, the results were then checked by another AI
  session. That check is not recorded in the repository.

## 3. Results

| Evaluation set | Measure | Previous model | V2 |
|---|---|---|---|
| Split B (NYC 311 picklist, 59,016 held-out rows) | Accuracy | 72.3% | 74.7% |
| | Macro-F1 | 0.8078 | 0.8128 |
| Development half (149 in-scope items) | Accuracy | 61.7% | 84.6% |
| | Macro-F1 | 0.6127 | 0.8468 |
| Sealed half (148 in-scope items) | Accuracy | 63.5% | 74.3% |
| | Macro-F1 | 0.6289 | 0.7423 |

These figures need care:
- **Split B:** the figures come from uncalibrated fits on split B's training
  part. V2's figure is optimistic, because its word lists are written per
  complaint type and split B tests new descriptors of the same types.
- **Development half:** V2's figure is optimistic, because the development
  half informed its vocabulary.
- **Sealed half:** this is the fair comparison.

**The sealed difference.** V2 was right on 110 of 148 in-scope complaints,
against 94 for the previous model: **+10.8 points**, with a paired bootstrap
95% interval of **[+4.7, +16.9]**. V2 was right where the previous model was
wrong on 19 items, and the reverse happened on 3 (exact two-sided McNemar
p = **0.0009**).

**Wrong-office routings.** At the 0.65 threshold, the previous model would
have routed 38 of the 148 sealed in-scope complaints to the wrong office with
no review; V2 would have routed 27. In the application a person still reviews
every complaint. On the development half the counts were 34 and 15.

**Per category, sealed half** (14–15 items each, so rough):

| Category | Recall, previous | Recall, V2 | Precision, previous | Precision, V2 |
|---|---|---|---|---|
| Building Maintenance | 11/15 | 13/15 | 11/23 | 13/27 |
| Graffiti & Vandalism | 4/15 | 5/15 | 4/4 | 5/5 |
| Noise & Disturbance | 6/15 | 10/15 | 6/9 | 10/10 |
| Parking & Vehicles | 8/15 | 11/15 | 8/9 | 11/11 |
| Parks & Grounds | 14/15 | 15/15 | 14/23 | 15/20 |
| Public Health & Pests | 9/14 | 9/14 | 9/13 | 9/11 |
| Road Infrastructure | 9/14 | 10/14 | 9/16 | 10/15 |
| Street Lighting & Signals | 11/15 | 12/15 | 11/25 | 12/21 |
| Waste & Sanitation | 10/15 | 13/15 | 10/11 | 13/14 |
| Water & Sewer | 12/15 | 12/15 | 12/15 | 12/14 |

No category got worse on recall or precision.

## 4. Deployment

The owner approved deploying V2 on 2 December 2026; the decision is recorded
in ADR 0004. All four conditions held:
- a gain of +10.8 points with interval [+4.7, +16.9];
- 27 wrong-office routings against 38;
- no category worse;
- a guard macro-F1 of 0.8128.

**What changed.**
- The ML service reads `models/candidates/V2/complaint_pipeline.joblib` and
  its deployment metadata, and checks both against the SHA-256 hashes in
  `MODEL_MANIFEST.json`.
- The service configuration points at the V2 files.
- New predictions record the model version
  `linear_svm@2026-12-02T15:02:29+00:00`.
- Earlier prediction rows keep the previous model's identity, so dashboard
  figures that span 2 December mix both models.

**What did not change.**
- The 0.65 threshold, the 10 categories, the routing table, preprocessing and
  the API contract.
- The backend, the frontend and the database.
- The previous model in `models/primary/`, which remains the research baseline.

**Rollback.** Restore `MODEL_MANIFEST.json` and `ml/app/config.py` from commit
`a2697e6`, then restart the ML service.

**Human review stays on for every complaint.** Automatic routing is not
enabled.

## 5. Limitations

- **Hand-written vocabulary.** V2's added terms were knowledge added by hand,
  not learned from data, and the development half informed them. V2 fell from
  84.6% on the development half to 74.3% on the sealed half.
- **Synthetic benchmark, one writer.** The benchmark is synthetic text drafted
  by one AI assistant. Only 61 of the 320 drafted rows were reviewed
  individually. It is not a measurement on real complaints.
- **The drafting session's prior knowledge.** The session that drafted the
  test set had read the old model's error analysis and demonstration-sentence
  report beforehand, so it knew the old model's weak categories.
- **Confidence still overstates accuracy.** At confidence 0.90 or above, V2
  was right on 85 of 101 sealed items (84.2%) at a mean confidence of 0.978.
- **Out-of-scope complaints are referred less often:** 2 of 10, against 4 of
  10 for the previous model.
- **Weak areas remain.**
  - Graffiti & Vandalism recall stayed low at 5 of 15.
  - Building Maintenance still absorbed other categories' complaints
    (precision 13 of 27).
  - Long complaints were the hardest style: 62.0%, against 77.6% for short
    ones and 83.7% for medium ones.
- **Small samples.** With about 150 sealed items, overall differences below
  about 7–10 points cannot be told apart from noise. Per-category figures rest
  on 14–15 items, and the out-of-scope figures on 10.

## 6. Next steps

1. Collect real complaints through the application. As the super
   administrator, use Admin → Datasets → "Assign random sample" to have some
   of them blind-labelled, so that reviewers choose a category without seeing
   the model's suggestion.
2. Re-check V2 on those labels with a held-out, grouped evaluation that
   reports intervals (roadmap step 7).
3. Only then consider recalibrating confidence or enabling automatic routing.
   Roadmap step 9 allows automatic routing only for categories whose measured
   precision meets an agreed target.

## 7. Where everything is

| What | Where |
|---|---|
| Benchmark, candidates and sealed comparison (no deployment) | commit `a2697e6` |
| Deployment of V2 | commit `e18fda6` |
| Benchmark description and review record | `data/benchmark/README.md`, `data/benchmark/v1/` |
| Benchmark and scoring code | `src/benchmark.py`, `src/benchmark_evaluation.py` |
| Candidate code and vocabulary | `src/candidate_model.py`, `src/resident_vocabulary.py` |
| Reports | `reports/metrics/benchmark_v1_current__dev.md`, `candidate_guard.md`, `candidate_selection.md`, `benchmark_v1_final__sealed.md` |
| Deployed model record | `models/candidates/V2/model_metadata.json` |
| Decision record | `complaint-routing-system/docs/adr/0004-deploy-candidate-v2.md` |
| Full method and results | `EXPERIMENT_CONFIG.md`, sections 14–16 |
| Tests | `tests/test_benchmark.py`, `tests/test_benchmark_evaluation.py`, `tests/test_candidate_model.py` |

## Sources

- 203,000 rows, 1,412 distinct texts: `EXPERIMENT_CONFIG.md` §4
  ("Measured outcome of preparation"); also `models/candidates/V2/model_metadata.json`.
- About 5.3 words per row: `EXPERIMENT_CONFIG.md` §12, "Vocabulary contrast"
  (5.2878 mean words per document).
- 5 complaints and 1 review; "in use since September 2026": ADR 0004, Context.
- Split B, previous model (72.3%, 0.8078): `reports/metrics/benchmark_v1_current__dev.md`
  and `reports/metrics/candidate_guard.md`. Split B, V2 (0.7466, shown as
  74.7%; 0.8128), the 0.7878 pass mark, V1 0.7662, V3 0.7965 and the 59,016
  test rows: `reports/metrics/candidate_guard.md`.
- Benchmark construction, review counts, 316 items, 158 + 158 halves:
  `data/benchmark/README.md` and `EXPERIMENT_CONFIG.md` §14.
- Vocabulary (421 terms, 51 types, 2–4 terms, 60,931 rows, 30%):
  `EXPERIMENT_CONFIG.md` §15 and `models/candidates/V2/model_metadata.json`.
- Development figures (61.7%, 84.6%, 0.6127, 0.8468, 0.7720, 34 and 15
  wrong-office routings): `reports/metrics/candidate_selection.md` and
  `reports/metrics/benchmark_v1_current__dev.md`.
- Sealed figures (63.5%, 74.3%, 0.6289, 0.7423, 94 and 110 right, +10.8 points,
  [+4.7, +16.9], 19 and 3, p = 0.0009, 38 and 27, the per-category table,
  85 of 101 at 0.978, 2 and 4 of 10 out of scope, 13 of 27, the style
  figures, the 15:12:44 UTC time): `reports/metrics/benchmark_v1_final__sealed.md`.
- The 7–10-point noise band: `reports/metrics/benchmark_v1_final__sealed.md`.
- The decision rule, the deployment changes, the model version, the rollback
  and human review: ADR 0004 and `EXPERIMENT_CONFIG.md` §16.
- Roadmap steps 7 and 9: `complaint-routing-system/ROADMAP.md`. Admin →
  Datasets: `complaint-routing-system/README.md`.
- The later check by another AI session is stated on the owner's word; no
  committed file records it.
