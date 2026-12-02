# Machine Learning-Based Complaint Classification and Automated Service Department Routing System

A complaint-routing system in which a machine-learning model classifies
complaint text into a service category, and a separate configurable rule table
routes that category to a service department.

```
   complaint text
         │
         ▼
   text preprocessing          normalise, strip sentinels, split separators
         │
         ▼
   TF-IDF vectorisation        unigrams + bigrams, sublinear tf
         │
         ▼
   trained classifier          ← MACHINE LEARNING ends here
         │
         ▼
   predicted category          e.g. "Road Infrastructure"
         │
         ▼
   CATEGORY_TO_DEPARTMENT      ← ROUTING begins here (configurable lookup)
         │
         ▼
   assigned service department e.g. "Public Works Department"
```

**The two halves are deliberately separate.** The model predicts a *category*
and nothing else. Routing is an ordinary dictionary consulted only afterwards.
No keyword ever influences a classification.

---

## Why the model does not predict the department directly

Several categories legitimately share one department — Road Infrastructure and
Street Lighting & Signals both go to Public Works. Training on the department
label would erase that distinction, leaving the system able to say *who should
handle this* but not *what the problem is*. It would also bake one
organisation's structure into the model weights, so a re-organisation would
require retraining instead of a one-line edit to the routing table.

---

## Datasets

Two public datasets are used for two different purposes. **They are never
merged, never share a vectorizer or a model, and are reported separately.**

### Primary — NYC 311 Service Requests

[NYC Open Data, dataset `erm2-nwe9`](https://data.cityofnewyork.us/Social-Services/311-Service-Requests-from-2020-to-Present/erm2-nwe9)

Municipal service requests — road defects, waste collection, water faults,
street lighting. Chosen because its subject matter matches a facilities
complaint-routing scenario and because it is large, public, and actively
maintained.

This is **public municipal service-request data**. It is **not** university
data and **not** confidential institutional complaint records. Actual
institutional complaint records are confidential and unavailable, which is why
a public dataset stands in.

### Secondary — CFPB Consumer Complaint Database (archived snapshot)

[Consumer Financial Protection Bureau](https://www.consumerfinance.gov/data-research/consumer-complaints/)

Used **only** as an independent check that the same pipeline works on genuine
consumer-written prose. Different domain (financial services), different
labels, different routing table. It contributes nothing to the primary model.

**Important provenance note.** The CFPB **stopped publishing consumer complaint
narratives on 14 August 2026**; previously published narratives moved to its
FOIA Reading Room. This was verified directly — of six search-API parameter
combinations, five returned HTTP 200 with the same 15 fields and no narrative
(the sixth, `field=complaint_what_happened`, returned HTTP 400); its CSV export
and the 345 MB bulk export return the same 15 columns; and
`has_narrative=true` changes nothing.
Per-route HTTP statuses and field lists are recorded in
`reports/metrics/cfpb_access_probe.json`; the bulk-export check was performed
by the earlier downloader's gate on 2026-09-20 (console output not persisted).

This project therefore uses a **pre-cessation archived snapshot**
(`liri-uzh/cfpb-complaints-mini` on HuggingFace). The underlying data is a US
federal government work in the public domain. **It does not represent the
current contents of the live CFPB database.** The downloader includes a gate
that refuses to substitute the `Issue`/`Sub-issue` picklist fields, which would
recreate the very problem this corpus exists to avoid.

### Why a second dataset was needed

**NYC 311 contains no citizen-written complaint narrative.** All 48 columns
were checked against the live dataset metadata (Socrata metadata API,
2026-09-20; the column dump is not persisted). Its three text-bearing fields
are nested *controlled picklists*:

| Level | Field | Example values |
|---|---|---|
| 1 | `complaint_type` | `Street Condition`, `Rodent`, `HEAT/HOT WATER` |
| 2 | `descriptor` | `Pothole`, `Rat Sighting`, `ENTIRE BUILDING` |
| 3 | `descriptor_2` | `NO HEAT`, `TILE BROKEN OR MISSING` |

The only prose field, `resolution_description`, is unusable as a feature: it is
written *after* resolution and names the responding agency verbatim — *"NYC
Parks performed the work necessary to correct the condition."* That is direct
target leakage, so it is never even downloaded.

The mapping from `descriptor` to `complaint_type` is near-deterministic. Not as
an impression — as a measured figure from the downloaded data:

> **96.3% of distinct descriptor strings map to exactly one complaint type**
> (516 of 536), covering **85.8% of the 335,742 rows that carry a usable
> descriptor** (288,114 rows; 80.0% of all 360,000).

And the text repeats heavily. 306,000 mapped service requests contain only
**1,481 distinct complaint texts** — a mean of 206.6 repetitions per phrasing.
The candidate text fields average **2.6, 2.4 and 1.4 words**. This is a closed
vocabulary, not language.

A classifier on that data can score very highly by memorising a lookup table.
Chicago and San Francisco 311 were checked too (live APIs, 2026-09-20; probe
output not persisted); both strip narratives for PII reasons.

This project responds in two ways rather than hiding the problem: it
**measures** the effect with a second evaluation split, and it **validates the
method** on a corpus that does contain real prose. Full figures in
`reports/metrics/nyc311_inspection.md`.

---

## Preprocessing

`src/preprocessing.py`. Each step is justified; common techniques that would
not help here are deliberately omitted.

**Applied:** lowercase (agency casing is inconsistent); sentinel removal
(`N/A`, `Unspecified`, `(blank)` are missing values in text form); separators
`/ - _ , ; : ( ) [ ]` → space (these join real words — deleting them would fuse
`PAINT/PLASTER` into one token); strip remaining punctuation; collapse
whitespace; drop rows under 2 characters.

**Not applied:** *stemming* — the vocabulary is small and controlled, so it
was expected to collapse distinct terms for no gain. The demonstration
attribution later found typed forms missing their existing features (*rats*
vs *rat*, *bins* vs *bin*, *collected* vs *collection*; see *What we
learned*), so stemming is now a **candidate for later evaluation; it has not
been implemented** and the shipped pipeline is unchanged. *A separate
stop-word pass* — handled inside `TfidfVectorizer` so the saved pipeline stays
self-consistent at prediction time; *digit stripping* — digits are
informative in CFPB narratives.

Training normalises whole columns and prediction normalises one string, but
both route through the same implementation, and a test asserts they agree. A
divergence there would be silent train/serve skew.

---

## Feature extraction — why TF-IDF

TF-IDF weights each term by how often it appears in one complaint (term
frequency) against how rare it is across the whole corpus (inverse document
frequency). Distinctive words like *pothole* or *hydrant* get high weight;
words appearing everywhere get little.

It was chosen over raw counts or word embeddings because it is simple, fast,
fully inspectable — you can read off which terms drive a prediction — and
completely reproducible. For a student-level, explainable system those
properties matter more than the marginal accuracy a heavier model might add.

Settings: unigrams + bigrams (*water leak* differs from *water*), `min_df=2`,
`sublinear_tf=True`, English stop words.

---

## Classifiers

Four models, same data, same splits, same preprocessing.

**Logistic Regression** — learns a weight per term per category and combines
them into a probability. Fast, and the weights are directly readable.

**Decision Tree** — splits the data by asking yes/no questions about term
presence. Easy to visualise, but prone to overfitting, and its probabilities
are leaf purities rather than calibrated estimates.

**Random Forest** — many decision trees on random subsets, majority vote. More
robust than a single tree at the cost of interpretability.

**Linear SVM** — finds the boundary that maximally separates categories in the
high-dimensional TF-IDF space. Typically strong on sparse text, but has **no
native probability output** (see *Confidence* below).

All use `class_weight='balanced'` because the categories remain uneven; without
it the large categories dominate recall.

---

## Evaluation

### The two splits

| Split | Method | Measures |
|---|---|---|
| **A — standard** | 80/20 hold-out grouped on `complaint_text` (39,487 test rows, 19.5%) | The operational ceiling |
| **B — descriptor-disjoint** | 20% of the raw `descriptor` groups held out, which is 29.1% of rows (59,016 test rows) | Genuine word-level generalisation |

Neither is a plain stratified split, because a random split would put identical
text on both sides — there are only 1,412 distinct phrasings in the 203,000-row
dataset the splits run on (1,481 before the per-category cap) — and the score
would then measure memorisation. Split A groups on the text itself, so every
occurrence of a phrasing lands wholly in train or wholly in test while real
class frequencies are preserved.

Split B goes further: no *descriptor* appears on both sides, so the model
cannot recognise a memorised phrase at all. It must generalise from shared
words — e.g. from *"branch or limb has fallen down"* to *"entire tree has
fallen down"*.

Verified on both splits: complaint-text overlap **0**; descriptor overlap **0**
on split B. `train_models.verify_split` raises rather than warns if either
guarantee is violated.

**The gap between A and B is the headline research quantity.** It measures how
much of split A's score comes from the controlled vocabulary rather than from
learned language.

### Metrics

**Accuracy** — share of correct predictions. Misleading alone on imbalanced
data. **Precision** — of complaints sent to a department, how many belonged
there (precision failures create misrouted work). **Recall** — of complaints
that belonged to a department, how many reached it (recall failures create
unhandled complaints). **F1** — their harmonic mean.

Both **macro** (every category counts equally, exposing failures on small
categories) and **weighted** (by category size) averages are reported.
**Confusion matrices** show exactly which categories get mistaken for which.

**Model selection uses macro-F1 on split B, not accuracy.**

### Measured results — NYC 311 (primary)

203,000 rows, 10 categories. Text overlap between train and test: **0** on both
splits; descriptor overlap on split B: **0**. Every number below is read from
a saved artifact: `reports/metrics/model_comparison.csv` (scores),
`bootstrap_ci.csv` (intervals), `error_analysis.md`,
`location_sensitivity.md` and `margin_analysis.md` (attribution).
`EXPERIMENT_CONFIG.md` §9–§10 holds the full tables.

**Headline scores.**

| Model | A: Accuracy | A: F1 (macro) | B: Accuracy | B: F1 (macro) | Gap (A − B, F1) |
|---|---|---|---|---|---|
| Logistic Regression | 0.9156 | 0.8921 | 0.7261 | 0.7839 | 0.1082 |
| Decision Tree | 0.7266 | 0.7293 | 0.5002 | 0.5788 | 0.1505 |
| Random Forest | 0.7228 | 0.7222 | 0.5653 | 0.6870 | 0.0352 |
| **Linear SVM** | **0.9665** | **0.9642** | **0.7232** | **0.8078** | 0.1564 |

The linear models beat the tree models on both splits, the expected result on
sparse TF-IDF features. Every model loses ground once whole descriptor strings
are held out — the cost of a controlled vocabulary, measured rather than
assumed. Random Forest's small gap is a weak split-A score, not better
generalisation. **Linear SVM is selected on split-B macro-F1**, a rule fixed
before the results were seen; repeated cross-validation (below) does not
confirm a margin over Logistic Regression.

**How certain those scores are.** The test sets are made of repeated
phrasings — the 39,487 split-A rows are 283 distinct texts and the 59,016
split-B rows are 88 descriptor groups — so 95% intervals come from a group
bootstrap that resamples texts on A and descriptor groups on B, 2,000
replicates (`src/bootstrap_ci.py`, `reports/metrics/bootstrap_ci.md`):

| Model | A: F1 (macro) | B: F1 (macro) | B: Accuracy |
|---|---|---|---|
| Logistic Regression | 0.8921 [0.7804, 0.9630] | 0.7839 [0.5953, 0.8924] | 0.7261 [0.5371, 0.9194] |
| Decision Tree | 0.7293 [0.6122, 0.8772] | 0.5788 [0.3616, 0.6723] | 0.5002 [0.3102, 0.6884] |
| Random Forest | 0.7222 [0.5886, 0.8788] | 0.6870 [0.4936, 0.7710] | 0.5653 [0.3777, 0.7770] |
| **Linear SVM** | 0.9642 [0.8606, 0.9916] | 0.8078 [0.6358, 0.8985] | 0.7232 [0.5327, 0.9140] |

Every split-B interval overlaps every other. The one paired test — Linear SVM
minus Logistic Regression on the same resampled groups — gives a split-B
macro-F1 difference of +0.0239 with a 95% interval of [−0.0868, +0.1278]
(positive in 75.8% of replicates) and an accuracy difference of −0.0029
[−0.0581, +0.0361]. The selection rule still returns Linear SVM, but its
margin over Logistic Regression is within resampling noise on this test set.
Small categories are fragile: all 309 split-B Graffiti & Vandalism rows sit
in a single descriptor group.

**Repeated grouped cross-validation (5 folds × 5 seeds, evaluation only).**
Re-partitioning the 440 descriptor groups 25 times and refitting every model
on each fold (`src/repeated_cv.py`, `reports/metrics/repeated_cv.md`;
`complaint_pipeline.joblib` untouched) gives:

| Model | Accuracy mean ± sd | Macro-F1 mean ± sd | First places, macro-F1 (of 25) |
|---|---|---|---|
| Logistic Regression | 0.7063 ± 0.1218 | 0.6872 ± 0.0899 | 12 |
| Linear SVM | 0.6963 ± 0.1158 | 0.6768 ± 0.0974 | 10 |
| Random Forest | 0.6329 ± 0.0993 | 0.6046 ± 0.1001 | 3 |
| Decision Tree | 0.5404 ± 0.1110 | 0.5206 ± 0.1105 | 0 |

Under repetition the two linear models are indistinguishable. Paired on the
same folds, Linear SVM minus Logistic Regression is −0.0104 ± 0.0694 macro-F1
(SVM higher in 11 of 25 runs) and −0.0100 ± 0.0440 accuracy (8 of 25), and
the per-seed winner alternates (Linear SVM in 2 seeds, Logistic Regression in
3). Split B, the partition the selection rule was applied to, was a
favourable draw for both linear models (88th and 84th percentile of the 25
runs). **The Linear SVM remains the deployed model because the
pre-registered rule picked it on that partition, not because it has been
shown to be better than Logistic Regression.** Fold composition dominates
everything: the same model ranges from 0.41 to 0.89 accuracy depending on
which descriptor groups are held out. The tree models are behind in every
seed. Thirteen of the 25 test folds lack a category (Graffiti & Vandalism has
3 descriptor groups), so macro-F1 there averages over the classes present.

**Where the selected model fails.** Under split B, 16,336 of 59,016 rows are
wrong (27.7%), and they come from only 48 distinct texts in 23 descriptor
groups. Four confusion pairs are 95.1% of them
(`reports/metrics/error_analysis__confusion_pairs.csv`):

| Split-B error pattern (Linear SVM) | Rows | Share of the actual class |
|---|---|---|
| Waste & Sanitation → Road Infrastructure | 10,797 | 69.5% |
| Public Health & Pests → Building Maintenance | 1,972 | 33.2% |
| Noise & Disturbance → Building Maintenance | 1,519 | 22.8% |
| Road Infrastructure → Parking & Vehicles | 1,249 | 13.2% |

The clearest illustration of why two splits are reported is one category
under the same model:

| Waste & Sanitation, Linear SVM | Precision | Recall | F1 |
|---|---|---|---|
| Split A (text-grouped) | 1.0000 | 1.0000 | **1.0000** |
| Split B (descriptor-disjoint) | 1.0000 | 0.2868 | **0.4457** |

Perfectly solved on split A, the worst class on split B. The model is right
whenever it commits to Waste but misses 71%, and of its 11,075 misses 10,797
(97.5%) land in Road Infrastructure. Road Infrastructure (precision 0.43) and
Building Maintenance (0.57) are the two over-inclusive sinks: the first
absorbs Waste & Sanitation, the second Public Health & Pests (1,972 rows) and
Noise & Disturbance (1,519). Reporting split A alone would have presented a
lookup table as a language model.

**Why, measured feature by feature.** `src/error_analysis.py` decomposes
every split-B error exactly using the saved split model's own weights and
traces each token to the field it came from
(`reports/metrics/error_analysis.md`). In all four large patterns the push
toward the wrong class comes mostly or entirely from **`location_type`
tokens** — "sidewalk", "residential building", "street sidewalk" — because
the complaint-specific words of a held-out descriptor are absent from the
vocabulary: *pests mice residential building* goes to Building Maintenance
with zero pull toward the right class; *trash littering sidewalk* is pulled
toward Waste by "trash" (−0.49) but pushed harder toward Road by "sidewalk"
(+0.73). A second cause is category design: Road Infrastructure mixes DOT,
DSNY (Obstruction) and NYPD (Traffic) types, and those rows supply the
"grass/weeds", "chronic" and "street/sidewalk" evidence that drags Parks and
Waste texts into Road. Only 2.6% of split-B errors are plain bag-of-words
limitations ("dog" seen only in Noise). The three causes are drawn together,
with what remains untested, in *What we learned* below.

**How much rests on `location_type`.** This is an inference-time sensitivity
analysis — the *saved* models applied unchanged to texts with the location
field removed — and not a model trained without the field
(`src/location_sensitivity.py`, `reports/metrics/location_sensitivity.md`).
For the split-B Linear SVM it moves 38.7% of predictions: accuracy 0.7232 →
0.6140, macro-F1 0.8078 → 0.6648. The three location-driven patterns largely
disappear (Waste → Road 10,797 → 2,616 rows; Public Health → Building
Maintenance 1,972 → 256; Noise → Building Maintenance 1,519 → 0) and Waste &
Sanitation recall rises 0.29 → 0.45, but the freed rows land in new wrong
places: 5,633 *removal request* rows go to Public Health & Pests, and 10,310
rows (17.5%) are left with no active feature at all and fall to the model's
intercept class, Street Lighting & Signals. Split A drops 0.9665 → 0.8918.
The deployed pipeline, which has seen every phrasing, changes none of its
test-row predictions. What a model *trained* without the field does is
measured next.

**Location ablation (evaluation only).** Fitting Logistic Regression and
Linear SVM on descriptor-only text — the location field removed *before*
fitting — on the same 25 partitions as the repeated cross-validation
(`src/location_ablation.py`, `reports/metrics/location_ablation.md`; the
baseline refit reproduced the cross-validation numbers to four decimals on
all 50 runs) lowers both models: accuracy −0.045 (LR) and −0.030 (SVM),
macro-F1 −0.072 and −0.061, paired per fold, lower in 17–20 of 25 folds and
in every seed. Waste → Road shrinks to about a quarter and Road
Infrastructure precision rises by 0.20, but 9.8% of test rows are left with
no feature at all (1.7% in the baseline) and every one of them falls to the
intercept class, Building Maintenance, whose precision drops by 0.27–0.29.
On rows that still have a feature the descriptor-only models score slightly
higher (+0.01 to +0.03, within fold noise). **This is an ablation finding,
not a deployment recommendation.** The deployed model is unchanged. The
follow-up — referring featureless inputs — was evaluated and is reported
under *Confidence and manual review*; it did not make descriptor-only
training competitive at matched coverage.

### Measured results — CFPB (secondary check)

7,976 real consumer narratives, mean 225 words, 8 categories. Same pipeline,
same settings, same seed.

| Model | Accuracy | F1 (macro) |
|---|---|---|
| Logistic Regression | 0.8327 | 0.8232 |
| Decision Tree | 0.6454 | 0.6287 |
| Random Forest | 0.8039 | 0.7880 |
| **Linear SVM** | **0.8415** | **0.8285** |

**The ranking is identical to the primary track's split-B (selection)
ranking** (on split A, Decision Tree edges Random Forest, 0.7293 vs 0.7222).
Both are single splits; under repeated cross-validation on the primary
corpus the order of the two linear models is not stable, so the agreement
concerns linear models above tree models, not Linear SVM above Logistic
Regression. The method transfers from two-word picklist values to 225-word
prose, which is what this check exists to establish.

The vocabulary contrast makes the difference between the two corpora concrete:

| Corpus | Rows | Mean words/doc | TF-IDF terms learned |
|---|---|---|---|
| NYC 311 (picklist) | 203,000 | 5.3 | **2,641** |
| CFPB (prose) | 7,976 | 225 | **74,270** |

Twenty-five times fewer documents yield twenty-eight times more vocabulary.

*Mean words/doc is over the joined `complaint_text` (5.2878 words across
203,000 documents; the per-field means are 2.6 / 2.4 / 1.4). The NYC term
count is read from the saved split-A pipeline
`models/primary/standard__linear_svm.joblib`; the split-B pipeline holds 2,408
terms and the deployed all-data pipeline 2,985. The CFPB figure is the
`vocabulary` column of `reports/metrics/cfpb_comparison.csv`.*
That is the gap between a closed picklist and real language, and it is why the
secondary check was necessary.

The CFPB errors are also semantically coherent rather than arbitrary — Money
Transfer ↔ Bank Account (17.9% / 15.4%) and Debt Collection ↔ Credit Reporting
(7.8% / 7.3%; Linear SVM, `cfpb_comparison.md`) are genuinely adjacent
financial products. The model is confusing
things that are actually similar, which is what learning from language looks
like.

And on prose, **no class collapses**: every CFPB category scores between 0.73
and 0.96 F1. On the primary corpus under split B the same model ranges from
1.00 down to 0.45.

That contrast is the project's central finding — an interpretation of the
two measured per-class tables (`cfpb_comparison.md` and
`classification_report__descriptor_disjoint__linear_svm.txt`):

> Given **real language**, the classifier degrades gracefully and evenly, and
> its errors fall between genuinely adjacent categories.
>
> Given a **controlled vocabulary** with memorisable strings removed, it
> degrades catastrophically and unevenly — narrow categories survive while
> broad ones collapse into whichever owns the most generic words.

The method transfers to prose; the primary corpus's ceiling is a property of
its data, not of the approach. That is a statement about these two corpora,
not a general guarantee (see *Limitations*).

Full detail: `reports/metrics/model_comparison.md` and
`reports/metrics/cfpb_comparison.md`; figures in `reports/figures/`. Every
number comes from an executed run.

---

## Confidence and manual review

No confidence value is fabricated. The *type* of score is reported with every
prediction:

| Model | Score type |
|---|---|
| Logistic Regression, Random Forest | native `predict_proba` |
| Decision Tree | `predict_proba` — leaf purity, poorly calibrated |
| Linear SVM | **no native probabilities** — wrapped in `CalibratedClassifierCV` (Platt scaling) if selected |

An uncalibrated SVM margin is labelled `decision_margin` and is explicitly
**not** a probability.

Below a tuned threshold a complaint is routed to **`Needs Manual Review`**
rather than forced into a category. The threshold is selected by sweeping it on
a held-out validation slice and recording the coverage/accuracy trade-off
(`reports/metrics/confidence_threshold_curve.csv`) — not guessed.

It is tuned on the **descriptor-disjoint** split, because that is when
abstention actually has to work. Tuning on the easier split was tried and gave
a degenerate answer: ≈96.6% accuracy at 100% coverage (console output of the
superseded first tuning run; that curve is not persisted — the persisted curve
is the descriptor-disjoint one), so the mechanism would never engage.

The measured outcome is honest about the system's limits: on unseen phrasings
the 95% accuracy target is **unreachable** — the best available is 81.2%. The
chosen operating point is **0.65**, giving 80.7% accuracy at 87.1% coverage,
with the remaining 12.9% referred to a human. A higher threshold (0.85) buys
0.46 points of accuracy (0.8118 − 0.8072) for more than twice the referrals,
which is not a good trade.

**What the threshold does and does not catch (measured,
`src/margin_analysis.py`).** On the 48 phrasings the split-B Linear SVM got
wrong, the deployed pipeline — which was refit on all rows and has therefore
seen every one of them — is correct on 47 with confidence ≥ 0.975 and refers
none; in-sample, 1 of the 59,016 split-B rows falls below 0.65. The threshold
only bites on phrasings the model has not seen, as in the demo. On held-out
data, ranking the split-B model's rows by decision margin and referring the
least-sure 12.9% (the coverage the threshold achieved when tuned) would have
referred 5,052 of the 16,336 error rows (30.9%): all of Noise → Building
Maintenance (1,519) and Road → Parking (1,248), the near-misses the error
analysis identified, but
only 17.7% of Waste → Road and 0.1% of Public Health → Building Maintenance,
which are confidently wrong. The persisted calibrated curve did better at the
same coverage (0.8072 vs 0.7805 accuracy on answered, ≈5,970 of that fit's
15,875 error rows referred, ≈38%), so calibrated probability is the better
referral criterion, and it still leaves the two largest patterns mostly
routed.

**A "no active feature → refer" rule, evaluated and not implemented
(`src/referral_evaluation.py`, `reports/metrics/referral_evaluation.md`).**
An input with no known token gives an all-zero vector; the deployed
pipeline scores it 0.4187, so the 0.65 threshold already refers every such
input, and an explicit rule would only make that independent of the
calibrators. On the saved split models the rule touches 77 split-B rows
(0.13%) and none on split A. Where it matters is descriptor-only training:
on the 25 grouped partitions it refers the 9.8% of rows that have no
feature, 98.3% of which were wrong (98,142 of 99,799; 1,657 correct
assignments become referrals), raising routing accuracy from 0.666 to 0.735
(Linear SVM) at 90.2% coverage and cutting the Building Maintenance false
positives that descriptor-only training creates from 140,851 to 42,709.
That is coverage traded for routing accuracy, not a model improvement: at
the same coverage the current location-inclusive model with a plain margin
referral routes at least as accurately (0.741 vs 0.735, lower for the
descriptor-only combination in 15 of 25 folds), and the descriptor-only
model with the rule still routes fewer rows correctly overall (0.665 of all
rows) than the current model does with no referral at all (0.696). Nothing
was re-tuned; the rule and the descriptor-only model are not deployed.

---

## What we learned

Three causes account for the measured errors, on the held-out splits and in
the hand-written demonstration alike. For each, what was **measured** is kept
apart from the **limitations** of that measurement, the **hypotheses** it
suggests and the **future experiments** that would test them.

> **None of the candidate changes named here has been implemented, and no
> claim is made that any of them improves anything.** Two of them —
> descriptor-only training and a "no active feature → refer" rule — were
> *evaluated* (evaluation-only runs, deployed model untouched) and the
> outcome is recorded under each item; neither showed an improvement at
> matched coverage. The deployed model, its features and preprocessing, the
> category mapping, the routing table and the 0.65 threshold are exactly as
> recorded in `EXPERIMENT_CONFIG.md`.

### 1. The `location_type` shortcut

**Measured.** The location picklist is appended to the complaint text and is
constant within many complaint types, so the models learn it as a label
proxy. In the split-B Linear SVM, "residential building" is the strongest
Building Maintenance feature (+2.63, 94% of its training occurrences from the
location field) and "park" the strongest Parks & Grounds feature (+3.51,
90%); three classes — Building Maintenance, Parks & Grounds, Road
Infrastructure — carry a mostly location-derived value among their top three
weights, and Parking & Vehicles has one in fourth place
(`reports/metrics/error_analysis.md`, per-class weights). When a descriptor
is unseen the location decides: the four patterns that make up 95.1% of
split-B errors are pushed mostly or entirely by location tokens (same
report, per-pattern "push by field"). Removing the field at inference costs
the split-B Linear SVM 0.109 accuracy and 0.143 macro-F1, changes 38.7% of
its predictions and leaves 17.5% of split-B rows with no feature at all
(`reports/metrics/location_sensitivity.md`). In the demonstration, a location
token is the largest push in two of the ten sentences — "building" (+0.54) in
the water-leak sentence and "restaurant" (+1.315) in the rats sentence — and
the second-largest ("building", +0.48) in the garbage sentence
(`reports/metrics/demo_attribution.md`).

**Limitation.** The sensitivity figures measure how much the *saved* models
depend on the field. They say nothing about a model fitted without it, whose
weights and intercepts would differ.

**Hypothesis, tested on the grouped partitions — partly contradicted.** The
expectation was that a descriptor-only model would generalise at least as
well and turn rows with no descriptor evidence into referrals. The
evaluation-only ablation (`reports/metrics/location_ablation.md`) shows it
scores lower on descriptor-disjoint folds (−0.03 to −0.04 accuracy, −0.06 to
−0.07 macro-F1, both models, every seed): Waste → Road does shrink to a
quarter and Road Infrastructure precision rises by 0.20, but the 9.8% of
rows left without a feature fall to the intercept class and Building
Maintenance precision collapses. The surviving part of the hypothesis is the
mechanism: the loss is concentrated in those featureless rows, which a
referral rule would catch. The operational split and typed free text were not
part of this ablation.

**Follow-up, evaluated (not implemented).** Descriptor-only training combined
with referral of featureless inputs was scored at matched coverage on the
same 25 partitions (`reports/metrics/referral_evaluation.md`): the rule
removes the Building Maintenance sink, but the combination routes no more
accurately than the current model with a plain margin referral at equal
coverage (lower in 15 of 25 folds) and routes fewer rows correctly overall
than the current model with no referral. Descriptor-only training is not
supported as an improvement path on this evidence. Neither the retraining
nor the rule has been deployed.

### 2. Category design

**Measured.** Road Infrastructure is half non-DOT in the split-B training
fold: DOT 7,813 rows, DSNY 5,366 (Obstruction, Snow or Ice), NYPD 2,349
(Traffic). The 479 training rows containing "grass" or "weeds" are all
Obstruction / DSNY labelled Road, which is why five Parks texts go to Road;
"chronic" occurs only in 396 Traffic / NYPD rows labelled Road; and Traffic's
own NYPD location value, "street sidewalk", is what sends *truck route
violation* to Parking & Vehicles (`reports/metrics/error_analysis.md`,
category composition and feature-evidence tables). UNSANITARY CONDITION is
the one HPD type outside Building Maintenance; the data's own agency treats
it as a residential-building condition and the model follows: *pests …
residential building* goes to Building Maintenance with margin +3.41, and in
the demonstration "garbage" is learned from those HPD rows and from Food
Establishment rows, never from Waste & Sanitation
(`reports/metrics/demo_attribution.md`).

**Limitation.** These are mapping choices recorded in `category_mapping.py`
and `EXPERIMENT_CONFIG.md` §4. The analysis shows that the corpus disagrees
with three of them; it does not show that a different mapping would score
better.

**Hypothesis (untested).** Moving Obstruction out of Road Infrastructure and
UNSANITARY CONDITION into Building Maintenance, and reconsidering Traffic,
would remove the largest split-B confusions. It would also change the label
set, so the resulting numbers would not be comparable without re-running the
whole evaluation.

**Future experiment (not run).** A category-design evidence table (which raw
types disagree with their category by agency and by vocabulary), then an
evaluation-only run on an alternative mapping.

### 3. Controlled-vocabulary limitations

**Measured.** The 203,000 modelled rows contain 1,412 distinct texts. The
Graffiti & Vandalism class is 6,000 rows but 10 distinct texts, all saying
"graffiti" or "police report requested". The Waste & Sanitation class never
contains the word "garbage": its 2,684 occurrences are all Public Health &
Pests or Parks & Grounds. Eight of the ten demonstration sentences contain
words the model has no feature for, among them *road*, *near*, *large*,
*days* and *night*, and the singular or noun forms exist where the typed forms
do not — *rat* but not *rats*, *bin* but not *bins*, *collection* but not
*collected* (`reports/metrics/demo_attribution.md`). On split B, 2.6% of
errors are a word whose only training context is another category ("dog" in
Noise, "street light" in Lighting; `reports/metrics/error_analysis.md`), and
once the location field is removed 26 held-out texts vectorise to nothing
(`reports/metrics/location_sensitivity.md`). The CFPB check shows the same
pipeline degrading evenly on real prose — every class between 0.73 and 0.96
F1 — so the ceiling is a property of the corpus, not of the method
(`reports/metrics/cfpb_comparison.md`).

**Limitation.** The demonstration is ten unlabelled sentences; its
vocabulary findings are illustrations, not measurements of accuracy.

**Hypothesis (untested).** Stemming or lemmatisation would let *rats*, *bins*
and *collected* reach features that already exist.

**Hypothesis, evaluated (not implemented).** An explicit rule that refers any
input with no active feature. Measured
(`reports/metrics/referral_evaluation.md`): for the deployed model it is
redundant with the 0.65 threshold, which already refers the all-zero vector
(confidence 0.4187), so its value there is robustness only; for a
descriptor-only model it removes the Building Maintenance sink and refers
rows that are wrong 98% of the time, but at matched coverage that
combination does not out-route the current model with a plain margin
referral. It does not rescue descriptor-only training.

**Future experiments (not run).** Stemming as a feature-pipeline candidate,
evaluated on both splits against the current numbers; the referral rule as a
robustness safeguard in a threshold and routing review. **Neither has been
implemented.** The preprocessing note that stemming should be revisited
"only if the error analysis shows morphological variants are actually
hurting" is now triggered by the demonstration evidence; the decision waits
for that evaluation.

### What the evaluation itself taught

**Measured.** With 88 resampling units on split B, 95% intervals span 0.26 to
0.31 of macro-F1 and the Linear SVM's selection margin over Logistic
Regression is not statistically resolved (`reports/metrics/bootstrap_ci.md`).
Repeated grouped cross-validation, 5 folds × 5 seeds, confirms it: the two
linear models swap places from seed to seed, the paired difference averages
−0.01 in Logistic Regression's favour, and the same model's accuracy ranges
from 0.41 to 0.89 across folds (`reports/metrics/repeated_cv.md`). The
deployed pipeline has memorised every phrasing in the corpus: on the 48
held-out error texts it is correct on 47 with confidence ≥ 0.975, so the 0.65
threshold bites only on unseen wording. On held-out data a confidence rule at
the tuned coverage catches about a third of the errors — the near-misses —
and none of the confidently wrong ones (`reports/metrics/margin_analysis.md`).

**Limitation.** One dataset with 440 descriptor groups, of which the smallest
categories own 3 to 26. Repetition averages over partitions of those groups
but cannot add groups; the five partitions are not independent draws.
**Future experiment (not run):** a wider download with more descriptor
groups per category is the only way to tighten these comparisons.

---

## Feedback capture and human validation

The readiness audit concluded that the model can serve as decision support but
not as an unattended router, and that the missing ingredient is labelled
free-text data. `src/feedback/` collects it, around the **unchanged** model:

```
complaint submitted  ->  ComplaintRouter.predict (deployed pipeline, 0.65 threshold)
                     ->  prediction stored, IMMUTABLE (model version + artifact hash + threshold)
                     ->  reviewer sees text, suggested category, confidence, suggested department,
                         manual-review status  ->  Confirm | Correct | Refer
                     ->  final decision stored BESIDE the prediction (never over it)
                     ->  later: versioned export of confirmed / corrected complaints
```

Rules the package enforces, and its 18 tests check: the model, threshold,
preprocessing, categories and routing table are used as they are; nothing in
the package imports the training code or fits anything; `predicted_category`
and `predicted_department` are separate columns from `final_category` and
`final_department`; prediction rows cannot be updated or deleted (SQLite
triggers) and review decisions are append-only, so a change of mind is a new
row and history is never overwritten; a corrected category is routed by the
existing `routing.route`; a referred complaint carries no category and the
fallback department; every record keeps the model version, artifact SHA-256,
threshold, confidence and confidence type it was made with.

**Storage.** SQLite at `data/feedback/feedback.sqlite` (git-ignored; it holds
user-submitted text). Tables: `complaints` (raw text exactly as typed,
channel, submission time, optional structured fields such as a location type,
PII flag), `predictions` (immutable), `reviews` (decision, final category and
department, reviewer, time, note, override flags, `suggestion_shown`,
`label_quality`, `excluded` + reason), `blind_assignments`,
`dataset_versions` and `dataset_members`.

**API and review page.** `python src/feedback/api.py` serves a JSON API and
the review screen at `http://127.0.0.1:8765/` with the standard library only
(no new dependency). Endpoints: `POST /api/complaints`, `GET /api/complaints`,
`GET /api/complaints/{id}`, `POST /api/complaints/{id}/review`,
`POST /api/complaints/{id}/blind`, `POST /api/datasets/export`,
`GET /api/categories`, `GET /api/stats`, `GET /api/health`. There is **no
authentication**: it is a local prototype and must sit behind an
authenticating front before any real use.

**Data quality for future training.** `python src/feedback/dataset.py` writes
a versioned CSV plus manifest of confirmed and corrected complaints (referred
ones are counted, not exported; excluded reviews are omitted; a minimum
`label_quality` can be required). Every row gets a `duplicate_group`:
identical normalised texts and near-duplicates (token-set Jaccard ≥ 0.8)
share a group, so a future split must group on it, the same guarantee
`verify_split` gives the primary corpus. **Exporting trains nothing.**
Retraining is a separate, later phase with its own evaluation.

**Blind labelling.** A complaint can be assigned for blind labelling; the API
then withholds the prediction until a decision exists and records the
decision with `suggestion_shown = false`, giving a subset free of anchoring
for later label-quality checks. Revealing the withheld prediction
(`?reveal=1&revealed_by=<who>`) is recorded in `prediction_reveals`, and a
decision by that same person is recorded with `suggestion_shown = true`,
because they saw the suggestion first. The normal review flow is unchanged.

**Decisions left open.** Structured fields (e.g. a location type chosen in
the form) are stored but *not* appended to the model input; the model is
scored on the typed text only. Appending them would mimic the training text
and is a design decision to take explicitly, not a default.

---

## Routing

`src/routing.py` is a plain configurable dict:

```python
CATEGORY_TO_DEPARTMENT = {
    "Road Infrastructure":       "Public Works Department",
    "Water & Sewer":             "Water Services Department",
    "Waste & Sanitation":        "Sanitation Department",
    ...
}
FALLBACK_DEPARTMENT = "Needs Manual Review"
```

`route()` never raises. Unknown, empty or missing categories go to manual
review — a routing system that crashes on unexpected input is worse than one
that escalates to a human.

**The department names are project-defined** destinations illustrating a
general public-service department structure. They are **not** the
organisational structure of the City of New York, and this project has no
access to the internal organisation of the data source. Two names follow the
responding agency that the public dataset records for most of the category's
requests — *Parks & Recreation Department* (100% NYC Parks and Recreation) and
*Police Department (Non-Emergency)* (71% NYPD) — which is evidence for the name
only, not for NYC's operational process. Replace them with real department
names to deploy.

---

## Running it

```powershell
# Environment: python.org CPython 3.13.14 (Smart App Control blocks the uv-managed
# interpreter on this machine; see EXPERIMENT_CONFIG.md, section 1)
& "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe" -m venv $env:USERPROFILE\.venvs\ml-complaint
& "$env:USERPROFILE\.venvs\ml-complaint\Scripts\python.exe" -m pip install --require-hashes --no-deps --only-binary=:all: -r requirements.lock.txt   # Windows x86-64, CPython 3.13.14
$PY = "$env:USERPROFILE\.venvs\ml-complaint\Scripts\python.exe"   # run tools as & $PY -m pytest, not Scripts\*.exe

# Primary pipeline
& $PY src/download_nyc311.py     # resumable; checkpoints per complaint type
& $PY src/inspect_nyc311.py      # data audit report -- review before proceeding
& $PY src/data_preparation.py
& $PY src/train_models.py        # 4 models x 2 splits
& $PY src/evaluate_models.py     # metrics, confusion matrices, comparison
& $PY src/bootstrap_ci.py        # group bootstrap 95% CIs (recorded predictions only)
& $PY src/error_analysis.py      # error attribution on the saved split models (inference only)
& $PY src/location_sensitivity.py  # inference-time location_type sensitivity (no retraining)
& $PY src/margin_analysis.py     # deployed confidence + held-out margin ranking of error texts
& $PY src/demo_attribution.py    # why each demo sentence got its prediction (deployed pipeline)
& $PY src/repeated_cv.py         # 5-fold x 5-seed grouped CV, evaluation only (33 min measured with 5 parallel --seed N runs)
& $PY src/location_ablation.py   # descriptor-only vs baseline on the same 25 partitions, evaluation only
& $PY src/referral_evaluation.py # "no active feature -> refer" rule, evaluation only (--splits is fast)
& $PY src/finalize_model.py      # select, calibrate, tune threshold, save

# Use it
& $PY src/predict.py --demo
& $PY src/predict.py --text "there is a large pothole on the main road"

# Feedback capture (human confirms / corrects / refers; model unchanged)
& $PY src/feedback/api.py                 # review page + JSON API on http://127.0.0.1:8765/
& $PY src/feedback/dataset.py --description "first export"   # versioned labelled export, trains nothing

# Tests
& $PY -m pytest tests/ -v

# Secondary check (CFPB, isolated from the primary track)
& $PY src/cfpb/probe_cfpb.py      # gate: is narrative text available live?
& $PY src/cfpb/download_cfpb.py   # archived snapshot + verification gate
& $PY src/cfpb/run_cfpb_check.py  # same pipeline, separate report
```

`probe_cfpb.py` exits non-zero by design: it reports that the live CFPB API no
longer serves narratives. That is the expected result since 14 August 2026, and
it is why `download_cfpb.py` uses an archived snapshot.

**Windows note (fallback only).** The compiled extensions in the virtualenv are
unsigned, and Windows Smart App Control has intermittently refused to load
`sklearn/tree/_criterion*.pyd`, the Decision Tree / Random Forest engine
(Code Integrity events 3077/3033, observed 2026-09-25; the refusal lifted on
its own within minutes). `train_models.build_models()` therefore imports the
two tree classifiers lazily, so the deployed Linear SVM, `predict.py`, the
split helpers and every test that does not fit a tree model keep working while
the block is active. If the block is active and the full four-model comparison
must be reproduced, run the same commands inside a WSL2 Ubuntu distribution
(`wsl --install -d Ubuntu`, then create the virtualenv with `uv` there). Do not
disable Smart App Control for this project; it is not required.

---

## Project structure

```
src/
  config.py              every tunable value, in one place
  download_nyc311.py     resumable, per-type checkpointed Socrata pull
  inspect_nyc311.py      data audit -> reports/metrics/nyc311_inspection.md
  category_mapping.py    complaint_type -> service category (+ exclusions)
  preprocessing.py       shared text normaliser (both corpora)
  data_preparation.py    raw -> modelling dataset, with leakage guards
  train_models.py        4 classifiers x 2 splits
  evaluate_models.py     metrics, confusion matrices, comparison tables
  bootstrap_ci.py        group bootstrap 95% CIs from the recorded predictions (no retraining)
  error_analysis.py      per-error feature attribution on the saved split models (inference only)
  location_sensitivity.py inference-time sensitivity to location_type (no retraining)
  margin_analysis.py     deployed confidence and held-out margin ranking of the split-B error texts
  demo_attribution.py    per-feature attribution of the demo sentences on the deployed pipeline
  repeated_cv.py         5-fold x 5-seed descriptor-grouped CV of the 4 models (evaluation only)
  location_ablation.py   LR + SVM fitted WITHOUT location_type on the same 25 partitions (evaluation only)
  referral_evaluation.py "no active feature -> refer" rule, evaluated only (not implemented in predict.py)
  finalize_model.py      selection, calibration, threshold tuning, persistence
  routing.py             category -> department (NOT machine learning)
  predict.py             reusable end-to-end prediction function
  feedback/              human validation around the unchanged model (no training code)
    settings.py            paths and constants (config.py untouched)
    schema.py              SQLite DDL; predictions immutable, reviews append-only
    store.py               FeedbackStore: complaints, predictions, reviews, exports
    service.py             ComplaintService: router + store + model identity
    dataset.py             versioned labelled export with duplicate grouping
    api.py                 stdlib JSON API + review page (static/review.html)
  cfpb/                  SECONDARY corpus -- fully isolated
    probe_cfpb.py          narrative-availability gate
    download_cfpb.py       archived snapshot fetch + verification gate
    cfpb_categories.py     Product -> category, and its own routing table
    run_cfpb_check.py      same pipeline, separate report

tests/
  conftest.py            fixtures (deliberately messy synthetic data)
  test_preprocessing.py  normalisation, train/serve parity
  test_routing.py        routing contract, config integrity
  test_data_preparation.py  missing text, duplicates, invalid categories, empty
  test_ml_pipeline.py    training, persistence, split integrity, leakage
  test_evaluation.py     metric arithmetic, confusion extraction, model selection, threshold rule; persisted table/curve reproduced
  test_bootstrap.py      group resampling mechanics, paired replicates, alignment guard
  test_error_analysis.py confusion-pair counts, exact linear decomposition, field attribution
  test_location_sensitivity.py  field stripping, transition counts, top-2 margin, referral curve
  test_demo_attribution.py  per-fold decomposition, calibration reconstruction, recorded demo = router
  test_repeated_cv.py    seeded group folds, first-place counts, paired differences, persisted runs
  test_location_ablation.py  descriptor-only fit, partitions identical to Phase-8 CV, baseline reproduces it
  test_referral_evaluation.py  rule bookkeeping, matched-coverage referral, rule NOT in the router, persisted runs
  test_feedback.py       prediction preserved after correction, routing of corrections, immutability, export, API
  test_end_to_end.py     complaint -> prediction -> category -> department

complaint-routing-system/  application scaffold around this ML system (Nuxt frontend, NestJS backend,
                         Python ML service, PostgreSQL); see its README.md and ARCHITECTURE.md
reports/metrics/         measured results (CSV, JSON, Markdown)
reports/figures/         12 confusion matrices
models/primary/          NYC 311 artifacts
models/cfpb/             CFPB artifacts (separate by design)
data/raw/_cache/         per-type download checkpoints (resume support)
notebooks/               (empty; reserved for exploratory analysis)
```

---

## Limitations

These constrain what may be claimed from this work.

**The data is public service-request data, not institutional complaints.** NYC
311 records are municipal service requests submitted by the public. They are
**not** university data and **not** confidential institutional complaint
records. No claim is made about any institution's actual complaints.

**The primary corpus has no natural complaint prose.** Its text is
controlled-vocabulary picklist values averaging under three words, not
sentences a person typed. 306,000 mapped rows contain only 1,481 distinct
phrasings. This inflates split-A scores and limits generalisation to free-text
input. It is the reason split B and the CFPB check exist.

**`location_type` is a shortcut.** It is appended to the complaint text, is
constant within many complaint types, and drives 95.1% of split-B errors
(`reports/metrics/error_analysis.md`). Typed free text carries no such field,
so this signal is unavailable exactly when it would be needed. Training
without it (evaluation only) lowers held-out scores on descriptor-disjoint
folds, because a tenth of the rows then have no feature at all
(`reports/metrics/location_ablation.md`). Measurements, limitations and the
remaining untested remedy are in *What we learned*, item 1.

**The held-out sets are small in effective size.** Because phrasings repeat,
the split-A test set is 283 distinct texts and the split-B test set is 88
descriptor groups. Group-bootstrap 95% intervals are correspondingly wide
(split-B macro-F1 for the selected model: 0.8078 [0.6358, 0.8985]), and the
Linear SVM's macro-F1 margin over Logistic Regression on split B (+0.0239,
95% interval [−0.0868, +0.1278]) is not statistically resolved. Under 5 × 5
repeated grouped cross-validation the fold composition moves accuracy between
0.41 and 0.89 for the same model, and Linear SVM and Logistic Regression swap
places from seed to seed (`reports/metrics/repeated_cv.md`). Point estimates
should be read together with those intervals and ranges, not as precise
scores.

**The secondary corpus is an archived snapshot, not live data.** The CFPB
stopped publishing narratives on 14 August 2026. No equivalent live public
source of citizen-written complaint narrative was found: NYC, Chicago and San
Francisco 311 all strip it for PII reasons. A finding in its own right, and a
constraint on reproducing this work from live sources today.

**The NYC subset is a convenience sample.** Rows are taken in the order the
Socrata API returns them, because sorting is prohibitively slow at this scale
(a single 2,000-row page of Illegal Parking took >120 s sorted versus 1.4 s
unsorted). It is not a uniform random sample of each complaint type. One type,
Illegal Parking, was additionally taken by `unique_key`-ordered paging from an
earlier run of the downloader and is skewed to January 2024 — see
`EXPERIMENT_CONFIG.md` §2.

**Free-text input is out of distribution for the primary model.** The
functional demonstration in `predict.py` uses hand-written natural sentences.
Where these are misclassified, that is a genuine finding about the training
data, not a bug. The CFPB check is what demonstrates the method on real prose.
In the shipped demonstration run (2026-09-23), 8 of the 10 hand-written
complaints were routed and 2 were referred to manual review, both below the
0.65 threshold: *rats near the trash bins* (predicted Public Health & Pests at
confidence 0.571) and the junk string `asdfgh qwerty zxcvb` (0.419). Two
routed examples went to another category: *garbage … collected … building* →
Public Health & Pests (0.936) and *spray painted the wall of the store* →
Building Maintenance (0.908). `src/demo_attribution.py` traces each of these
to the same three causes as the held-out errors — a location token, a
category-design placement and a vocabulary gap — and the evidence is in
`reports/metrics/demo_attribution.md` and *What we learned*. The results are
reported as observed, not tuned away; the run is a demonstration, not an
evaluation.

**On resident-style sentences the model is measurably weaker.** A small
synthetic benchmark of 316 resident-style complaints now exists
(`data/benchmark/`). An AI assistant drafted it from seeded cells. The owner
reviewed 61 of its rows; the other 259 were accepted as drafted. The deployed
model was scored on the development half of that benchmark, 158 items:
- **Accuracy:** it picked the right category for 61.7% of the 149 in-scope
  items (95% interval 53.7–69.2%), against 72.3% on split B.
- **Routing at 0.65:** it routed 77.9% of the items automatically, and 70.7%
  of those were right (61.8–78.2%).
- **Confident errors:** 19 of its 57 errors came with confidence 0.90 or above.
- **Out of scope:** 7 of the 9 out-of-scope complaints were routed to an
  office instead of being referred.
- **Vocabulary:** on average 56% of a sentence's words are outside the
  model's vocabulary.

The text is synthetic and the sample is small, so this is evidence about
wording, not a measurement on real complaints. Report:
[`reports/metrics/benchmark_v1_current__dev.md`](reports/metrics/benchmark_v1_current__dev.md);
method and limits: `EXPERIMENT_CONFIG.md` §14.

**The application now uses candidate V2 (since 2 December 2026).**
- **What V2 is:** the same pipeline, threshold and categories, trained with
  everyday resident words added from a hand-written list
  (`src/resident_vocabulary.py`).
- **Sealed result:** on the benchmark's sealed half V2 chose the right category
  for 74.3% of complaints, against 63.5% for the model above. That is +10.8
  points, with a 95% interval of +4.7 to +16.9. It also sent 27 complaints to
  the wrong office, against 38.
- **What stays the same:** this README's results and `src/predict.py` still
  describe and use the previous model, which stays unchanged in
  `models/primary/` as the research baseline.

Details: `EXPERIMENT_CONFIG.md` §§15–16 and
`complaint-routing-system/docs/adr/0004-deploy-candidate-v2.md`.

**Department names are invented.** They illustrate a plausible structure. No
claim is made about NYC's internal organisation.

**The category taxonomy is a design choice.** The full dataset has several
hundred raw complaint types (~450 in the live audit); the 60 highest-volume
were downloaded, and a mapping of 89 named types (+15 excluded) grouped them
into 10 categories with documented reasoning, and law-enforcement,
social-services and consumer-protection types were excluded. Different
groupings would give different results. Any deployment would need its own
taxonomy.

**Results demonstrate technical feasibility on these datasets only.**
Performance in another organisation, city, or language would differ and would
have to be measured, not assumed.

**No result in this repository is estimated.** Every metric is produced by an
executed run and written by script. Values not yet measured are marked
`PENDING`.
