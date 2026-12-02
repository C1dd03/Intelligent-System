# Experiment Configuration & Reproducibility Record

Every value needed to reproduce this experiment. Metric values are filled in
only by executed runs — any entry still marked `PENDING` has not been measured.

---

## 1. Environment

| Item | Value |
|---|---|
| OS | Windows 11 Home Single Language, 10.0.26200 |
| Python | 3.13.14 (uv-managed for every audited run; python.org build since 2026-10-10, see below) |
| Environment manager | `uv` 0.11.23 (audited runs); `python -m venv` + pip since 2026-10-10 |
| Virtualenv location | `%USERPROFILE%\.venvs\ml-complaint` |
| Hardware | 16 GB RAM, 8 logical cores |

The virtualenv deliberately lives **outside** the project directory. The
project sits inside OneDrive, and a `.venv` there would sync thousands of files
and cause file-lock errors during installs.

### Pinned dependencies

See `requirements.txt`. Resolved versions actually used:

```
pandas==2.3.3       numpy==2.5.3         scikit-learn==1.9.1
scipy==1.18.1       joblib==1.6.0        matplotlib==3.11.2
requests==2.34.2    pytest==9.1.1
```

Recreate with the python.org CPython 3.13.14 build (installed per user; see
"Interpreter change" below) from `requirements.lock.txt`, the hash-checked lock
of the verified environment (all 31 packages, direct and transitive, each with
the SHA-256 of its wheel):

```powershell
& "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe" -m venv $env:USERPROFILE\.venvs\ml-complaint
& "$env:USERPROFILE\.venvs\ml-complaint\Scripts\python.exe" -m pip install --require-hashes --no-deps --only-binary=:all: -r requirements.lock.txt
```

The lock covers **Windows x86-64 with CPython 3.13.14 only**; another
platform or Python version needs its own lock. Installing from
`requirements.txt` alone re-resolves the transitive dependencies on the day it
runs (that is how `fonttools`, `pyparsing` and `pytz` came to differ between
this environment and the ML service's, resolved a week apart). Verified on
2026-10-10: a fresh environment built from the lock is byte-identical to this
one (9,219 files), `pip check` is clean, the root suite passes, and a lock with
one altered hash is refused.

### Windows Smart App Control (observed 2026-09-25)

Smart App Control is enforcing on this machine (registry
`HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy\VerifiedAndReputablePolicyState = 1`)
and every compiled extension in the virtualenv is unsigned. On 2026-09-25
between 11:50 and 11:59 UTC it refused to load
`sklearn\tree\_criterion.cp313-win_amd64.pyd` (16 Code Integrity events,
ids 3077/3033). While that held, two test modules failed at collection and only
77 of 121 tests ran. The refusal lifted on its own by 12:00 UTC without any
local change, consistent with the cloud-reputation behaviour of the feature.

Mitigation in the project: `train_models.build_models()` imports
`DecisionTreeClassifier` and `RandomForestClassifier` inside the function
rather than at module level (hyperparameters unchanged), so importing the
module no longer touches the tree extension. The deployed Linear SVM,
`predict.py`, the split helpers, `finalize_model.py` and the CFPB check do not
need it. Verified: after `import train_models`, no `sklearn.tree` or
`sklearn.ensemble` module is loaded; after `build_models()` both are.

Fallback if the block is active and the four-model comparison must be re-run:
a WSL2 Ubuntu distribution (`wsl --install -d Ubuntu`; WSL2 is present on
this machine but holds only the Docker Desktop distro). Smart App Control was
not weakened or disabled, and doing so is not required.

### Interpreter change (2026-10-10)

On 2026-10-09 Smart App Control began refusing the unsigned `python.exe` of
the uv-managed CPython 3.13.14 build every time (Code Integrity event 3077,
`os error 4551`), so neither virtualenv could start. Smart App Control was
left enabled. Instead:

- CPython 3.13.14 from python.org (Authenticode: Python Software Foundation,
  valid) was installed per user at `%LOCALAPPDATA%\Programs\Python\Python313`
  with no PATH change and no `py` launcher.
- Both virtualenvs (`%USERPROFILE%\.venvs\ml-complaint` and
  `complaint-routing-system\ml\.venv`) were recreated with `python -m venv`
  and the exact package versions they held. Every installed file outside
  bytecode caches and install bookkeeping is byte-identical to the previous
  environments (9,219 and 9,928 files compared by SHA-256), so only the
  interpreter build changed.
- Verified after the change: the model artifact and metadata hashes match
  `MODEL_MANIFEST.json`; the root test suite passes (254); the ML service
  tests pass (74); the ten `demo_attribution.json` sentences give the same
  category, confidence (4 dp) and normalised text as recorded.
- The previous uv-based environments are kept, unused, at
  `%USERPROFILE%\.venvs\_backup-2026-10-09\`.

Run tools as `python -m pytest` / `python -m pip`: the `Scripts\*.exe`
shortcuts pip generates are unsigned and may be blocked.

---

## 2. Primary dataset — NYC 311

| Item | Value |
|---|---|
| Name | 311 Service Requests from 2020 to Present |
| Source | NYC Open Data |
| Dataset ID | `erm2-nwe9` |
| API | `https://data.cityofnewyork.us/resource/erm2-nwe9.json` |
| Access | Public, no app token required |
| Date filter | `created_date >= 2024-01-01` |
| Sampling | Top 60 complaint types by volume, capped at 6,000 rows each |
| Rows downloaded | **360,000** (60 types × 6,000) |
| Actual date range | 2024-01-01 to 2026-09-18 |
| Raw file size | 54.6 MB (54,648,898 bytes) |
| Download date | 2026-09-20 (see `data/raw/nyc311_provenance.json`) |

### Request strategy — no sorting, no paging

Each complaint type is fetched in **one** request with no `$order` and no
`$offset`. This is a correctness requirement, not an optimisation. Measured on
`Illegal Parking` (1,530,887 rows in the window, per the cached type counts
in `data/raw/_cache/_complaint_type_counts.json`), a single 2,000-row page
took:

| Query | Time |
|---|---|
| `$order=unique_key` | timed out (>120 s) |
| `$order=:id` | 96.1 s |
| no `$order` | **1.4 s** |

Socrata must sort the entire matching set before applying an offset. Offset
paging *without* a sort is unsafe because rows can repeat or be skipped, so the
only sound option is to avoid paging entirely. Socrata serves up to 50,000 rows
per request, well above the 6,000-row cap.

**Sampling caveat.** Without `$order`, this takes rows in whatever order the
API returns them. That is a convenience sample, **not** a uniform random sample
of each complaint type. It is recorded as such rather than described as random
sampling.

**One type has a different provenance.** Illegal Parking's 6,000 rows were
taken by `unique_key`-ordered paging from an earlier run of the downloader
(the first 6,000 requests on or after 2024-01-01 — all from January 2024,
`unique_key` 59,886,871–59,934,666), while the other 59 types were unordered
single requests spanning the full window. That earlier run, believed to have
died, completed after the intended one and rewrote `nyc311_raw.csv` at
2026-09-20 15:57:02 UTC; `data_preparation.py` and `train_models.py` consumed the
rewritten file, so the modelled dataset contains exactly this mixture and every
downstream artifact is consistent with it. It is recorded here rather than
resampled, because resampling would change the training data. (Diagnosed from
file timestamps and key ordering during the final audit; the regenerated
inspection report reflects the file that was modelled.)

**Provenance of the timings above.** The >120 s / 96.1 s / 1.4 s figures were
measured on 2026-09-20 with a one-off probe during the audit phase; the probe's
console output was not persisted and the figures are reported as observed.

**Provenance statement.** This is public municipal service-request data. It is
**not** university data, **not** confidential institutional complaint records,
and this project has no access to the internal organisational structure of the
City of New York.

### Why a subset

The 2020-present slice holds roughly 22.5 million rows and is dominated by a
few complaint types (Illegal Parking alone is ~2.9 million). Downloading it
whole would be wasteful and would produce an unusable class distribution.
Capping per type at query time is what keeps the data workable.

### Column roles

| Role | Columns |
|---|---|
| Features | `descriptor`, `descriptor_2`, `location_type` |
| Label source | `complaint_type` |
| Routing validation only | `agency`, `agency_name` |
| Never downloaded | `resolution_description` |

`resolution_description` is excluded from the download entirely. It is written
*after* resolution and names the responding agency verbatim — e.g. *"NYC Parks
performed the work necessary to correct the condition."* Using it would be
target leakage of the most direct kind.

---

## 3. The central dataset limitation

**NYC 311 contains no citizen-written complaint narrative.** This was verified
against all 48 columns of the live dataset metadata during the project audit
(Socrata metadata API, 2026-09-20; the column dump was not persisted and is
reported as observed — the download itself records the 11 columns retrieved).

The three text-bearing fields form nested *controlled picklists*:

```
complaint_type   ->  descriptor        ->  descriptor_2
"Street Condition"   "Pothole"             "N/A"
"Rodent"             "Rat Sighting"        "Unspecified"
"HEAT/HOT WATER"     "ENTIRE BUILDING"     "NO HEAT"
```

The mapping between them is near-deterministic: `Pothole` occurs only under
`Street Condition`, `Rat Sighting` only under `Rodent`. The exact measured
share of unambiguous descriptors is reported in
`reports/metrics/nyc311_inspection.md`.

Chicago and San Francisco 311 were also checked during the audit (via their
live APIs on 2026-09-20; probe output not persisted) and have the same gap —
cities strip narratives for PII reasons.

**Consequence.** A classifier trained on this text can reach very high accuracy
on a standard random split by memorising a lookup table rather than learning
anything about language. This project does not hide that; it measures it (§6
and §9) and adds a second corpus of genuine prose (§12).

---

## 4. Category design

Raw `complaint_type` values are grouped into service categories by
`src/category_mapping.py`.

**Why group.** The full 2020-present dataset has several hundred raw complaint
types (~450 seen in the live audit); the 60 highest-volume were downloaded, and
the mapping table names 89 mapped + 15 excluded types. Most raw types are too
rare to train on, several are near-duplicates of each other (`Dirty Condition` / `Dirty Conditions`,
`Missed Collection` / `Missed Collection (All Materials)`), many too
fine-grained to correspond to a distinct department.

| Service category | Example complaint types folded in |
|---|---|
| Road Infrastructure | Street Condition, Sidewalk Condition, Curb Condition, Snow or Ice |
| Street Lighting & Signals | Street Light Condition, Traffic Signal Condition, Street Sign – Damaged |
| Water & Sewer | Water System, Sewer, Water Conservation |
| Waste & Sanitation | Missed Collection, Dirty Condition, Illegal Dumping, Bulky Item Collection |
| Parks & Grounds | Damaged Tree, Overgrown Tree/Branches, Dead/Dying Tree, New Tree Request |
| Building Maintenance | HEAT/HOT WATER, PLUMBING, PAINT/PLASTER, ELECTRIC, Elevator, WATER LEAK |
| Public Health & Pests | Rodent, UNSANITARY CONDITION, Dead Animal, Air Quality, Lead |
| Noise & Disturbance | Noise – Residential / Street / Commercial / Vehicle / Park |
| Parking & Vehicles | Illegal Parking, Blocked Driveway, Abandoned Vehicle, Derelict Vehicles |
| Graffiti & Vandalism | Graffiti |

Final per-category row counts are measured — see *Measured outcome of
preparation* below (Road Infrastructure 25,000 … Graffiti & Vandalism 6,000;
203,000 total) and `reports/metrics/data_preparation_stats.json`.

### Documented ambiguous rulings

Two mappings are genuinely contestable and are recorded rather than decided
silently:

**`WATER LEAK` → Building Maintenance, not Water & Sewer.** Its descriptors
(`HEAVY FLOW`, `SLOW LEAK`) are in-apartment leaks handled by Housing
Preservation & Development, not water-main faults handled by Environmental
Protection. `Water System` covers the latter and maps to Water & Sewer.

**`Root/Sewer/Sidewalk Condition` → Road Infrastructure.** It spans trees,
sewers and sidewalks. Filed under roads because the reported defect and the
repair are both to the sidewalk surface.

### Excluded complaint types — measured

Of the 60 downloaded types, **9 were excluded by design** and **0 were
unmapped** (the taxonomy covers every type present). 54,000 of 360,000 rows
were dropped. Reasons are recorded per type in `EXCLUDED_COMPLAINT_TYPES`
(`src/category_mapping.py`):

| Excluded type | Group |
|---|---|
| Drug Activity | law enforcement |
| Panhandling | law enforcement |
| Illegal Fireworks | law enforcement |
| Non-Emergency Police Matter | law enforcement |
| Homeless Person Assistance | social services |
| Encampment | social services |
| Consumer Complaint | consumer protection |
| Vendor Enforcement | licensing enforcement |
| Animal-Abuse | animal welfare enforcement |

These are real 311 requests but do not route to a facilities service
department, which is what this system models. Several also carry `N/A` as their
descriptor (Encampment, Panhandling, Illegal Fireworks), so they would supply
no usable text in any case.

The mapping table also contains entries for types not present in this
particular download (e.g. Outdoor Dining, NonCompliance with Phased Reopening).
They are retained so the taxonomy stays valid if the date window or the
top-N cut changes.

### Measured outcome of preparation

| Quantity | Value |
|---|---|
| Raw rows | 360,000 |
| Rows carrying a category | 306,000 |
| Rows dropped for empty text | 0 |
| **Distinct complaint texts** (306,000 mapped rows) | **1,481** |
| Distinct complaint texts after the per-category cap (203,000 rows) | 1,412 |
| Mean repetitions per phrasing | 206.6 |
| Texts mapping to >1 category | 0 |
| Final rows after per-category cap | **203,000** |

Final distribution: Road Infrastructure 25,000 · Parking & Vehicles 25,000 ·
Public Health & Pests 25,000 · Noise & Disturbance 25,000 ·
Building Maintenance 25,000 · Parks & Grounds 24,000 · Waste & Sanitation
24,000 · Street Lighting & Signals 12,000 · Water & Sewer 12,000 ·
Graffiti & Vandalism 6,000. Residual imbalance 4.2:1, handled by
`class_weight='balanced'`.

---

## 5. Preprocessing

Implemented in `src/preprocessing.py`. Each step is justified; techniques that
would not help here are deliberately omitted.

| Step | Rationale |
|---|---|
| Lowercase | Casing is inconsistent between agencies (`HEAT/HOT WATER` vs `Street Condition`) |
| Sentinel removal | `N/A`, `Unspecified`, `(blank)` are missing values in text form |
| `/ - _ , ; : ( ) [ ]` → space | These join real words; deleting them would fuse `PAINT/PLASTER` into one token |
| Strip remaining punctuation | Carries no categorical signal |
| Collapse whitespace | Normalises the field join |
| Drop rows under 2 chars | Unclassifiable |

**Not applied, and why:**

- **Stemming / lemmatisation** — the vocabulary is small and controlled;
  stemming was expected to collapse distinct terms for no measurable gain and
  adds a dependency. The demonstration attribution (§10, 2026-09-25) later
  found typed forms missing their existing features — *rats* / *rat*, *bins*
  / *bin*, *collected* / *collection* — so stemming is now a **candidate for
  a later evaluation-only experiment; it has not been implemented** and the
  shipped pipeline is unchanged.
- **Separate stop-word pass** — handled inside `TfidfVectorizer` via
  `stop_words='english'`, so the stored pipeline stays self-consistent at
  prediction time.
- **Digit stripping** — digits are retained; in CFPB narratives they appear in
  redactions and amounts that can be informative.

Training normalises whole columns; prediction normalises one string. Both route
through the same implementation, and a test asserts they agree — a divergence
there would be silent train/serve skew.

---

## 6. Train / test methodology

| Item | Value |
|---|---|
| Random seed | **42** (everywhere) |
| Test size | 0.20 |
| Duplicate handling | none dropped; group-aware splitting keeps each phrasing wholly on one side (text overlap **0**, both splits) |

### Group-aware splitting instead of global deduplication

The feature fields are picklists, so identical text recurs across thousands of
service requests — 306,000 mapped rows contain only **1,481** distinct
phrasings. Left unaddressed, identical text would appear in both train and
test.

Global deduplication was implemented first and then rejected on measurement: it
leaves ~1,481 rows with the smallest category at 10, far too small and too
skewed for stable macro-averaged metrics.

The requirement — duplicate records must not span train and test — is instead
met by **group-aware splitting**, which keeps every occurrence of a phrasing
wholly on one side. That preserves realistic class frequencies and a usable
dataset size while giving the same guarantee. Verified: complaint-text overlap
is **0** on both splits. Each phrasing's frequency is retained in
`source_row_count`.

### Two splits

**Split A — standard.** 80/20 hold-out grouped on `complaint_text`. Measures
the operational ceiling with realistic class frequencies.

**Split B — descriptor-disjoint.** `GroupShuffleSplit` grouped on the raw
`descriptor` string, so no descriptor appears on both sides. The model must
generalise across shared words — e.g. from *"branch or limb has fallen down"*
to *"entire tree has fallen down"* — rather than recognise a memorised phrase.

The **gap between A and B** is the quantity of interest. It measures how much
of split A's score comes from the controlled vocabulary rather than from
learned language. Reporting A alone would overstate what the model has learned.

### Leakage risks identified and how each is handled

| Risk | Control |
|---|---|
| TF-IDF fitted on test data | Vectorizer lives inside the `Pipeline`; fitted per training fold only |
| Label text inside the feature | `complaint_type` never enters `complaint_text`; asserted by rebuild in `data_preparation.verify_no_leakage` |
| Agency as a feature | `agency` / `agency_name` excluded from features; near-deterministic with the target |
| Resolution text as a feature | `resolution_description` never downloaded |
| Duplicate rows spanning the split | `GroupShuffleSplit` on `complaint_text`; `train_models.verify_split` raises on any overlap (measured 0, both splits) |
| Memorised descriptor strings | Split B holds out whole descriptors |

---

## 7. Feature extraction — TF-IDF

| Parameter | Value | Reason |
|---|---|---|
| `ngram_range` | `(1, 2)` | Bigrams matter: *water leak* differs from *water* |
| `min_df` | `2` | Drops one-off terms and typos |
| `sublinear_tf` | `True` | `1 + log(tf)`; damps repeated tokens |
| `stop_words` | `'english'` | sklearn's built-in list; no NLTK download needed |
| `strip_accents` | `'unicode'` | Normalises accented characters |

TF-IDF weights a term by how often it appears in a complaint against how rare
it is across the corpus, so terms like *pothole* or *hydrant* outweigh generic
ones. It is used rather than raw counts because it is simple, fast, fully
inspectable, and reproducible — appropriate for a student-level, explainable
implementation.

---

## 8. Classifiers

All four use `class_weight='balanced'` and `random_state=42`.

| Model | Settings |
|---|---|
| Logistic Regression | `max_iter=2000` |
| Decision Tree | defaults |
| Random Forest | `n_estimators=200`, `n_jobs=-1` |
| Linear SVM | `LinearSVC` defaults |

---

## 9. Results

Measured by `src/evaluate_models.py`; source of truth is
`reports/metrics/model_comparison.csv`. Nothing here is estimated.

Dataset: 203,000 rows, 10 categories.
Split A train/test **163,513 / 39,487** · Split B train/test **143,984 / 59,016**.
Verified leakage checks: complaint-text overlap **0** on both splits;
descriptor overlap **0** on split B.

### Split A — text-grouped hold-out

| Model | Accuracy | Precision (macro) | Recall (macro) | F1 (macro) | F1 (wtd) | Fit (s) |
|---|---|---|---|---|---|---|
| Logistic Regression | 0.9156 | 0.9326 | 0.8823 | 0.8921 | 0.9123 | 4.5 |
| Decision Tree | 0.7266 | 0.8008 | 0.7610 | 0.7293 | 0.7064 | 4.3 |
| Random Forest | 0.7228 | 0.8096 | 0.7625 | 0.7222 | 0.6877 | 18.9 |
| **Linear SVM** | **0.9665** | **0.9750** | **0.9573** | **0.9642** | **0.9662** | 169.2 |

### Split B — descriptor-disjoint

| Model | Accuracy | Precision (macro) | Recall (macro) | F1 (macro) | F1 (wtd) | Fit (s) |
|---|---|---|---|---|---|---|
| Logistic Regression | 0.7261 | 0.8137 | 0.8453 | 0.7839 | 0.7053 | 3.7 |
| Decision Tree | 0.5002 | 0.6784 | 0.6752 | 0.5788 | 0.4603 | 5.3 |
| Random Forest | 0.5653 | 0.8133 | 0.7683 | 0.6870 | 0.5140 | 15.1 |
| **Linear SVM** | **0.7232** | **0.8546** | **0.8429** | **0.8078** | **0.7103** | 123.4 |

### Generalisation gap (macro-F1, A − B)

| Model | A | B | Gap |
|---|---|---|---|
| Random Forest | 0.7222 | 0.6870 | 0.0352 |
| Logistic Regression | 0.8921 | 0.7839 | 0.1082 |
| Decision Tree | 0.7293 | 0.5788 | 0.1505 |
| Linear SVM | 0.9642 | 0.8078 | 0.1564 |

Every model loses ground when whole descriptor strings are held out, which is
the expected consequence of a controlled vocabulary. Random Forest's small gap
reflects a weak split-A score rather than better generalisation — it is the
**worst** model on split A (macro-F1 0.7222 vs Decision Tree 0.7293; accuracy
0.7228 vs 0.7266) and second-worst on split B.

No convergence warnings were observed in the training console output (checked
by grep; the console log is not a persisted artifact).

### Dominant misclassification pattern

Under split B the selected model sends **69.5% of Waste & Sanitation to Road
Infrastructure** (10,797 of 15,528 test rows). Deprived of the waste-specific
descriptors it memorised, the model falls back on shared street-context
vocabulary. Secondary confusions: Public Health & Pests → Building Maintenance
(33.2%) and Noise & Disturbance → Building Maintenance (22.8%), both cases
where the residential-building context dominates the remaining signal.

Per-class detail (Linear SVM, split B) shows the mechanism clearly:

| Category | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| Graffiti & Vandalism | 1.0000 | 1.0000 | 1.0000 | 309 |
| Water & Sewer | 1.0000 | 0.9769 | 0.9883 | 1,124 |
| Parking & Vehicles | 0.9010 | 0.9997 | 0.9478 | 11,370 |
| Parks & Grounds | 0.9975 | 0.8831 | 0.9368 | 3,208 |
| Noise & Disturbance | 0.9602 | 0.7702 | 0.8548 | 6,668 |
| Street Lighting & Signals | 0.6948 | 0.9933 | 0.8177 | 745 |
| Public Health & Pests | 0.9967 | 0.6552 | 0.7906 | 5,939 |
| Building Maintenance | 0.5692 | 0.9981 | 0.7249 | 4,695 |
| Road Infrastructure | 0.4265 | 0.8661 | 0.5715 | 9,430 |
| **Waste & Sanitation** | **1.0000** | **0.2868** | **0.4457** | **15,528** |

The failure is asymmetric, and that asymmetry is the finding. **Waste &
Sanitation has perfect precision but 0.29 recall** — when the model says
"waste" it is always right, but it misses 71% of waste complaints. Those misses
are almost single-destination: of 11,075 misclassified Waste & Sanitation rows,
10,797 (97.5%) land in **Road Infrastructure**, 213 in Noise & Disturbance and
only 52 in Building Maintenance (`predictions__descriptor_disjoint.csv`).
Road Infrastructure (precision 0.43) and **Building Maintenance** (precision
0.57) are the two broadest, most vocabulary-rich categories and both become
over-inclusive sinks — but for different classes: Road Infrastructure absorbs
Waste & Sanitation, while Building Maintenance absorbs Public Health & Pests
(1,972 rows) and Noise & Disturbance (1,519 rows).

In other words: with memorisable descriptors removed, the model retains the
narrow, distinctive categories (Graffiti, Water & Sewer, Parking) and collapses
the rest toward whichever category owns the most generic vocabulary. This is
precisely what a controlled-vocabulary corpus predicts.

The single clearest illustration — the same model, the same category, the two
splits:

| Split | Precision | Recall | F1 |
|---|---|---|---|
| A (text-grouped) | 1.0000 | 1.0000 | **1.0000** |
| B (descriptor-disjoint) | 1.0000 | 0.2868 | **0.4457** |

*Waste & Sanitation, Linear SVM.* On split A the category looks perfectly
solved. On split B it is the worst class in the system. Reporting split A alone
would have presented a lookup table as a language model — which is exactly the
failure mode this evaluation design exists to prevent.

### Selection

**Linear SVM**, selected on macro-F1 under split B (0.8078), where it also
leads on split A (0.9642). It is by far the slowest to fit (169 s vs 4 s for
Logistic Regression), which would matter for frequent retraining but not for
inference. The selection is the outcome of the pre-registered rule applied to
this one partition; the group bootstrap (below) does not resolve its margin
over Logistic Regression, and the repeated grouped cross-validation (below)
puts Logistic Regression ahead on average. **Linear SVM is the deployed model
by rule, not by demonstrated superiority over Logistic Regression.**

### Selection rule

The deployment model is chosen on **macro-F1 under split B**, not accuracy.

- Macro-F1 because the categories are imbalanced; accuracy can look good while
  small categories fail.
- Split B because the deployed system accepts complaints typed by a user, i.e.
  phrasings it has never seen. Split A rewards recognising descriptor strings
  already present in training.

Selected model: **Linear SVM** (`linear_svm`), macro-F1 **0.8078** on split B
(accuracy 0.7232); ranking linear_svm 0.8078 > logistic_regression 0.7839 >
random_forest 0.6870 > decision_tree 0.5788 — written to
`models/primary/model_metadata.json`.

### Uncertainty — group bootstrap 95% confidence intervals (2026-09-25)

Computed by `src/bootstrap_ci.py` from the recorded held-out predictions
(`models/primary/predictions__<split>.csv`). Nothing was retrained and no
model was loaded. Results: `reports/metrics/bootstrap_ci.{csv,json,md}`.

**Why groups.** The test sets are repeated phrasings, not independent rows:
split A's 39,487 rows are 283 distinct complaint texts; split B's 59,016 rows
are 88 descriptor groups, and every row in a group carries the same
prediction. A row-level bootstrap would treat the copies as independent and
give intervals that are far too narrow. The resampling unit is therefore the
group (cluster bootstrap): each replicate draws G groups with replacement from
the G groups in the test set and keeps every row of each drawn group as many
times as it was drawn. Split A resamples distinct texts; split B resamples
descriptor groups, the unit the split itself was made on.

**Procedure.** 2,000 replicates per split; draws from
`numpy.random.default_rng(42)`, made once per split and shared by all four
models, so between-model differences are paired. Each replicate is scored with
`evaluate_models.compute_metrics`, the tested function that produced the
tables above; labels are integer-coded (one-to-one, so every metric is
identical) which makes scoring ~20× faster. Interval = 2.5th–97.5th percentile
of the replicate scores. Before writing anything the script asserts that every
recomputed point estimate equals `model_comparison.csv` to 4 dp, and
`tests/test_bootstrap.py` re-checks the persisted file. Runtime 133 s (A) +
160 s (B). The draws were reproduced independently in a read-only check on the
same day and gave the same percentiles to 4 dp.

Split A — text-grouped hold-out (283 units, 39,487 rows)

| Model | Accuracy | 95% CI | Macro-F1 | 95% CI |
|---|---|---|---|---|
| Logistic Regression | 0.9156 | [0.8444, 0.9671] | 0.8921 | [0.7804, 0.9630] |
| Decision Tree | 0.7266 | [0.5195, 0.9098] | 0.7293 | [0.6122, 0.8772] |
| Random Forest | 0.7228 | [0.5206, 0.9141] | 0.7222 | [0.5886, 0.8788] |
| Linear SVM | 0.9665 | [0.9256, 0.9927] | 0.9642 | [0.8606, 0.9916] |

Split B — descriptor-disjoint (88 units, 59,016 rows)

| Model | Accuracy | 95% CI | Macro-F1 | 95% CI |
|---|---|---|---|---|
| Logistic Regression | 0.7261 | [0.5371, 0.9194] | 0.7839 | [0.5953, 0.8924] |
| Decision Tree | 0.5002 | [0.3102, 0.6884] | 0.5788 | [0.3616, 0.6723] |
| Random Forest | 0.5653 | [0.3777, 0.7770] | 0.6870 | [0.4936, 0.7710] |
| Linear SVM | 0.7232 | [0.5327, 0.9140] | 0.8078 | [0.6358, 0.8985] |

Paired comparison on split B, Linear SVM minus Logistic Regression, same
resampled groups:

| Metric | Point difference | 95% CI | Replicates > 0 | Excludes 0 |
|---|---|---|---|---|
| macro-F1 (selection metric) | +0.0239 | [−0.0868, +0.1278] | 75.8% | no |
| accuracy | −0.0029 | [−0.0581, +0.0361] | 50.4% | no |

**Reading.** Split-B interval widths are 0.26–0.31 for macro-F1 and 0.38–0.40
for accuracy. With 88 resampling units, the five largest holding 43% of the
rows, a single descriptor group can move accuracy by several points. Every
split-B interval overlaps every other; overlap of individual intervals is not
a pairwise test, and the only pairwise test computed is the paired one above.
That test does not separate the two selection candidates: the Linear SVM's
+0.0239 macro-F1 margin lies inside resampling noise (the interval spans zero;
75.8% of replicates favour it), and on accuracy the two are a coin flip
(50.4%). The selection rule — macro-F1 on split B, fixed before the results
were seen — still returns Linear SVM and it remains the deployed model; the
record now states that its advantage over Logistic Regression on this test set
is not statistically established.

**Why the bootstrap mean sits below the point estimate for macro-F1** (e.g.
0.7748 vs 0.8078, Linear SVM, split B). Small categories rest on very few
descriptor groups in the split-B test set — Graffiti & Vandalism on **one**
group (309 rows), Water & Sewer on 3, Noise & Disturbance on 4 — so a
replicate can omit a category entirely. Measured on the reproduced draws:
57.8% of replicates contain all 10 true classes (mean macro-F1 0.7850), 39.3%
contain 9 (0.7632) and 2.9% contain 8 (0.7281). Omitting a class that the
model scores perfectly (Graffiti F1 1.0000, Water & Sewer 0.9883) lowers the
macro average, and a class absent from `y_true` but still predicted scores 0.
This is a property of macro averaging under cluster resampling, not a defect
in the model, and it is one more reason the per-class split-B figures for the
smallest categories should be treated as fragile: Graffiti & Vandalism's
perfect split-B score is the score on a single descriptor group.

### Error analysis — where the errors come from (2026-09-25)

Computed by `src/error_analysis.py`, read-only, from the recorded predictions,
the saved per-split Linear SVM pipelines (`<split>__linear_svm.joblib`, which
reproduce the recorded predictions on 100.00% of rows on both splits) and the
prepared dataset. Full report: `reports/metrics/error_analysis.md`; every
misclassified distinct text with its decomposition:
`error_analysis__texts.csv`; feature evidence: `error_analysis__features.csv`;
all confusion pairs: `error_analysis__confusion_pairs.csv`.

**Method.** LinearSVC is linear, so for a misclassified text
score(predicted) − score(actual) = Σ_f tfidf(f)·(w_pred[f] − w_actual[f]) +
(b_pred − b_actual), exactly; each feature's term is its contribution, and the
sum is asserted against the pipeline's own `decision_function`. Every token is
attributed to the field it came from (descriptor, descriptor_2 or
location_type) by re-deriving the raw fields behind each distinct text and
checking that they concatenate to the text. For the features doing the
pushing, the training fold is searched for the rows that contain them, per
category and per raw complaint type / agency.

**Split B overview.** 16,336 of 59,016 rows wrong (27.7%), from **48 of 402
distinct texts** and 23 of 88 descriptor groups. Split A: 1,321 of 39,487
wrong (3.3%), from 8 of 283 distinct texts.

| Split-B pattern | Rows | % of actual | Texts | Descr. groups | Raw types (agency) | Push from location_type | Largest margin |
|---|---|---|---|---|---|---|---|
| Waste & Sanitation → Road Infrastructure | 10,797 | 69.5% | 12 | 5 | Illegal Dumping 6,000; Dirty Condition 4,797 (DSNY) | 61.2% (+15.7% mixed) | +1.44 |
| Public Health & Pests → Building Maintenance | 1,972 | 33.2% | 8 | 2 | UNSANITARY CONDITION 1,970 (HPD) | 100.0% | +3.41 |
| Noise & Disturbance → Building Maintenance | 1,519 | 22.8% | 1 | 1 | Noise - Residential (NYPD) | 100.0% | +0.20 |
| Road Infrastructure → Parking & Vehicles | 1,249 | 13.2% | 3 | 3 | Traffic 1,228 (NYPD); Sidewalk Condition 20 | 85.1% (+13.4% mixed) | +0.02 (1,228 rows) |
| Waste & Sanitation → Noise & Disturbance | 213 | 1.4% | 2 | 1 | Dirty Condition (DSNY) | 0% | +0.28 |
| Parks & Grounds → Street Lighting & Signals | 204 | 6.4% | 1 | 1 | Overgrown Tree/Branches (DPR) | 0% | +0.44 |
| Parks & Grounds → Road Infrastructure | 171 | 5.3% | 5 | 1 | Maintenance or Facility (DPR) | 0.3% | +0.59 |
| *All false positives predicted as Building Maintenance* | 3,547 | — | 12 | 6 | UNSANITARY CONDITION 1,970; Noise - Residential 1,519; other 58 | 99.4% | +3.41 |

The four location-driven patterns account for **15,537 of the 16,336 wrong
rows (95.1%)**.

**Evidence, pattern by pattern.**

*Waste & Sanitation → Road Infrastructure.* The largest single text, *removal
request sidewalk* (3,882 rows, Illegal Dumping), has **zero pull toward
Waste**: "removal" is out of vocabulary and "request" was learned from
Sidewalk Condition / DOT (252 Road rows, 0 Waste rows). The push is "sidewalk"
[location] +0.40, "request sidewalk" +0.30, "request" +0.12. For *trash
littering sidewalk* (3,012 rows) the model did learn "trash" ⇒ Waste (−0.49
toward Road) but "sidewalk" [location] +0.73 outweighs it: in the split-B
model "sidewalk" carries +1.80 for Road against "trash" +1.05 for Waste.
"sidewalk" occurs in 8,103 Road training rows (66% of its training
occurrences are the location field) versus 4,154 Waste rows; the Road rows
come from Sidewalk Condition / DOT (4,131), Traffic / NYPD (2,105) and
Obstruction / DSNY (1,847). *chronic dumping sidewalk* (475) and *chronic
dumping street* (163) are pushed by "chronic" +0.78/+0.80, a word whose only
training occurrences are 396 Traffic / NYPD rows labelled Road; "dumping" is
out of vocabulary. Across the pattern, 61% of the push is location-only
features, 16% mixed, 23% descriptor.

*Public Health & Pests → Building Maintenance.* Eight texts, all HPD
UNSANITARY CONDITION with descriptor PESTS (*pests mice residential building*
827, *pests roaches …* 719, …). "pests", "mice", "roaches", "flies", "bugs",
"termites", "fleas" are **all out of vocabulary** (the PESTS descriptor group
is held out by the split), so the only active features are the location
tokens: "residential building" +1.66, "residential" +1.00, "building" +0.73,
margin +3.41 with **zero pull toward the actual class**. "residential
building" is the highest-weighted feature of the Building Maintenance class
(+2.63); it occurs in 16,371 of 20,305 Building Maintenance training rows
(80.6%; 94% of its occurrences are the location field) and 79.3% of all
training rows that contain it are Building Maintenance.

*Noise & Disturbance → Building Maintenance.* One text, *banging pounding
residential building house* (1,519 rows, NYPD). "banging" and "pounding" are
out of vocabulary. The decision is location against location: "residential
building" +0.95, "building" +0.62, "residential" +0.47 toward Building
Maintenance versus "building house" −1.03 and "house" −0.97 toward Noise
(the Noise-Residential location is *Residential Building/House*); net margin
only +0.20.

*Road Infrastructure → Parking & Vehicles.* *truck route violation street
sidewalk* (1,228 rows, NYPD Traffic): "route" out of vocabulary; "street
sidewalk" [location] +1.04 (4,136 Parking training rows, **all** Illegal
Parking / NYPD) against "violation" −0.44 and "sidewalk" −0.38; margin
**+0.02**, the narrowest of any major pattern.

*Waste & Sanitation → Noise & Disturbance.* *dog waste not picked up by dog
owner sidewalk* (203): "dog" +0.69 — its 575 training occurrences are all
Noise / DEP rows and none are Waste — against "waste" −0.36. *Parks & Grounds
→ Street Lighting & Signals.* *clear street light street* (204, Overgrown
Tree/Branches): "light" +0.57 and "street light" +0.44, learned from 4,990–5,098
Street Light Condition / DOT rows; the descriptor itself names the street
light. *Parks & Grounds → Road Infrastructure.* *grass weeds …* (171, five
texts): "grass" / "weeds" / "weeds grass" (+0.63/+0.37/+0.37) occur in 479
training rows, **all Obstruction / DSNY labelled Road Infrastructure**,
against "park" [location] −0.93.

*Split A (operational).* Eight texts. *snow tracking street* (477): "snow" from
708 Maintenance or Facility / DPR rows; *rough pitted or cracked roads street*
(146): "cracked" from 1,383 Damaged Tree / DPR rows; *noise air condition
ventilation equipment nv1 nv1* (286): "air" / "ventilation" from Air Quality /
DEP and Indoor Air Quality / DOHMH; *sewer odor sa2 sa2* (266): "odor" from
3,248 Public Health & Pests rows and 0 Water & Sewer rows, margin +1.41. All
descriptor-driven; location contributes nothing on split A's errors.

**What the split-B model is learning (top weights per class).** Building
Maintenance: "residential building" +2.63 (94% location), "building" +1.89
(83%), "residential" +1.66 (78%). Parks & Grounds: "park" +3.51 (90%
location), "street curbside" / "curbside" +1.52 / +1.47 (100%). Parking &
Vehicles: "street sidewalk" +1.11 (81%). Road Infrastructure: "sidewalk"
+1.80 (66%). Water & Sewer's strongest features after "hydrant" are DEP
descriptor codes ("wlwp", "wnw", "sa2", "sj"). Street Lighting & Signals'
features include the literal words "location type" / "type" / "location"
(5,708 rows, 0% from the location field, i.e. inside the descriptor text).
Three of ten classes — Building Maintenance, Parks & Grounds and Road
Infrastructure — therefore carry a mostly location-derived value (training
location share ≥ 50%) among their top three weights; Parking & Vehicles has
one ("street sidewalk", 81%) in fourth place.

**Category composition of the split-B training fold (agency).** Road
Infrastructure is 50% non-DOT: DOT 7,813; DSNY 5,366 (Obstruction 4,120, Snow
or Ice 1,246); NYPD 2,349 (Traffic). Public Health & Pests spans DEP 7,118,
DOHMH 6,995, DSNY 3,297 (Dead Animal) and HPD 1,651. Parking & Vehicles: DSNY
4,978 (derelict vehicles), TLC 4,516, NYPD 4,136. Building Maintenance: HPD
15,030, DOB 5,275. Parks & Grounds, Street Lighting & Signals, Waste &
Sanitation and Water & Sewer are single-agency.

**Dataset / category issue or model issue?**

1. *Feature construction — `location_type` is appended to the text and acts
   as a shortcut* (dataset issue; 95.1% of split-B wrong rows). When the
   descriptor is unseen, the location picklist is the only signal left and
   it is tied to the agency's form, not the complaint: HPD forms say
   *Residential Building*, NYPD enforcement forms say *Street/Sidewalk*, DSNY
   forms say *Sidewalk*. The model weights those tokens as strongly as real
   complaint words because in training they predict the label almost as
   well. This is the documented `location_type` shortcut (§3) now measured
   on every error; Phase 5 quantifies it directly by ablation.
2. *Category design* (dataset issue; the second cause in three of the four
   large patterns). Road Infrastructure holds three agencies' types;
   Obstruction / DSNY and Traffic / NYPD supply the "grass", "weeds",
   "property", "chronic" and "street" evidence that pulls Waste and Parks
   texts into Road, and Traffic's own NYPD location value is what sends
   *truck route violation* to Parking & Vehicles. UNSANITARY CONDITION is
   the one HPD type not in Building Maintenance; the data's own agency
   treats it as a residential-building condition, and the model follows the
   data. These are mapping choices recorded in `category_mapping.py` (§4);
   the evidence here says the corpus disagrees with two of them (Obstruction
   → Road; UNSANITARY CONDITION → Public Health & Pests) and questions a
   third (Traffic → Road). Phase 12 is the place to decide on them.
3. *Vocabulary coverage of a held-out descriptor* (inherent to split B, not
   a defect). In every large pattern the complaint-specific words are out of
   vocabulary because the split holds out the whole descriptor. This is what
   split B is designed to measure; it means the split-B score is a floor
   for "no memorised phrasing", not an estimate of typed-text performance.
4. *Genuine bag-of-words limitations* (model issue; 417 split-B rows, 2.6%
   of errors, plus most of split A's 1,321): a word whose only training
   context is another category decides the row — "dog" (Noise), "street
   light" (Lighting), "odor" (Public Health), "cracked" / "snow" (Parks). No
   category redesign fixes these; they need either the missing descriptor
   in training or a representation that uses context.
5. *Near-misses the abstention rule could catch* (model behaviour to check in
   Phase 5): *truck route violation street sidewalk* (+0.02, 1,228 rows),
   *dog waste not cleaned … sidewalk* (+0.12, 271), *banging pounding …*
   (+0.20, 1,519), *trash not cleaned … alley/street* (+0.20/+0.22). These
   margins are from the uncalibrated split-B LinearSVC; the deployed model's
   calibrated confidence for the same texts, and what a held-out margin rule
   would have referred, are measured in §10 (*Margin / threshold analysis*).

### Inference-time sensitivity to `location_type` (2026-09-25)

**This is an inference-time sensitivity analysis, not a model trained
without location features.** `src/location_sensitivity.py` rebuilds every
held-out text from its descriptor fields only — the location field is
dropped by re-deriving the raw fields behind each distinct text, never by
token matching, so "sidewalk" in *Sidewalk Condition* is kept; all 402
split-B and 283 split-A distinct texts were traceable — and applies the
eight saved split pipelines and the deployed pipeline **unchanged**. Metrics
use `evaluate_models.compute_metrics`. Each saved model was first confirmed
to reproduce its recorded held-out predictions on the as-trained text
(100.00%, all eight). Results: `reports/metrics/location_sensitivity.{md,csv,json}`
plus `location_sensitivity__per_class.csv` and `__flows.csv`.

| Split | Model | Accuracy as trained → stripped | Macro-F1 as trained → stripped | Predictions changed | wrong→right / right→wrong / wrong→wrong |
|---|---|---|---|---|---|
| B | Logistic Regression | 0.7261 → 0.6294 | 0.7839 → 0.6942 | 30.6% (95 texts) | 3,075 / 8,781 / 6,205 |
| B | Decision Tree | 0.5002 → 0.2379 | 0.5788 → 0.3233 | 55.2% | 18 / 15,493 / 17,054 |
| B | Random Forest | 0.5653 → 0.1865 | 0.6870 → 0.3383 | 82.4% | 1,343 / 23,701 / 23,562 |
| B | **Linear SVM** | 0.7232 → 0.6140 | 0.8078 → 0.6648 | 38.7% (97 texts) | 3,029 / 9,474 / 10,352 |
| A | Logistic Regression | 0.9156 → 0.8121 | 0.8921 → 0.8101 | 13.6% (16 texts) | 592 / 4,679 / 81 |
| A | Decision Tree | 0.7266 → 0.3705 | 0.7293 → 0.4017 | 59.2% | 574 / 14,633 / 8,180 |
| A | Random Forest | 0.7228 → 0.6780 | 0.7222 → 0.6479 | 40.0% | 6,080 / 7,849 / 1,869 |
| A | **Linear SVM** | 0.9665 → 0.8918 | 0.9642 → 0.8792 | 8.1% (15 texts) | 0 / 2,952 / 227 |

Linear SVM, split B, per class (as trained → stripped):

| Class | Precision | Recall | F1 |
|---|---|---|---|
| Building Maintenance | 0.5692 → 0.8835 | 0.9981 → 0.6963 | 0.7249 → 0.7788 |
| Road Infrastructure | 0.4265 → 0.7002 | 0.8661 → 0.8122 | 0.5715 → 0.7520 |
| Waste & Sanitation | 1.0000 → 0.9973 | 0.2868 → 0.4507 | 0.4457 → 0.6209 |
| Public Health & Pests | 0.9967 → 0.3428 | 0.6552 → 0.5282 | 0.7906 → 0.4158 |
| Parking & Vehicles | 0.9010 → 0.9507 | 0.9997 → 0.5229 | 0.9478 → 0.6747 |
| Street Lighting & Signals | 0.6948 → 0.0641 | 0.9933 → 0.9933 | 0.8177 → 0.1204 |
| Noise & Disturbance | 0.9602 → 0.7594 | 0.7702 → 0.6938 | 0.8548 → 0.7251 |
| Parks & Grounds | 0.9975 → 0.9236 | 0.8831 → 0.7647 | 0.9368 → 0.8366 |
| Graffiti & Vandalism | 1.0000 → 0.6119 | 1.0000 → 1.0000 | 1.0000 → 0.7592 |
| Water & Sewer | 1.0000 → 0.9523 | 0.9769 → 0.9769 | 0.9883 → 0.9644 |

**Confusion changes (split B, Linear SVM).** Waste → Road 10,797 → 2,616;
Public Health → Building Maintenance 1,972 → 256; Noise → Building
Maintenance 1,519 → 0; Road → Parking 1,249 → 37. New confusions: Waste →
Public Health 13 → 5,646 (*removal request* without a location lands in
Public Health & Pests, 5,633 rows); Parking → Street Lighting 0 → 5,016 (*no
access street sidewalk* → *no access*); Public Health → Street Lighting 75 →
2,066; Noise → Street Lighting 0 → 2,020; Road → Noise 0 → 1,253 (*truck
route violation*); Building Maintenance → Street Lighting 9 → 995.

**Why Street Lighting & Signals becomes the sink — measured.** After
stripping, **10,310 of 59,016 split-B rows (17.5%, 26 texts) have no active
feature at all**: every remaining word is either held out by the split or
below min_df (*no access*, *pests mice*, *banging pounding*, *electric gas
range no gas or electricity* all vectorise to nothing in the split-B
vocabulary). A LinearSVC given an all-zero input returns its largest
intercept, which in both saved models is Street Lighting & Signals (−0.642
on split B, −0.628 on split A; `pipeline.predict([""])` returns it). As
trained, only 77 split-B rows had no feature; on split A stripping leaves
599 rows (2 texts) featureless. A large part of the split-B "stripped" score
is therefore not the model choosing badly but the model having nothing to
choose with: for those rows the location field was the only signal that ever
existed.

**Deployed pipeline (in-sample).** Refit on all rows, it has seen every
phrasing: stripping changes 0 of 59,016 split-B and 0 of 39,487 split-A
test-row predictions, and 390 of 203,000 rows overall (0.2%, 7 texts). It
does not need the field for phrasings it has memorised.

**Reading.** All four saved models depend on the field; the trees collapse
without it, the linear models lose 0.10–0.11 accuracy on split B and
0.07–0.10 on split A. For the selected model the field is what causes the
three dominant error patterns (they shrink by 8,181 + 1,716 + 1,519 rows when
it is removed; Waste & Sanitation recall +0.16, Building Maintenance and Road
Infrastructure precision +0.31 / +0.27) and also what holds up Parking &
Vehicles (recall −0.48), Public Health & Pests (precision −0.65) and the 17.5%
of rows with no other feature. Inference-time removal trades one set of
errors for another and cannot say what a model *fitted* without the field
would do: that model would re-weight the descriptor words and re-fit its
intercepts, and rows with no descriptor evidence would then be candidates
for referral rather than a default class. Answering it needs an
evaluation-only retraining (Linear SVM and Logistic Regression on
descriptor-only text, both splits, deployed model untouched), which was not
done in this phase.

### Repeated grouped cross-validation — 5 folds × 5 seeds (2026-09-26)

**Evaluation only.** `src/repeated_cv.py`: 100 fits (25 partitions × 4
models), each made on a fold and discarded; `complaint_pipeline.joblib` is
untouched (hash unchanged). Results: `reports/metrics/repeated_cv.{md,csv,json}`,
`repeated_cv__runs.csv` (one row per run) and `repeated_cv_parts/seed*.csv`.

**Design.** The 203,000 prepared rows are partitioned by `descriptor_group`
(440 groups) into 5 folds of ≈40,000 rows; every descriptor, and therefore
every complaint text, lies wholly in one fold (`train_models.verify_split`
asserted 0 text overlap and 0 descriptor overlap on all 25 folds). Five seeds
(42–46) give five different partitions: the groups are shuffled by the seed,
placed one by one in the fold with the fewest rows, then repaired so that
every category keeps at least one group in every training fold. sklearn's
`StratifiedGroupKFold(shuffle=True)` was measured first and rejected: on this
data its folds are 99.6% identical across seeds (its greedy assignment is
fixed by the group sizes and the seed only breaks ties), which would have
made the repetition meaningless. Partitions from different seeds share
12–23% of row-to-fold assignments, i.e. chance level. Models, hyperparameters,
TF-IDF settings and the model `random_state` (42) are exactly those of
`train_models.py`; metrics come from `evaluate_models.compute_metrics`. Wall
clock 33 min with the five seeds in parallel processes (LinearSVC 317 s per
fit under that contention; per-run fit times in `repeated_cv__runs.csv`).

| Model | Accuracy mean ± sd (min – max) | Macro-F1 mean ± sd (min – max) | First places acc / F1 (of 25) | Mean rank acc / F1 |
|---|---|---|---|---|
| Logistic Regression | 0.7063 ± 0.1218 (0.4206 – 0.8695) | 0.6872 ± 0.0899 (0.4666 – 0.8382) | 14 / 12 | 1.60 / 1.64 |
| Linear SVM | 0.6963 ± 0.1158 (0.4104 – 0.8892) | 0.6768 ± 0.0974 (0.4904 – 0.8266) | 8 / 10 | 1.96 / 1.92 |
| Random Forest | 0.6329 ± 0.0993 (0.4491 – 0.7879) | 0.6046 ± 0.1001 (0.3776 – 0.7724) | 5 / 3 | 2.56 / 2.76 |
| Decision Tree | 0.5404 ± 0.1110 (0.2796 – 0.7217) | 0.5206 ± 0.1105 (0.3290 – 0.7094) | 0 / 0 | 3.80 / 3.68 |

Accuracy first places sum to 27 because two runs were ties at 4 dp (counted
for both models). Per-seed ranking by mean macro-F1: Linear SVM first in
seeds 42 and 45, Logistic Regression first in 43, 44 and 46; Random Forest
third and Decision Tree fourth in every seed.

**Paired on the same fold, Linear SVM minus Logistic Regression.** Accuracy
−0.0100 ± 0.0440 (SVM higher in 8 runs, tied in 2, lower in 15; range −0.1209
to +0.0734). Macro-F1 −0.0104 ± 0.0694 (SVM higher in 11, lower in 14; range
−0.2012 to +0.1008). The 25 differences are five re-partitions of the same
440 groups, so they are not independent and no confidence interval is
claimed for them.

**Comparison with split B and the bootstrap.**

| Model | Split B accuracy | CV accuracy mean ± sd | Split B macro-F1 | Bootstrap 95% CI (split B) | CV macro-F1 mean ± sd |
|---|---|---|---|---|---|
| Logistic Regression | 0.7261 | 0.7063 ± 0.1218 | 0.7839 | [0.5953, 0.8924] | 0.6872 ± 0.0899 |
| Linear SVM | 0.7232 | 0.6963 ± 0.1158 | 0.8078 | [0.6358, 0.8985] | 0.6768 ± 0.0974 |
| Random Forest | 0.5653 | 0.6329 ± 0.0993 | 0.6870 | [0.4936, 0.7710] | 0.6046 ± 0.1001 |
| Decision Tree | 0.5002 | 0.5404 ± 0.1110 | 0.5788 | [0.3616, 0.6723] | 0.5206 ± 0.1105 |

1. **The two linear models are indistinguishable under repetition.** On the
   single split B, Linear SVM led Logistic Regression by +0.0239 macro-F1
   with a bootstrap interval spanning zero. Across 25 partitions the sign
   flips: the mean paired difference is −0.01 on both metrics, and the
   first-place count is 12–14 for Logistic Regression against 8–10 for Linear
   SVM. **The selection of Linear SVM is not confirmed as a superiority
   claim.** The pre-registered rule (split-B macro-F1) was applied to one
   partition and that partition favoured it; neither linear model is shown to
   be better than the other. The tree models are clearly behind in every
   seed.
2. **Split B was a favourable partition.** Its Linear SVM macro-F1 (0.8078)
   sits at the 88th percentile of the 25 CV runs and its Logistic Regression
   value (0.7839) at the 84th; the CV means are 0.10–0.13 lower. The
   bootstrap interval does contain the CV mean, so the two views are
   consistent, but the single-split point estimate is an optimistic draw.
3. **Fold composition dominates the variance.** Accuracy sd is 0.10–0.12 for
   every model; the same Linear SVM scores 0.41 on one fold (seed 42, fold 4,
   66 groups) and 0.89 on another (seed 45, fold 1, 103 groups); the
   within-seed sd reaches 0.16. Which descriptor groups form the test side
   matters more than which linear model is used.
4. **Missing categories.** 13 of the 25 test folds lack at least one category
   (12 lack one, one lacks two), because Graffiti & Vandalism has only 3
   descriptor groups; macro-F1 in those folds averages over 9 or 8 classes.
   Restricting the paired comparison to the 12 folds with all ten categories
   present gives −0.0182 macro-F1 (SVM higher in 4 of 12), the same direction.

**Limitations.** 440 descriptor groups is the effective sample size, and
small categories rest on very few of them (Graffiti 3, Parking 23, Waste 26).
Each fold holds ≈88 groups, the same order as split B, so the per-fold
scores inherit split B's width; repetition averages over partitions but
cannot add groups. The five partitions are not independent draws. The model
`random_state` was held at 42 throughout, so Random Forest's own randomness
is not sampled. No claim of superiority between the two linear models
follows from these results, and none is made.

### Location ablation — descriptor-only training on the Phase-8 partitions (2026-09-26)

**Evaluation only; an ablation finding, not a deployment recommendation.**
`src/location_ablation.py`: 100 fits (25 partitions × 2 models × 2 text
variants), each discarded; `complaint_pipeline.joblib` untouched (hash
unchanged). Results: `reports/metrics/location_ablation.{md,csv,json}`,
`location_ablation__runs.csv`, `__per_class.csv`, `__pairs.csv`.

**Design.** The same 25 partitions as the repeated CV
(`repeated_cv.assign_folds`, seeds 42–46), verified three ways: fold sizes
and group counts asserted against `repeated_cv__runs.csv` on every fold;
per-seed partition fingerprints recorded (e45e2125…, 4b9a1a84…, 19679136…,
dce1f088…, 99f80822…) and re-derived by `test_location_ablation.py`; and the
location-inclusive **baseline refitted here reproduces Phase 8's accuracy
and macro-F1 to 4 dp on all 50 (fold, model) runs**. Variants: *baseline* =
descriptor + descriptor_2 + location_type; *descriptor-only* = the location
field removed before fitting, rebuilt from the raw fields (all 1,412
distinct texts traced; 44,896 rows carry no location field and are
unchanged). The vectorizer is fitted per variant on the fold's training
text; hyperparameters and normalisation are unchanged. Wall clock ≈ 50 min
with the five seeds in parallel processes.

| Model | Variant | Accuracy mean ± sd | Macro-F1 mean ± sd | Vocabulary (mean) | Test rows with no feature |
|---|---|---|---|---|---|
| Logistic Regression | baseline | 0.7063 ± 0.1218 | 0.6872 ± 0.0899 | 2,516 | 1.7% |
| Logistic Regression | descriptor-only | 0.6615 ± 0.1200 | 0.6152 ± 0.0930 | 1,994 | 9.8% |
| Linear SVM | baseline | 0.6963 ± 0.1158 | 0.6768 ± 0.0974 | 2,516 | 1.7% |
| Linear SVM | descriptor-only | 0.6662 ± 0.1230 | 0.6157 ± 0.0975 | 1,994 | 9.8% |

**Paired per fold, descriptor-only minus baseline.**

| Model | Accuracy | Macro-F1 |
|---|---|---|
| Logistic Regression | −0.0447 ± 0.0772 (higher in 5 folds, lower in 19, tied 1) | −0.0720 ± 0.0924 (higher 5, lower 20) |
| Linear SVM | −0.0301 ± 0.0750 (higher 8, lower 17) | −0.0611 ± 0.0764 (higher 5, lower 20) |

Every seed's mean macro-F1 difference is negative for both models
(Logistic Regression −0.049 to −0.086; Linear SVM −0.040 to −0.090).
Per-fold values are in `location_ablation__runs.csv`; the largest single
swing is seed 46 fold 2, Logistic Regression −0.3833 macro-F1.

**Per class (folds where the class has test rows).**

| Model | Waste & Sanitation recall | Building Maintenance precision | Road Infrastructure precision | Parking & Vehicles recall |
|---|---|---|---|---|
| Logistic Regression | 0.4770 → 0.5021 (+0.025 ± 0.197; higher 7 / lower 6 of 24) | 0.7178 → 0.4432 (−0.275 ± 0.209; lower in 25 of 25) | 0.4206 → 0.6163 (+0.196; 18 / 7) | 0.6905 → 0.4659 (−0.225; 1 / 17) |
| Linear SVM | 0.4852 → 0.5562 (+0.071 ± 0.155; 7 / 11 of 24) | 0.7641 → 0.4738 (−0.290 ± 0.242; lower in 24 of 25) | 0.3916 → 0.6003 (+0.209; 20 / 5) | 0.6217 → 0.4665 (−0.155; 4 / 13) |

**Error patterns (rows summed over the 25 folds; share of the actual class,
mean over folds).**

| Pattern | Logistic Regression, baseline → descriptor-only | Linear SVM, baseline → descriptor-only |
|---|---|---|
| Waste & Sanitation → Road Infrastructure | 55,048 → 14,630 (41.2% → 12.8%; fewer in 24 of 25 folds) | 61,179 → 13,788 (44.9% → 15.1%; fewer in 22, more in none) |
| Public Health & Pests → Building Maintenance | 20,967 → 21,662 (17.3% → 19.4%; fewer 11 / more 14) | 20,186 → 19,914 (16.5% → 18.1%; 11 / 14) |
| Noise & Disturbance → Building Maintenance | 8,178 → 10,206 (5.9% → 6.9%; 6 / 10) | 7,807 → 10,178 (5.7% → 6.7%; 6 / 8) |
| Road Infrastructure → Parking & Vehicles | 15,963 → 3,788 (14.9% → 4.3%; 11 / 7) | 10,157 → 3,789 (9.5% → 4.3%; 6 / 7) |

New sinks: Road → Building Maintenance grows 7,532 → 43,407 (LR) and 6,001 →
38,811 (SVM); Parking → Building Maintenance 171 → 35,996 and 59 → 35,328;
Waste → Public Health 10,461 → 24,805 and 6,845 → 27,969; Parks → Building
Maintenance 6,498 → 17,265 and 4,332 → 16,176.

**Rows with no active TF-IDF feature.** Baseline: 17,326 of 1,015,000 test
rows (1.71%; 0–2,815 per fold). Descriptor-only: **99,799 (9.83%; 48–11,643
per fold)**, of which 1,657 (1.7%) are predicted correctly. All of them
receive the descriptor-only model's intercept class, Building Maintenance
for both models, which is what turns Building Maintenance into the new sink
and collapses its precision.

**Derived from the persisted runs (no new fits): accuracy on rows that still
have a feature.** Descriptor-only 0.7373 (SVM) and 0.7322 (LR) on 90.2% of
test rows, against baseline 0.7082 and 0.7183 on 98.3%; paired per fold
+0.026 ± 0.107 (SVM, higher in 14 of 25) and +0.012 ± 0.115 (LR, 14 of 25).
The denominators differ, so this is not a like-for-like score, and the
differences are inside fold noise; it says only that the ablation's net
loss is concentrated in the featureless 9.8%.

**Reading.**

1. Fitted without the location field, both linear models score lower on
   descriptor-disjoint folds: −0.03 to −0.04 accuracy and −0.06 to −0.07
   macro-F1, lower in 17–20 of 25 folds and in every seed. On these
   partitions the field carries signal a descriptor-only model cannot
   replace, because for one row in ten nothing else is left.
2. The largest location-driven pattern is largely removed: Waste → Road
   falls to about a quarter and Road Infrastructure precision rises by
   ≈0.20 for both models. Waste & Sanitation recall rises only slightly and
   inconsistently (+0.03 / +0.07, higher in 7 folds of 24). The other two
   location-driven patterns (Public Health → Building Maintenance, Noise →
   Building Maintenance) do not improve; they grow slightly.
3. The featureless rows create a new sink: every row with no descriptor
   evidence is assigned the intercept class, Building Maintenance, whose
   precision falls by 0.27–0.29 in 24–25 of 25 folds; Parking & Vehicles
   recall falls by 0.16–0.22.
4. The hypothesis stated after the inference-time analysis is therefore
   **partly contradicted**: on descriptor-disjoint partitions a
   descriptor-only model does not generalise at least as well; it trades the
   Waste → Road error for a Building Maintenance sink and loses overall.
   What survives is the mechanism — the loss sits in the 9.8% of rows that
   have no feature — which is what a "no active feature → refer" rule would
   turn into referrals. That rule has **not** been implemented or evaluated.
5. Not measured here: the operational (seen-descriptor) setting and typed
   free text, which carries no location field at all. The partitions were
   fixed to Phase 8's by design.

**Does the evidence support further evaluation of descriptor-only
training?** Not as a drop-in replacement: on this evidence it lowers
held-out accuracy and macro-F1. It supports one narrower, still untested
evaluation — descriptor-only training combined with referral of featureless
inputs, scored at matched coverage against the deployed calibrated model's
threshold curve, on the operational split as well as the grouped
partitions. **The deployed model remains unchanged.**

---

## 10. Confidence and abstention

| Model | Confidence source |
|---|---|
| Logistic Regression | native `predict_proba` |
| Random Forest | native `predict_proba` |
| Decision Tree | `predict_proba` — leaf purity, poorly calibrated |
| Linear SVM | **no native probabilities**; wrapped in `CalibratedClassifierCV` (Platt scaling) if selected |

No confidence value is ever fabricated. The type of score is reported alongside
it on every prediction. An uncalibrated decision margin is labelled
`decision_margin` and is explicitly **not** a probability.

### Abstention threshold — selected empirically

`src/finalize_model.py` sweeps the threshold on a held-out validation slice and
writes the full curve to `reports/metrics/confidence_threshold_curve.csv`.
Below the threshold a complaint is routed to `Needs Manual Review` rather than
forced into a category.

**Tuned on the descriptor-disjoint split**, for the same reason the model is
selected there: a deployed system receives phrasings it has never seen, and
that is exactly when abstention has to work. Tuning on the standard split was
tried first and produced a degenerate result — accuracy ≈0.966 at 100%
coverage (console output of the superseded first tuning run; that curve was
overwritten and is not a persisted artifact — the persisted curve is the
descriptor-disjoint one), so any target at or below that is met with zero
abstention and the safety mechanism never engages.

Measured curve (calibrated Linear SVM, descriptor-disjoint validation):

Full curve, verbatim from `reports/metrics/confidence_threshold_curve.csv`
(59,016 validation rows):

| Threshold | Coverage | Referred | Accuracy on answered |
|---|---|---|---|
| 0.00–0.35 | 100.0% | 0 | 0.7310 |
| 0.40 | 99.4% | 349 | 0.7353 |
| 0.45 | 97.3% | 1,579 | 0.7297 |
| 0.50 | 95.9% | 2,411 | 0.7404 |
| 0.55 | 95.7% | 2,522 | 0.7404 |
| 0.60 | 93.0% | 4,110 | 0.7603 |
| **0.65** | **87.1%** | **7,632** | **0.8072** |
| 0.70 | 86.0% | 8,292 | 0.8047 |
| 0.75 | 77.3% | 13,418 | 0.7830 |
| 0.80 | 72.8% | 16,034 | 0.8099 |
| 0.85 | 72.6% | 16,159 | 0.8118 |
| 0.90 | 72.3% | 16,352 | 0.8110 |
| 0.95 | 64.5% | 20,982 | 0.7920 |

**The 0.95 accuracy target is unreachable on this split** — the best available
is 0.8118 (at 0.85). Rather than take that most-accurate point, the selection
rule takes the **knee**: among thresholds within 1 percentage point of the best
accuracy, the one with the highest coverage. That is **0.65**, which gives
0.8072 accuracy at 87.1% coverage.

The reasoning: 0.85 buys 0.46 percentage points of accuracy (0.8118 − 0.8072)
by referring an
extra 8,527 complaints to a human. Accuracy is nearly flat above the knee while
coverage falls away sharply, so the extra referrals are not worth it. Note the
curve is not monotonic — accuracy dips from 0.7353 (0.40) to 0.7297 (0.45),
and *falls* again from 0.85 to 0.95 (0.80, at 0.8099 / 72.8%, is nearly tied
with 0.85) — because
the highest-confidence subset is not strictly the most-correct subset.

---

### Margin / threshold analysis of the split-B error texts (2026-09-25)

`src/margin_analysis.py`, read-only; the threshold stays 0.65. Results:
`reports/metrics/margin_analysis.{md,json}`, `margin_analysis__error_texts.csv`
(one row per error text) and `margin_analysis__referral_curve.csv`.

**The deployed pipeline on the 48 error texts — in-sample.** The deployed
model was refit on all 203,000 rows and has seen every one of these
phrasings. It is correct on **47 of 48 texts (16,335 of 16,336 rows)** with
confidence 0.9985–0.9999 and refers **none** (0 below 0.65). The one
exception, *bike lane street* (1 row, labelled Road Infrastructure through
the Snow or Ice mapping), goes to Parking & Vehicles at 0.975. With the
location field removed it is still correct on the same 47 texts (confidence
≥ 0.995) and still refers none. Across all 59,016 split-B rows the deployed
model is 100.00% accurate in-sample and exactly 1 row falls below the
threshold. So the deployed threshold cannot refer any of these phrasings —
the model is no longer uncertain about them — and it bites only on phrasings
it has never seen (the demo's 2 of 10).

**Held-out: what a confidence rule could have caught.** The saved split-B
Linear SVM has no calibrated probabilities (the calibrator fitted in
`finalize_model.py` was not persisted), so its rows are ranked by decision
margin (top score − second score) and the least-sure share is referred:

| Coverage | Referred | Margin cutoff | Accuracy on answered | Error rows referred (of 16,336) | Correct rows referred |
|---|---|---|---|---|---|
| 95.0% | 2,951 | 0.137 | 0.7437 | 1,966 (12.0%) | 985 |
| 90.0% | 5,902 | 0.200 | 0.7731 | 4,287 (26.2%) | 1,615 |
| **87.1%** (the coverage 0.65 achieved when tuned) | 7,613 | 0.223 | 0.7805 | **5,052 (30.9%)** | 2,561 |
| 80.0% | 11,803 | 0.234 | 0.7611 | 5,059 (31.0%) | 6,744 |
| 70.0% | 17,705 | 0.435 | 0.8054 | 8,298 (50.8%) | 9,407 |

By pattern at 87.1% coverage: Noise → Building Maintenance **1,519 of 1,519**
referred (margin 0.20); Road → Parking **1,248 of 1,249** (0.02); Parks →
Street Lighting 204 of 204 (0.10); Public Health → Street Lighting 75 of 75;
Waste → Road **1,907 of 10,797 (17.7%)** — *removal request street* (1,480,
margin 0.14), *dog waste … sidewalk* (271, 0.01) and *trash … street / alley*
(156) are caught, while *removal request sidewalk* (3,882, margin 0.87, 47th
percentile), *trash littering sidewalk* (3,012, 0.41) and *chronic dumping*
(638, 0.94–1.44) are not; Public Health → Building Maintenance **2 of 1,972
(0.1%)** — the *pests … residential building* texts sit at margin 3.41, the
98th percentile, confidently wrong at every coverage in the sweep. The
Phase-4 near-misses (+0.02, +0.12, +0.20) are exactly what a margin rule
catches: 3,038 rows.

**Comparison with the persisted calibrated curve.** At threshold 0.65 the
calibrated model tuned in `finalize_model.py` answered 51,384 rows (87.1%) at
0.8072 accuracy. With its own full-coverage accuracy of 0.731 (15,875 wrong
rows) that implies ≈5,970 wrong rows among its 7,632 referrals (≈38% of its
errors), against 5,052 (30.9%) for the raw margin at the same coverage.
Calibrated probability is the better referral criterion (the two fits differ
slightly — 0.731 vs 0.7232 at full coverage — because the calibrator's inner
folds refit the SVM). Even so, the two largest patterns stay mostly routed:
no confidence rule at a usable coverage refers *removal request sidewalk* or
*pests mice residential building*, because the model is sure of them. That
is a location / category-design problem (§9), not a threshold problem, and
the threshold is left at 0.65.

### "No active feature → refer" rule — evaluation only (2026-09-26)

**The rule is not implemented.** `predict.py` is unchanged; the deployed
pipeline, its threshold (0.65), preprocessing, categories, routing and
dataset are unchanged. `src/referral_evaluation.py` only measures what the
rule — *refer any request whose TF-IDF vector has no active learned feature,
instead of routing it to the intercept class* — would have done. Results:
`reports/metrics/referral_evaluation.{md,csv,json}`,
`referral_evaluation__splits.csv`, `__splits_classes.csv`, `__runs.csv`,
`__classes.csv`.

**Vocabulary.** *Coverage* = share of requests routed automatically.
*Routing accuracy* = accuracy on the routed requests only; it rises whenever
hard rows are referred, which is not a model improvement, so it is never
quoted without its coverage. *Accuracy (all rows)* = the ordinary score.
*Auto-accuracy (all rows)* credits the auto-router only for rows it routed
correctly.

**Deployed pipeline.** An input with no known token is an all-zero vector;
the deployed calibrated pipeline predicts Street Lighting & Signals for it
with confidence **0.4187**, below the 0.65 threshold by 0.2313. The existing
threshold therefore already refers every featureless input (the demo's junk
string is that case); the rule would make the referral explicit instead of
dependent on the calibrators' values. In-sample, 1 of the 203,000 prepared
rows has no feature under the deployed vocabulary (2 if the location field
were removed at inference).

**A. Existing splits, saved split models, inference only.**

| Split | Model | Text | No-feature rows | Coverage | Accuracy all rows → routing accuracy | Macro-F1 all → routed | Wrong avoided / right referred | Intercept class |
|---|---|---|---|---|---|---|---|---|
| B | Logistic Regression | as trained | 77 (0.13%) | 99.87% | 0.7261 → 0.7270 | 0.7839 → 0.7850 | 77 / 0 | Building Maintenance |
| B | Linear SVM | as trained | 77 (0.13%) | 99.87% | 0.7232 → 0.7241 | 0.8078 → 0.8119 | 75 / 2 | Street Lighting & Signals |
| B | Logistic Regression | location removed at inference | 10,310 (17.47%) | 82.53% | 0.6294 → 0.7473 | 0.6942 → 0.7777 | 9,563 / 747 | Building Maintenance |
| B | Linear SVM | location removed at inference | 10,310 (17.47%) | 82.53% | 0.6140 → 0.7439 | 0.6648 → 0.7836 | 10,308 / 2 | Street Lighting & Signals |
| A | both | as trained | 0 | 100% | unchanged | unchanged | 0 / 0 | — |
| A | Linear SVM | location removed at inference | 599 (1.52%) | 98.48% | 0.8918 → 0.9055 | 0.8792 → 0.9001 | 599 / 0 | Street Lighting & Signals |

As trained, the rule touches 0.13% of split-B rows and nothing on split A.
Under inference-time stripping (§9) it refers the 17.5% of rows that had no
feature; for Logistic Regression, whose intercept class is Building
Maintenance, that removes 9,563 of 11,383 Building Maintenance false
positives (→ 1,820); for the Linear SVM the intercept class is Street
Lighting & Signals, so its Building Maintenance false positives (431) are
unaffected.

**B. Grouped partitions (5 folds × 5 seeds), refitted models.** Same
partitions and fits as the ablation (every run's all-rows accuracy and
macro-F1 reproduce Phase 9 on 100 of 100 runs). Totals are over the
1,015,000 test rows of the 25 folds.

| Model | Variant | No-feature rows | Coverage (mean) | Accuracy all rows | Routing accuracy after rule | Auto-accuracy all rows | Macro-F1 all rows → routed | Wrong avoided / right referred |
|---|---|---|---|---|---|---|---|---|
| Logistic Regression | baseline | 17,326 (1.71%) | 98.3% | 0.7063 ± 0.1218 | 0.7189 ± 0.1239 | 0.7062 | 0.6872 → 0.6963 | 17,222 / 104 |
| Logistic Regression | descriptor-only | 99,799 (9.83%) | 90.2% (min 70.9%) | 0.6615 ± 0.1200 | 0.7306 ± 0.1109 | 0.6599 | 0.6152 → 0.6612 | 98,142 / 1,657 |
| Linear SVM | baseline | 17,326 (1.71%) | 98.3% | 0.6963 ± 0.1158 | 0.7087 ± 0.1184 | 0.6960 | 0.6768 → 0.6935 | 17,041 / 285 |
| Linear SVM | descriptor-only | 99,799 (9.83%) | 90.2% (min 70.9%) | 0.6662 ± 0.1230 | 0.7350 ± 0.1111 | 0.6646 | 0.6157 → 0.6644 | 98,142 / 1,657 |

The rule refers rows that are almost always wrong: 98.3% of the
descriptor-only model's featureless rows (98,142 of 99,799) were incorrect
automatic assignments, and 1,657 correct ones become referrals. The
auto-accuracy over all rows (0.6599 / 0.6646) stays below the baseline
model's accuracy with no referral at all (0.7063 / 0.6963): the
descriptor-only model with the rule still routes fewer rows correctly than
the location-inclusive model routes without any referral.

**Matched coverage.** For every fold the baseline (location-inclusive) model
and the descriptor-only model each refer their least-sure rows by margin
(top-2 decision margin for LinearSVC, top probability for Logistic
Regression) down to the coverage the rule gives the descriptor-only model
on that fold (mean 90.2%).

| Comparison at equal coverage | Logistic Regression | Linear SVM |
|---|---|---|
| Descriptor-only + rule: routing accuracy | 0.7306 | 0.7350 |
| Baseline + margin referral: routing accuracy | 0.7459 | 0.7409 |
| Paired per fold, descriptor-only+rule − baseline+margin | −0.0153 ± 0.1045 (higher in 9 folds, lower in 16) | −0.0060 ± 0.0867 (10 / 15) |
| Same, macro-F1 on routed rows | −0.0583 ± 0.1084 (higher in 6) | −0.0511 ± 0.0979 (higher in 7) |
| Descriptor-only model: rule − margin referral at the same coverage | +0.0044 ± 0.0114 (rule higher in 11 folds, lower in 3) | +0.0038 ± 0.0058 (17 / 1) |

**The Building Maintenance sink (false positives over the 25 folds).**
Baseline 54,550 (LR) / 45,427 (SVM); descriptor-only 157,106 / 140,851;
descriptor-only with the rule **58,964 / 42,709**; baseline with margin
referral at the same coverage 40,866 / 35,091. Building Maintenance
precision of the descriptor-only model: 0.4432 → 0.6622 (LR) and 0.4738 →
0.7238 (SVM) with the rule, against 0.7178 / 0.7641 for the baseline without
any referral (§9 ablation table). The sink is largely removed, not fully:
the descriptor-only model still has more Building Maintenance false
positives than the baseline model.

**Per category (descriptor-only variant, rows referred by the rule over the
25 folds).** Parking & Vehicles 34,948 (28.0% of its rows), Road
Infrastructure 29,909 (23.9%), Public Health & Pests 15,155 (12.1%), Noise &
Disturbance 10,178 (8.1%), Graffiti & Vandalism 5,620 (18.7%), Waste &
Sanitation 1,929 (1.6%), Building Maintenance 1,657 (1.3%), Street Lighting
& Signals 285, Parks & Grounds 118, Water & Sewer 0. Recall on routed rows
rises for those classes (Linear SVM: Parking 0.4665 → 0.6005, Road 0.4154 →
0.5271, Public Health 0.7302 → 0.8287, Noise 0.8846 → 0.9473) but recall
credited against all rows is unchanged — the referred rows were wrong
anyway — and precision changes only for Building Maintenance, the class
that received them.

**Comparison with the existing 0.65 threshold.** The persisted calibrated
curve (a different, location-inclusive fit on the single split B; shown for
scale, not paired) reaches 0.7603 routing accuracy at 93.0% coverage
(t = 0.60) and 0.8072 at 87.1% (t = 0.65). The descriptor-only model with
the rule reaches 0.7350 at 90.2%. The threshold values other than 0.65 quoted
here are grid points of the persisted curve read at the nearest coverage;
they are exploratory reference points, nothing was re-tuned and nothing is
deployed.

**Reading.**

1. The rule does what it is meant to do: the rows it refers are wrong 98–99%
   of the time, and it removes the Building Maintenance sink that
   descriptor-only training creates.
2. It does not turn descriptor-only training into an improvement. At equal
   coverage the location-inclusive model with a plain margin referral routes
   at least as accurately (−0.006 to −0.015 per fold for the descriptor-only
   combination, lower in 15–16 of 25 folds, with macro-F1 0.05 lower), and
   the descriptor-only combination still routes fewer rows correctly overall
   than the baseline routes with no referral.
3. As a referral criterion on the descriptor-only model, the rule is
   slightly better than a raw margin at the same coverage (+0.004, higher in
   11 and 17 of 25 folds) — a small, consistent effect.
4. For the deployed model the rule is redundant with the threshold as long
   as the calibrators keep the all-zero-vector confidence (0.4187) below
   0.65. Its value there is robustness, not accuracy.

**Limitations.** Evaluation B refits the same 25 partitions and inherits
their spread (±0.11 per fold) and non-independence; the rule's coverage
varies from 70.9% to 99.9% across folds, so the matched-coverage comparison
is a per-fold pairing, not one operating point. Margin referral is
uncalibrated and not the deployed mechanism. The threshold-curve comparison
is on a different fit and partition. No operating point was chosen after
seeing the results.

### Demonstration error attribution (2026-09-25) — demonstration analysis, not evaluation

`src/demo_attribution.py`, read-only, on the deployed pipeline exactly as
`predict.py` uses it. The ten `DEMO_COMPLAINTS` are hand-written and
unlabelled; the *expected* category is the author's reading, recorded per
sentence in the script as an assumption. Nothing below is a measure of
accuracy. Results: `reports/metrics/demo_attribution.{md,json}` and
`demo_attribution__features.csv`.

**Method.** The deployed classifier is `CalibratedClassifierCV(LinearSVC,
sigmoid, cv=3)`. Reconstructing `predict_proba` from the three folds'
decision values and per-class sigmoids matches to 1e-9, so each fold's
LinearSVC is decomposed exactly (feature contributions to score(predicted) −
score(reference), asserted against `decision_function`) and the
contributions are averaged over the folds. The reference is the expected
class when it was missed, otherwise the runner-up. Training evidence is
counted in the full 203,000-row dataset the deployed model was fitted on.

**Outcome of the ten sentences.** 7 routed to the expected category
(0.962–1.000); 2 routed elsewhere (*garbage …* → Public Health & Pests 0.936;
*spray painted …* → Building Maintenance 0.908); 1 referred with the expected
category leading (*rats …*, 0.571); the junk string referred (0.419). The
sentences have 0–7 active features (median 3.5), and eight of the ten contain
words the model has no feature for, including everyday ones such as *road*,
*near*, *large*, *days*, *night*.

| Sentence | Shipped | Margin (mean of folds) | Decisive features (mean contribution) | Out of vocabulary |
|---|---|---|---|---|
| garbage has not been collected from our building for three days | Public Health & Pests 0.936, routed | +1.71 vs Waste | garbage +1.11 (1,887 PH&P rows, **0** Waste rows); building +0.48 (84% location; 9,479 PH&P vs 305 Waste) | collected, days |
| someone spray painted the wall of the store on our street | Building Maintenance 0.908, routed | +0.64 vs Graffiti | wall +0.37 (3,033 BM rows, 0 Graffiti); painted +0.22 (3 rows, SAFETY / HPD); intercept +0.29; store −0.07, street −0.13 toward Graffiti | none |
| rats were seen near the trash bins behind the restaurant | Public Health & Pests 0.571, **referred** | +0.03 vs Waste | restaurant +1.315 (93% location; Food Establishment / DOHMH 3,098); trash −1.402 (10,668 Waste rows) | rats, bins, near, seen |
| asdfgh qwerty zxcvb | Street Lighting & Signals 0.419, **referred** | intercept only | no active feature → largest intercept (SL&S in all three folds) | all |

**Why each miss happened.**

*garbage … collected … building.* The Waste & Sanitation category never
uses the word "garbage": its 26 descriptor groups say *Trash*, *Waste*,
*Bulky*, *Recycling*, *Removal Request*. "garbage" occurs in 2,684 training
rows, all Public Health & Pests (1,887: *rodents insects garbage … restaurant*
from Food Establishment / DOHMH; *garbage recycling storage … residential
building* from UNSANITARY CONDITION / HPD) or Parks & Grounds (797: *garbage
or litter … park*). "collected" is out of vocabulary although "collection"
is in it (*Missed Collection*): there is no stemming. "building" is a
location token. Causes: **vocabulary mismatch** (an everyday word absent
from the class's controlled vocabulary; a verb form never seen), **category
design** (the garbage rows that exist sit in Public Health & Pests through
UNSANITARY CONDITION / HPD, the type flagged in §9) and a **location
feature** (+0.48). Confidently wrong (0.936): the threshold cannot catch it.

*spray painted the wall of the store on our street.* Every word is in
vocabulary, but none of them is "graffiti". The Graffiti & Vandalism class
has 6,000 rows and **10 distinct texts** from 3 descriptor groups —
*graffiti* (+ location) and *police report (not) requested* (+ location) —
so its usable vocabulary is essentially one word. "wall" occurs in 3,036
rows, 3,033 of them Building Maintenance (*heavy flow at wall or ceiling*,
*wall chipped peeling flaking*: HPD WATER LEAK and PAINT/PLASTER
descriptors); "painted" in 3 rows (SAFETY / HPD); "spray" only in Parks
(*sprinkler spray shower*, 404 rows). The location words "store" and
"street" are the only features pulling toward Graffiti (−0.07, −0.13),
because Graffiti's rows carry *Store/Commercial* and *Street/Sidewalk*
locations, and they are outweighed by "wall" and the intercept (+0.29).
Causes: **unseen wording** (the concept without its keyword) on top of a
**vocabulary limitation** (a one-word class) and **category/dataset design**
("wall", "painted" are HPD building-repair words). Confidently wrong (0.908).

*rats … trash bins … restaurant.* "rats" and "bins" are out of vocabulary
while "rat" and "bin" are in it (*Rat Sighting*, *Bin Not Used*): no
stemming. What remains is a two-feature contest — "restaurant", a location
token (93% of its occurrences are the *Restaurant/Bar/Deli/Bakery* location
of Food Establishment rows), +1.315 toward Public Health & Pests against
"trash", −1.402 toward Waste & Sanitation. Net margin +0.03, calibrated
0.571 / 0.429, referred. The right class leads for the wrong reason (a
location token rather than the pest word), and referral is the right outcome
for a near tie. Causes: **vocabulary/feature limitation** (morphology) with a
**location feature** deciding; the threshold — **other model behaviour** —
handled it.

*asdfgh qwerty zxcvb.* No active feature; each fold returns its largest
intercept, Street Lighting & Signals, the same default measured for the
split models in §9. Calibrated 0.419, referred. Correct outcome, but it
rests on the intercept class's calibrated probability staying below 0.65; an
explicit "no active feature → refer" rule would not depend on that (Phase 14
item).

**The correct answers show the same mechanisms.** *water is leaking from a
burst pipe … apartment building* is Building Maintenance largely through
"building" (+0.54, 84% location) and "pipe" (+0.34) while "water" pulls
toward Water & Sewer (−0.39); *the street light …* wins on "light" / "street
light" while the location token "street" pulls toward Parks & Grounds
(−0.52); *a car … parked … driveway* wins on "parked" (+0.78) while "car"
pulls toward Noise (−0.26, *Noise - Vehicle*).

**Agreement with §9 (Phases 4 and 5).** The demo misses are driven by the
same three things the held-out analysis measured: location tokens carrying
the decision ("building", "restaurant"); category design placing everyday
words in an unexpected class (UNSANITARY CONDITION / HPD "garbage" in Public
Health & Pests; HPD "wall" / "painted" in Building Maintenance); and a
controlled vocabulary that lacks the words people type (no "garbage" in
Waste, a one-word Graffiti class, no *road*, no stemming). The two confident
misses (0.936, 0.908) are the demonstration counterpart of the
confidently-wrong split-B patterns the threshold cannot reach; the referred
near tie (0.571) is the counterpart of the near-margin rows it does catch;
the junk default to Street Lighting & Signals is the intercept behaviour
measured in §9. The design note in `preprocessing.py` says stemming should
be revisited "only if the error analysis shows morphological variants are
actually hurting": three of the four demonstration cases now show exactly
that (rats/rat, bins/bin, collected/collection). Preprocessing is unchanged
in this phase.

---

## 11. Routing

`src/routing.py` maps category → department with an ordinary configurable
dict, consulted only **after** the model has predicted. No text is inspected
there and no keyword influences a classification.

**The department names are project-defined** routing destinations illustrating
a general public-service department structure. They are **not** the
organisational structure of the City of New York. The NYC `agency` field is
used only offline as a sanity check that the groupings are coherent.

Two names follow the responding agency that the dataset records for most of
the category's requests (measured on the prepared data): Parks & Grounds →
*Parks & Recreation Department* (100% NYC Parks and Recreation) and Noise &
Disturbance → *Police Department (Non-Emergency)* (71% NYPD; 14% Environmental
Protection, 14% Economic Development Corporation). That is evidence for the
name only, not for NYC's operational process.

---

## 12. Secondary dataset — CFPB

| Item | Value |
|---|---|
| Name | Consumer Complaint Database — **archived snapshot** |
| Original source | Consumer Financial Protection Bureau |
| Snapshot host | HuggingFace `liri-uzh/cfpb-complaints-mini` |
| Role | **Secondary check only** |
| Text field | `text` — consumer-written narrative |
| Label | `product_raw` → 8 short categories |
| Rows | 8,104 raw → **7,976** after dedup |
| Narrative length | mean **225** words, median **160** |

**Purpose.** To verify the same pipeline works on genuine consumer-written
prose, which NYC 311 cannot supply.

**Strict separation.** The two corpora are never merged, never share a
vectorizer or a model, and are reported separately. NYC 311 remains the primary
research dataset. Different domain, different labels, different routing table.

### Why an archived snapshot — the live database no longer has narratives

**The CFPB ceased publishing consumer complaint narratives on 14 August 2026**,
about five weeks before this experiment was run. Previously published
narratives were moved to the agency's FOIA Reading Room.
([CFPB announcement](https://www.consumerfinance.gov/about-us/newsroom/the-cfpb-to-cease-discretionary-publication-of-complaint-narratives-and-visualizations/))

This was verified directly, not assumed. No live route returns a narrative
field:

| Route | Result |
|---|---|
| Search API, six parameter combinations (JSON) | five × HTTP 200 with the same 15 fields and no narrative; one × HTTP 400 — the `field=complaint_what_happened` attempt, "not a valid choice" |
| Search API, `format=csv` export | 15 columns, no narrative |
| Bulk export `complaints.csv.zip` (345 MB) | 15 columns, no narrative — checked by the earlier downloader's gate on 2026-09-20 (console output not persisted); the same 15-column list the probe records for the CSV export |
| `has_narrative=true` filter | no effect |

Per-route evidence — the HTTP status and field list of each of the six JSON
attempts (five × 200 with 15 fields, one × 400), plus the CSV export's 15
column names — is recorded in `reports/metrics/cfpb_access_probe.json`; the
bulk-export check is noted there as performed separately. The downloader's gate
refuses to fall back to the `Issue`/`Sub-issue` picklists, which would
reproduce exactly the problem this corpus exists to avoid.

**The snapshot does not represent the current contents of the live CFPB
database.** The underlying data is a US federal government work in the public
domain.

### Category mapping

Official `Product` values are shortened for readable tables and axes; near-
duplicate official variants collapse together (e.g. *Credit reporting or other
personal consumer reports* and *Credit reporting, credit repair services, or
other personal consumer reports* → **Credit Reporting**). No distinct products
are merged, so the task is unchanged.

Final: Bank Account 1,200 · Mortgage 1,200 · Student Loan 1,200 ·
Money Transfer 1,199 · Debt Collection 1,160 · Credit Reporting 953 ·
Credit Card 820 · Prepaid Card 244.

### Method

Identical to the primary track — same `preprocessing.py`, same TF-IDF
settings, same four classifiers, same metrics, same seed. One stratified 80/20
split (train 6,380 / test 1,596); train/test text overlap verified **0**. The
descriptor-disjoint split has no analogue here because narratives are unique
free text.

128 duplicate narratives were removed. Deduplication keys on the **text alone**
rather than on (text, category): a few narratives are filed under more than one
product, and keying on the pair would keep both copies and allow the same text
to span the split.

### Results — measured

| Model | Accuracy | Precision (macro) | Recall (macro) | F1 (macro) |
|---|---|---|---|---|
| Logistic Regression | 0.8327 | 0.8266 | 0.8209 | 0.8232 |
| Decision Tree | 0.6454 | 0.6236 | 0.6357 | 0.6287 |
| Random Forest | 0.8039 | 0.8094 | 0.7771 | 0.7880 |
| **Linear SVM** | **0.8415** | **0.8370** | **0.8227** | **0.8285** |

Full figures in `reports/metrics/cfpb_comparison.csv`.

**The model ranking is identical to the primary track's split-B (selection)
ranking** — Linear SVM > Logistic Regression > Random Forest > Decision Tree
(on split A, Decision Tree edges Random Forest: 0.7293 vs 0.7222). The approach
transfers
from controlled-vocabulary picklists to 225-word consumer prose, which is the
claim this secondary check exists to support.

### Per-class behaviour — the decisive comparison

Linear SVM on CFPB prose:

| Category | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| Student Loan | 0.9627 | 0.9667 | 0.9647 | 240 |
| Mortgage | 0.9127 | 0.9583 | 0.9350 | 240 |
| Debt Collection | 0.8935 | 0.8319 | 0.8616 | 232 |
| Credit Reporting | 0.8308 | 0.8743 | 0.8520 | 191 |
| Money Transfer | 0.8000 | 0.7667 | 0.7830 | 240 |
| Credit Card | 0.7590 | 0.7683 | 0.7636 | 164 |
| Prepaid Card | 0.8250 | 0.6735 | 0.7416 | 49 |
| Bank Account | 0.7120 | 0.7417 | 0.7265 | 240 |

**Every class lands between 0.73 and 0.96, and none collapses.** Compare the
primary corpus under split B, where the same model produces F1 scores ranging
from 1.00 (Graffiti) down to 0.45 (Waste & Sanitation) — a category with
perfect precision and 0.29 recall.

That difference is the clearest statement of the project's central finding:

> Given **real language**, the classifier degrades *gracefully and evenly* —
> its errors fall between genuinely adjacent products (Money Transfer ↔ Bank
> Account, Debt Collection ↔ Credit Reporting).
>
> Given a **controlled vocabulary** with memorisable strings removed, it
> degrades *catastrophically and unevenly* — narrow categories survive intact
> while broad ones collapse into whichever category owns the most generic
> words.

The method is sound. The primary corpus's ceiling is a property of its data,
not of the approach — which is precisely what the secondary check was
introduced to establish.

### Vocabulary contrast

| Corpus | Rows | Mean words/doc | TF-IDF terms |
|---|---|---|---|
| NYC 311 (picklist) | 203,000 | 5.3 | **2,641** |
| CFPB (prose) | 7,976 | 225 | **74,270** |

Twenty-five times fewer documents yield twenty-eight times more vocabulary.

*Mean words/doc is measured over the joined `complaint_text` of the prepared
dataset (5.2878 words over 203,000 documents); the per-field means are
2.6 / 2.4 / 1.4. The NYC term count is read from the saved split-A pipeline
`models/primary/standard__linear_svm.joblib` (`len(tfidf.vocabulary_)` =
2,641); the split-B pipeline holds 2,408 terms and the deployed all-data
pipeline 2,985. The CFPB figure is the `vocabulary` column of
`reports/metrics/cfpb_comparison.csv`.*

---

## 13. Reproduction

```powershell
$PY = "$env:USERPROFILE\.venvs\ml-complaint\Scripts\python.exe"

# --- primary track (NYC 311) ---
& $PY src/download_nyc311.py      # -> data/raw/nyc311_raw.csv (resumable)
& $PY src/inspect_nyc311.py       # -> reports/metrics/nyc311_inspection.md
& $PY src/data_preparation.py     # -> data/processed/nyc311_clean.csv
& $PY src/train_models.py         # -> models/primary/  (4 models x 2 splits)
& $PY src/evaluate_models.py      # -> reports/metrics/, reports/figures/
& $PY src/bootstrap_ci.py         # -> reports/metrics/bootstrap_ci.{csv,json,md}
& $PY src/error_analysis.py       # -> reports/metrics/error_analysis.{md,json} + 3 CSVs
& $PY src/location_sensitivity.py # -> reports/metrics/location_sensitivity.{md,csv,json} + 2 CSVs
& $PY src/margin_analysis.py      # -> reports/metrics/margin_analysis.{md,json} + 2 CSVs
& $PY src/demo_attribution.py     # -> reports/metrics/demo_attribution.{md,json} + 1 CSV
& $PY src/repeated_cv.py          # -> reports/metrics/repeated_cv.{md,csv,json}, repeated_cv__runs.csv (evaluation only)
& $PY src/location_ablation.py    # -> reports/metrics/location_ablation.{md,csv,json} + 3 CSVs (evaluation only)
& $PY src/referral_evaluation.py  # -> reports/metrics/referral_evaluation.{md,csv,json} + 4 CSVs (evaluation only)
& $PY src/finalize_model.py       # -> models/primary/complaint_pipeline.joblib
& $PY src/predict.py --demo

# --- secondary check (CFPB) -- fully isolated ---
& $PY src/cfpb/probe_cfpb.py      # exits 2 by design: live API has no narratives
& $PY src/cfpb/download_cfpb.py   # archived snapshot + verification gate
& $PY src/cfpb/run_cfpb_check.py  # -> reports/metrics/cfpb_comparison.md

& $PY -m pytest tests/ -v
```

### Approximate runtimes (16 GB RAM, 8 cores)

| Step | Time |
|---|---|
| `download_nyc311.py` | ~2.5 min (360,000 rows) |
| `data_preparation.py` | ~15 s |
| `train_models.py` | ~6 min (LinearSVC dominates: 169 s + 123 s) |
| `evaluate_models.py` | ~1 min |
| `bootstrap_ci.py` | ~5 min (2,000 replicates × 2 splits × 4 models; measured 2026-09-25: 133 s split A + 160 s split B) |
| `error_analysis.py` | ~15 s (12 s measured 2026-09-25; inference on the two saved split models, no fitting) |
| `location_sensitivity.py` | ~40 s (37 s measured 2026-09-25; inference with all 8 saved split models and the deployed pipeline) |
| `margin_analysis.py` | ~10 s (7 s measured 2026-09-25) |
| `demo_attribution.py` | ~15 s (11 s measured 2026-09-25; deployed pipeline, inference only) |
| `repeated_cv.py` | 33 min wall clock measured 2026-09-25/26 with the five seeds as parallel processes (`--seed N`); 100 fits, LinearSVC mean 317 s per fit under that contention (per-run times in `repeated_cv__runs.csv`) |
| `location_ablation.py` | ≈50 min wall clock measured 2026-09-26 with the five seeds as parallel processes; 100 fits (per-run times in `location_ablation__runs.csv`) |
| `referral_evaluation.py` | `--splits` 19 s (inference only); the grouped part ≈50 min with the five seeds as parallel processes, 100 fits (per-run times in `referral_evaluation__runs.csv`) |
| `finalize_model.py` | ≤12 min wall-clock on the 2026-09-20 re-run, bounded by the 22:38:12 UTC source edit (which the run's metadata literal proves preceded it) and the 22:50:32 UTC pipeline write; the script's own artifacts bound the refit stage at 22:44:20 → 22:50:32 (6 min 12 s). Platt calibration refits LinearSVC per fold |
| `download_cfpb.py` | ~30 s (5 MB parquet) |
| `run_cfpb_check.py` | ~2 min |

### Known non-determinism

None expected. Every estimator, split and sampling call takes
`random_state=42`. The one caveat is the NYC download itself: the API is not
asked for a sorted result (see §2), so a re-download on a different day returns
a different slice of each complaint type and the downstream numbers will shift
slightly. The cached files under `data/raw/_cache/` pin a given run; delete
them to re-pull.

### Verification checklist

Assertions that must hold, and which are enforced in code rather than by
inspection:

| Check | Where | Status |
|---|---|---|
| `complaint_text` derives only from the permitted columns | `data_preparation.verify_no_leakage` | passed (run 2026-09-20) |
| No identical text spans train/test, either split | `train_models.verify_split` | 0 overlap, both (`split_manifest.json`) |
| No descriptor spans train/test on split B | `train_models.verify_split` | 0 overlap (`split_manifest.json`) |
| `resolution_description` never downloaded | `test_data_preparation.py` | passed |
| Every producible category has a department | `test_routing.py` + `model_metadata.json` `routing_check` | passed; 0 missing, 0 unreachable |
| Reloaded pipeline reproduces predictions exactly | `test_ml_pipeline.py` | passed |
| Real saved model loads, routes all demo inputs, every category routable | `test_end_to_end.py::TestRealModel` | passed (4 tests, not skipped) |
| Threshold 0.65 read from metadata and applied | `predict.py --demo` header + `TestLowConfidenceFallback` | observed 2026-09-23: `Threshold: 0.65`; 2 of 10 demo inputs referred (0.571 and 0.419, both below 0.65) |
| CFPB narratives are prose, not picklists | `download_cfpb.verify_narratives` | mean 222 words on the raw 8,104 rows (`cfpb_provenance.json`); 225 after dedup (7,976 rows) |
| Reported comparison table is derived from the recorded predictions | `test_evaluation.py::TestPersistedComparisonTable` | passed (2026-09-25): all 8 rows of `model_comparison.csv` recomputed from `predictions__all.csv` to 4 dp; every documented error-mode row reproduced by `top_confusions` |
| Model selection and the deployed threshold reproduce the metadata | `test_evaluation.py::TestModelSelection`, `::TestPersistedThreshold` | passed (2026-09-25): `select_model` on `model_comparison.csv` returns `linear_svm` with the recorded ranking; `tune_threshold` on items reconstructed from the persisted curve returns the same curve and 0.65 |
| Bootstrap point estimates equal the reported table; intervals persisted | `bootstrap_ci.py` assertion before writing + `test_bootstrap.py::TestPersistedIntervals` | passed (2026-09-25): all 16 (split, model, metric) rows of `bootstrap_ci.csv` equal `model_comparison.csv` to 4 dp |
| Every split-B and split-A error decomposed exactly; saved split models reproduce the recorded predictions | `error_analysis.py` (asserts the decomposition against `decision_function`; reports 100.00% reproduction) + `test_error_analysis.py` (pair counts, exact decomposition, field attribution, persisted pairs = `top_confusions` on the recorded predictions) | passed (2026-09-25) |
| Location stripping removes exactly the location field; all 8 saved split models reproduce the recorded predictions on the as-trained text; referral curve internally consistent | `location_sensitivity.py` (`reproduces_recorded_predictions` = 1.0 for all 8) + `test_location_sensitivity.py` (field stripping, transitions, top-2 margin, referral curve, persisted metrics = comparison table) | passed (2026-09-25) |
| Demo attribution reproduces `predict_proba` from the calibrated folds; recorded demo results equal what `ComplaintRouter` returns | `demo_attribution.py` (reconstruction to 1e-9; per-fold decomposition asserted against `decision_function`) + `test_demo_attribution.py` | passed (2026-09-25) |
| Repeated CV: 100 runs recorded, 0 text / descriptor overlap on every fold, every category in every training fold, deployed pipeline older than the analysis | `repeated_cv.py` (`verify_split` per fold) + `test_repeated_cv.py` (seeded group folds, first-place counts, paired differences, persisted runs and summary) | passed (2026-09-26) |
| Location ablation: partitions identical to Phase 8 (fold sizes, group counts, fingerprints re-derived; baseline scores reproduce Phase 8 on 50 of 50 runs), 100 runs recorded, deployed pipeline older than the analysis | `location_ablation.py` + `test_location_ablation.py` | passed (2026-09-26) |
| Referral rule evaluated, not implemented: grouped runs reproduce Phase 9 on 100 of 100; coverage = 1 − referred share and referred = wrong + right on every run; the router still refers an all-unknown input by confidence alone | `referral_evaluation.py` + `test_referral_evaluation.py` | passed (2026-09-26) |
| Feedback capture leaves the ML record untouched: prediction rows immutable, decisions append-only, corrections routed by `routing.route`, model version / artifact hash / threshold stored per prediction, no training import in `src/feedback/`, artifact hash unchanged after reviews | `src/feedback/` + `test_feedback.py` (18 tests, synthetic router + temporary database) | passed (2026-09-27) |
| **Full test suite** | `python -m pytest tests -v` (last run 2026-09-27, twice, after adding feedback capture) | **254 passed, 0 failed, 0 skipped** on both runs (121 on 2026-09-23; 48 evaluation tests in `tests/test_evaluation.py`; 13 bootstrap tests in `tests/test_bootstrap.py`; 11 error-analysis tests in `tests/test_error_analysis.py`; 9 location/margin tests in `tests/test_location_sensitivity.py`; 6 demo-attribution tests in `tests/test_demo_attribution.py`; 10 repeated-CV tests in `tests/test_repeated_cv.py`; 8 ablation tests in `tests/test_location_ablation.py`; 10 referral tests in `tests/test_referral_evaluation.py`; 18 feedback-capture tests in `tests/test_feedback.py`) — persisted as `reports/metrics/pytest_junit.xml` (written by pytest, `--junitxml`; its `time` and `timestamp` attributes record the last run) |

### Regeneration & reproducibility record (2026-09-20 ≈22:00–23:00 UTC; 2026-09-21 local, UTC+8)

Artifacts stamp UTC (`created_at_utc`); dates elsewhere in this document are
local unless marked.

After the final audit, several generator strings were corrected and the affected
artifacts regenerated. Each regeneration was diffed against a snapshot taken
immediately before it, so that only labels and provenance text changed and no
measured number moved.

| Step | Regenerated | Result |
|---|---|---|
| `inspect_nyc311.py` | `nyc311_inspection.md` | only the reworded prose lines, the file size (54.7 → 54.6 MB) and uncited `descriptor_2` sub-counts changed; every headline figure identical |
| `evaluate_models.py` | `model_comparison.{csv,md,json}`, 8 reports, 8 figures | `model_comparison.csv` **byte-identical**; 0 stale labels remain |
| `finalize_model.py` (re-run in full; ≤12 min wall-clock, bounded by the 22:38:12 UTC source edit and the 22:50:32 UTC pipeline write; refit stage 22:44:20 → 22:50:32) | `complaint_pipeline.joblib`, `model_metadata.json`, `confidence_threshold_curve.csv` | threshold **0.65 reproduced** (knee: 0.8072 @ 87.1%, 7,632 referred; best 0.8118 @ 0.85); curve **byte-identical** to the previous run; metadata `threshold_tuned_on` corrected and `calibration_method` added |
| `probe_cfpb.py` | `cfpb_access_probe.json` | exit 2 by design; now records per-attempt HTTP status and field list (five × 200 with 15 fields, one × 400) |
| `run_cfpb_check.py` | `cfpb_comparison.{csv,md,json}`, 4 reports, 4 figures | `cfpb_comparison.csv` **byte-identical**; provenance sentence corrected |
| second pass, after the first close-out audit: `data_preparation.py`, `evaluate_models.py`, `run_cfpb_check.py` | `nyc311_clean.csv`, `data_preparation_stats.json`, `model_comparison.*`, `cfpb_comparison.*`, reports, figures | `nyc311_clean.csv`, `model_comparison.csv` and `cfpb_comparison.csv` all **byte-identical** to the pass before; only prose/provenance strings and timestamps changed. `finalize_model.py` was not re-run for its comment-only edit; the shipped pipeline and metadata were produced by the code version differing only in that comment. |
| third pass, after the final close-out audit: `data_preparation.py` (second leakage guard made genuinely satisfiable — it previously compared object-dtype to `StringDtype`, which `Series.equals` always reports as unequal) | `nyc311_clean.csv`, `data_preparation_stats.json` | `nyc311_clean.csv` **byte-identical**; two negative-path tests added (the guard raises on a copied label column; the descriptor-overlap guard raises on its own) → suite 121 passed |

The identical curve and identical CSVs under the fixed seed are the project's
direct evidence of reproducibility.

---

## 14. Resident-style benchmark (December 2026)

### Purpose

Sections 3 and 9 measure the model only on NYC 311 picklist text. The
application receives sentences typed by residents, and no labelled resident
text exists yet. Benchmark v1 is a small, hand-written stand-in for that kind
of wording. It measures the deployed model on full sentences and will later
compare candidate models with it.

The text is synthetic, not real complaints. Its scope is public NYC 311
service requests, not university data.

### How it was made

| Step | What happened |
|---|---|
| Cells | `python src/benchmark.py plan` drew 320 cells (category, NYC complaint type, style) with seed 42. There are 30 per category for the 10 categories, with complaint types used round-robin in a seeded order, plus 20 out-of-scope cells from the nine excluded types. Each category is split 15 dev + 15 sealed, and out of scope 10 + 10. Styles are 5/5/5 per category and half; out of scope they are 4/3/3 and 3/4/3, because 10 cannot split evenly. Ids NLB1-001 to NLB1-320 are assigned in a seeded random order |
| Drafting | On 2 December 2026 an AI assistant (Claude) wrote one resident-style text per cell: first person, everyday words, about one in five casual, no personal data, and none of the ten demonstration sentences. No model was loaded or run while writing. `python src/benchmark.py validate` checked each style's word range, no match with any prepared `complaint_text` or with another item, no demo sentence, and no email or phone-like digit run. 61 rows carry a note on a debatable category |
| Prior knowledge | Before drafting, the session that wrote the set had read the project's evaluation reports in `reports/metrics/`, including the error analysis (`error_analysis.md`) and the demonstration-sentence report (`demo_attribution.md`). It therefore knew which categories the deployed model confuses and which demo sentences it got wrong. Items were written from their cells, not aimed at those weaknesses or around them, but that influence cannot be ruled out. For that reason, candidate models are built and selected in a different session |
| Review | The owner reviewed the 61 noted rows using a second AI session's recommendations. They deleted 4 (NLB1-051, NLB1-109, NLB1-111, NLB1-240), kept 57 unchanged and corrected no category. The other 259 rows were accepted as drafted without row-by-row review, and no replacements were drafted. On the owner's written instruction, the assistant wrote `ok` in `owner_check` with `python src/benchmark.py apply-review`. That command reads `data/benchmark/v1/owner_review.json`, which lists both id sets and quotes the instructions, and it refuses unless the draft is the exact file the owner reviewed (sha256 `1b735cb6…5bc05`) |
| Lock | `python src/benchmark.py lock` ran at 2026-12-02T10:15:11 UTC: 316 items, 158 dev + 158 sealed, of which 297 are in scope and 19 out of scope. The manifest repeats the review summary and both id lists |

Per half, every category has 15 + 15 items, with three exceptions:
- Street Lighting & Signals has 14 in dev;
- Public Health & Pests has 14 in sealed;
- Road Infrastructure has 14 in sealed.

Out of scope has 9 dev + 10 sealed. Styles: dev 54 short / 52 medium / 52 long; sealed 52 / 53 / 53.

| File (`data/benchmark/v1/`) | SHA-256 |
|---|---|
| `cells.csv` | `7d6d56287a0fd8943ccb96920dc35a85766c56c04aaa0a9fe96db2b197f1b860` |
| `benchmark_draft.csv` (reviewed, 316 rows) | `19f6b402d70a95b77daa2935f9fcbf86cf4bef5e3f061f4280ba83fc5e1abdb5` |
| `owner_review.json` | `61e14260562875e1a997b2da30a2697e3de9bebf1491aac85dd72ca04e363fcc` |
| `benchmark_dev.csv` | `dd430b315174847eefc20010c8d97dda021592930899694ec61bdf08f9de3bf6` |
| `benchmark_sealed.csv` | `67c389c61e525befdf6474d6e42d59b5b22a65c4a7f6d7d679b36e267b3cdd07` |

### The sealed rule

After the lock, nobody opens or reads `benchmark_sealed.csv` or
`benchmark_draft.csv`; the draft also holds the sealed rows.

Only `src/benchmark_evaluation.py` reads the sealed half, and only once, with
`--half sealed --final --candidate <dir>`. That run scores the deployed model
and one chosen candidate together and then writes `sealed_scored_at_utc` into
the manifest. The script refuses the sealed half in every other form, and
refuses a second scoring.

Before reading any half, the script checks that half's SHA-256 against the
manifest. A development run never touches the sealed file.

### Development-half results for the deployed model

`python src/benchmark_evaluation.py` ran at 2026-12-02T10:20:38 UTC. It scored
through `predict.ComplaintRouter` with the deployed pipeline (sha256
`eff6b4de…aede25`), at its 0.65 threshold, on scikit-learn 1.9.1. The report
is `reports/metrics/benchmark_v1_current__dev.md`, with `.json` and
`__items.csv` beside it. Intervals are 95%: Wilson for proportions and a
bootstrap over items (2,000 resamples, seed 42) for macro-F1.

| Measure | Benchmark dev | 95% interval | Split B, for reference |
|---|---|---|---|
| Accuracy, top category (149 in-scope items) | 61.7% (92/149) | 53.7–69.2% | 72.32% |
| Macro-F1 | 0.613 | 0.523–0.685 | 0.8078 |
| Routed at 0.65 | 77.9% (116/149) | 70.5–83.8% | 87.07% |
| Right among routed | 70.7% (82/116) | 61.8–78.2% | 80.72% |
| Routed and wrong; referred but right | 34; 10 | | |
| Out-of-scope items referred | 2 of 9 (22.2%) | 6.3–54.7% | — |

**Reliability.** Confidence overstates accuracy at the top:
- At 0.90 and above: 82 items, mean confidence 0.984, observed accuracy
  76.8% (66.6–84.6%).
- Below 0.65: 33 items, observed accuracy 30.3%.
- The threshold referred 23 of the 57 wrong answers and 10 of the 92 right
  ones.
- 19 wrong answers had confidence of 0.90 or above.

**Categories.**
- Lowest recall: Graffiti & Vandalism, Noise & Disturbance and Waste &
  Sanitation, each 5/15 (33.3%, 15.2–58.3%).
- Lowest precision: Building Maintenance 10/30 (33.3%) and Street Lighting
  & Signals 14/29 (48.3%); both absorb other categories' items.

**Vocabulary.**
- On average, 56.4% of an in-scope item's words are out of the word
  vectorizer's vocabulary.
- 7 of 158 items have no active word feature.
- The most frequent unknown words include "night", "block", "people",
  "cars", "morning" and "road".

**Out of scope.** 7 of the 9 out-of-scope items were routed to a department,
5 of them at confidence 0.90 or above.

### Limitations

- **Synthetic text.** One writer wrote it, and only 61 of the 320 drafted rows
  were reviewed individually. It shows how the model handles full-sentence
  wording, not how it performs on real complaints.
- **Small.**
  - Overall figures carry intervals about ±7–8 points wide.
  - Per-category figures rest on 14–15 items each.
  - Out-of-scope figures rest on 9.
- **The drafting session's prior knowledge**, described above.
- **The split-B comparison is indicative only.** The text, the size and the
  label source all differ. The split-B accuracy is the uncalibrated Linear
  SVM's; its routing figures are the calibrated split-B model's.

### Reproduction

```
python src/benchmark.py plan                  # deterministic; refuses a changed cells.csv
python src/benchmark.py validate data/benchmark/v1/benchmark_draft.csv   # before the lock only
python src/benchmark.py apply-review          # once: refuses unless the draft is the reviewed file
python src/benchmark.py lock                  # once: refuses to overwrite
python src/benchmark_evaluation.py            # deployed model, dev half; never overwrites a report
```

Tests: `tests/test_benchmark.py` (47) and `tests/test_benchmark_evaluation.py`
(21). Both use synthetic cells, drafts, routers and benchmark folders and
never read the real halves. The exceptions are one check that `cells.csv`
equals a fresh plan, and one check that the split-B reference figures equal
the saved reports.

---

## 15. Candidate models (evaluation only)

### Purpose and scope

Phase 2 of the benchmark task (2 December 2026). Three candidate models,
fixed in advance, were built beside the deployed one. One was chosen on the
development half of benchmark v1 and compared once with the deployed model on
the sealed half.

**Nothing was deployed.** `models/primary/` is unchanged:
`verify_model_artifact.py` prints PASSED with the same two hashes. The 0.65
threshold, the 10 categories, the routing table, preprocessing, the prepared
data and the application are all unchanged. The candidates live in
`models/candidates/`. Deploying one is a separate task that needs the owner's
approval.

A new session ran this phase. It did not draft the test set, and it never
opened `benchmark_sealed.csv` or `benchmark_draft.csv`. The data is public
NYC 311 service-request data, not university data.

### Variants (fixed in advance, decision U7)

| Variant | Features | Training text |
|---|---|---|
| V0 | the deployed model, unchanged (baseline) | NYC 311 picklist text |
| V1 | `features` = FeatureUnion of `tfidf` (`config.TFIDF_PARAMS`) and `chars` (`char_wb`, 3–5, `min_df` 2, sublinear, accents stripped) | picklist text |
| V2 | `tfidf` (`config.TFIDF_PARAMS`), as deployed | picklist text plus resident vocabulary (below) |
| V3 | as V1 | as V2 |

Every candidate uses the following, each as stated:
- the classifier: `train_models.build_models()["linear_svm"]`, which is
  `LinearSVC(class_weight="balanced", random_state=42)`;
- calibration as in `finalize_model.py`: `CalibratedClassifierCV`, sigmoid,
  `cv=3`;
- the same 10 categories.

Each saved pipeline was unpickled again with a recording unpickler.
- It refers only to `sklearn` and `numpy` classes.
- V2's class list is identical to the deployed model's.
- `predict.ComplaintRouter(model_path=..., metadata_path=...)` loads both
  candidates with their own `candidate_metadata.json`, which gives threshold
  0.65 and confidence type `calibrated_probability`.
- The ML service's interpreter (`complaint-routing-system/ml/.venv`,
  scikit-learn 1.9.1) also loads V2 unchanged.

### Resident vocabulary: knowledge added by hand (decision U8)

`src/resident_vocabulary.py` (sha256
`74e8cb55725b132dd7c4efcb1520ebf7b5a835e58eefb04a3bbc28b05f64eb75`) is
**knowledge added by hand, not learned from data**.

- **Who and what.** An AI assistant (Claude) wrote it in the Phase 2 session.
  It maps each of the 51 complaint types in the prepared data to 5–10 everyday
  words or two-word phrases a resident might use: 421 terms in all, such as
  "garbage truck", "upstairs neighbors", "spray paint" and "sinkhole".
- **Rules.** No term is or contains a category name. No term uses the label
  words "maintenance", "infrastructure", "disturbance", "sanitation" or
  "vandalism". `check()` and the tests enforce both rules.
- **Sources.**
  - The complaint types' descriptors.
  - The development half and the deployed model's Phase 1B errors on it.
    Every one of the 149 in-scope development items informed it, and their
    ids are listed per type in `INFORMED_BY`.
  - Never the sealed half.
- **Augmentation, at training time only.**
  - For each distinct `complaint_text` with n rows,
    m = floor(0.30 × n + 0.5) rows (computed exactly, chosen with seed 42)
    get 2–4 of that row's complaint-type terms appended, chosen with the seed
    and with no repeats.
  - Row count, labels, groups and types are unchanged.
  - On all data this augments 60,931 of 203,000 rows (30.0%), in 1,159 of
    1,412 distinct texts; texts with a single row get none.
  - On split B's training part it augments 43,212 of 143,984 rows, in 842 of
    1,010 texts.
  - It is never applied to test data, to the benchmark or at prediction time.

### Guard on split B (decision U9, step 1)

`python src/candidate_model.py guard --variant <V>` fits a candidate on split
B's training part, uncalibrated (`train_models.split_descriptor_disjoint`,
seed 42), and scores the test part. That test part matches the recorded split
B row for row.

The rule: pass if macro-F1 ≥ **0.7878**, which is 0.8078 − 0.02. Report:
`reports/metrics/candidate_guard.md` and `.json`, plus one
`candidate_guard__<V>.json` per variant.

| Variant | Accuracy | Macro-F1 | Passes | Fit (s) | Vocabulary (word + char) |
|---|---|---|---|---|---|
| V0 (split-B record) | 0.7232 | 0.8078 | reference | 123.4 (Sept 2026) | 2,985 (all rows) |
| V1 | 0.6544 | 0.7662 | **no** | 493.1 | 2,408 + 6,974 |
| V2 | 0.7466 | 0.8128 | yes | 42.9 | 6,113 |
| V3 | 0.7384 | 0.7965 | yes | 250.2 | 6,113 + 8,560 |

- **V1 fails, so it was not refitted or scored on the benchmark.** Character
  n-grams lowered split-B Public Health & Pests F1 from 0.79 to 0.49 and
  Parking & Vehicles F1 from 0.95 to 0.80.
- **The guard is optimistic for V2 and V3.** The word lists are written per
  complaint type, and split B tests unseen descriptors of those same types. It
  is a check for regressions only.

### Refit and development-half selection (decision U9, steps 2 and 3)

`python src/candidate_model.py refit --variant <V>` refits each passing
candidate, calibrated, on all 203,000 rows.

| Candidate | Calibrated fit (s) | Word / char vocabulary | Artifact sha256 |
|---|---|---|---|
| V2 | 197.9 | 7,122 / – | `0ed1dbfc3d32cf679b31f0b18ad607ebb7009d02696e433326160899c58c05b2` |
| V3 | 672.9 | 7,122 / 9,343 | `bcb55974554e7f42c7137979aa801ad9592490550c7775a58d81074b699afad1` |

Each candidate was then scored on the development half with
`python src/benchmark_evaluation.py --model models/candidates/<V>`.

The deployed model's Phase 1B development report was reused. Re-scoring it
into a temporary folder reproduced its measures and its 158 item rows
exactly.

`python src/candidate_model.py select` applied the rule:
- choose the highest development macro-F1;
- it must beat the deployed model's by at least 0.03.

The result is in `reports/metrics/candidate_selection.md` and `.json`.

| Model | Dev accuracy (149 in scope) | Dev macro-F1 [bootstrap 95%] | Routed at 0.65 | Right among routed | Routed and wrong |
|---|---|---|---|---|---|
| V0 | 61.7% [53.7–69.2] | 0.6127 [0.523–0.685] | 77.9% | 70.7% | 34 |
| V2 | 84.6% [77.9–89.5] | 0.8468 [0.785–0.898] | 89.9% | 88.8% | 15 |
| V3 | 77.2% [69.8–83.2] | 0.7720 [0.698–0.829] | 85.2% | 85.0% | 19 |

**Chosen: V2**, with a margin of +0.2341 over V0. These development figures
are optimistic: the development half informed V2's vocabulary.

### Sealed results (the one scoring, 2026-12-02T15:12:44Z)

`python src/benchmark_evaluation.py --half sealed --final --candidate models/candidates/V2`
read the sealed half once, after checking its SHA-256 against the manifest.
It wrote `reports/metrics/benchmark_v1_final__sealed.md`, `.json` and
`__items.csv`, and recorded `sealed_scored_at_utc` and both artifact hashes in
the manifest. A second scoring is refused.

There are 158 sealed items: 148 in scope and 10 out of scope.

| Measure | V0 (deployed) | V2 (candidate) |
|---|---|---|
| Accuracy, top category | 63.5% (94/148) [55.5–70.8] | 74.3% (110/148) [66.7–80.7] |
| Macro-F1 [bootstrap 95%] | 0.629 [0.536–0.701] | 0.742 [0.663–0.809] |
| Routed at 0.65 | 125/148 = 84.5% [77.8–89.4] | 129/148 = 87.2% [80.8–91.6] |
| Right among routed | 87/125 = 69.6% [61.1–77.0] | 102/129 = 79.1% [71.3–85.2] |
| Routed and wrong; referred but right | 38; 7 | 27; 8 |
| Accuracy at confidence ≥ 0.90 | 66/89 = 74.2% (mean confidence 0.975) | 85/101 = 84.2% (mean confidence 0.978) |
| Out-of-scope items referred | 4/10 [16.8–68.7%] | 2/10 [5.7–51.0%] |
| Mean out-of-vocabulary share; items with no active word feature | 53.0%; 3 | 41.9%; 0 |

The candidate minus the deployed model:
- Accuracy difference: **+10.8 points**, paired bootstrap 95% interval
  **[+4.7, +16.9]** (2,000 resamples, seed 42).
- Discordant items: the candidate was right where the deployed model was
  wrong on 19, and the reverse on 3. Exact two-sided McNemar p = **0.0009**.

Per-category recall on the sealed half (14–15 items each, so rough):

| Category | V0 | V2 |
|---|---|---|
| Building Maintenance | 11/15 | 13/15 |
| Graffiti & Vandalism | 4/15 | 5/15 |
| Noise & Disturbance | 6/15 | 10/15 |
| Parking & Vehicles | 8/15 | 11/15 |
| Parks & Grounds | 14/15 | 15/15 |
| Public Health & Pests | 9/14 | 9/14 |
| Road Infrastructure | 9/14 | 10/14 |
| Street Lighting & Signals | 11/15 | 12/15 |
| Waste & Sanitation | 10/15 | 13/15 |
| Water & Sewer | 12/15 | 12/15 |

**Reading.**
- **The improvement is larger than the noise band, and V2 is never worse on
  a category.** With about 150 sealed items, overall differences smaller than
  about 7–10 points cannot be told apart from noise, and per-category figures
  are rougher still. The +10.8-point difference is above that band, and its
  interval excludes zero.
- **The development gain shrank on unseen text.** V2's accuracy fell from
  84.6% on the development half to 74.3% on the sealed half, while the
  deployed model moved from 61.7% to 63.5%. This is what a vocabulary
  informed by the development half predicts.
- **What is still weak.**
  - V2 still routes 27 of 148 in-scope complaints to the wrong office without
    review.
  - Its confidence still overstates accuracy: 84.2% observed in the 0.90+
    band, at a mean confidence of 0.978.
  - It refers fewer out-of-scope complaints than the deployed model (2 of 10
    against 4 of 10).
  - Graffiti & Vandalism recall stays low (5/15).
  - Building Maintenance remains an over-inclusive sink (precision 13/27).
  - Long items are the hardest style (62.0%, against 77.6% short and 83.7%
    medium).
- **The limits of the evidence.** The text is synthetic and has one writer.
  The drafting session knew the deployed model's weak categories (section
  14). The vocabulary is hand-written and tuned on the development half.
  The sealed half is the only fair estimate, and it is still not a
  measurement on real complaints.

### Runtimes (2 December 2026; this machine: 15.3 GB RAM, 4 cores / 8 logical processors)

| Step | Fit (s) | Process wall clock (s) | Note |
|---|---|---|---|
| Guard V2 | 42.9 | 52 | uncalibrated, 143,984 rows |
| Guard V1 | 493.1 | 508 | |
| Guard V3 | 250.2 | 273 | |
| Refit V2 | 197.9 | 213 | calibrated (3 fits), 203,000 rows; ran concurrently with V3 |
| Refit V3 | 672.9 | 687 | calibrated (3 fits), 203,000 rows |
| Development scoring V2 / V3 | – | 42.7 / 21.7 | `benchmark_evaluation.py --model` |
| Sealed final comparison | – | 55.5 | V0 and V2 together |

- The guard fits ran one at a time.
- Every fit ran in its own process under a 60-minute `timeout`, and none came
  close to it.
- The September 2026 split-B fit of the deployed configuration was recorded
  at 123.4 s. Today a word-feature fit on the same split (V2, on augmented
  text) took 42.9 s, so fit times are not comparable across days.

### Reproduction

```powershell
& $PY src/candidate_model.py guard --variant V1   # one fit per process; also V2, V3
& $PY src/candidate_model.py guard --report       # candidate_guard.md / .json
& $PY src/candidate_model.py refit --variant V2   # passing variants only; also V3
& $PY src/benchmark_evaluation.py --model models/candidates/V2   # also V3
& $PY src/candidate_model.py select               # candidate_selection.md / .json
# done once, cannot be repeated:
& $PY src/benchmark_evaluation.py --half sealed --final --candidate models/candidates/V2
```

- No command overwrites an existing output.
- Tests: `tests/test_candidate_model.py` (30), on small synthetic data only.
  - Augmentation: row count, labels, groups and types are kept; the exact U8
    number of rows changes per text; only the row's own type's terms are used;
    the seed reproduces the output; the input frame is left unchanged.
  - The vocabulary rules.
  - For each variant: it fits, is calibrated, has sorted classes and a plain
    pickle, and the router loads it.
  - The final statistics: exact McNemar (2, 8) = 0.1094, and a reproducible
    bootstrap.
  - The refusal of a second sealed scoring.

## 16. Deployment of candidate V2 (2 December 2026)

The owner approved deploying candidate V2 (section 15) in the application on 2
December 2026. The decision rule was agreed before the sealed result was seen:
switch only if, on the sealed half, all four hold:
1. the accuracy gain's 95% interval is above zero;
2. fewer complaints are routed to the wrong office at 0.65;
3. no category gets clearly worse;
4. the candidate passed the split-B guard.

All four held: +10.8 points [+4.7, +16.9]; 27 against 38 routed wrongly; no
category worse on recall or precision; guard macro-F1 0.8128. The decision is
recorded in `complaint-routing-system/docs/adr/0004-deploy-candidate-v2.md`.

### What changed

| File | Change |
|---|---|
| `models/candidates/V2/model_metadata.json` | new deployment record. It holds V2's identity (`selected_model` `linear_svm`, `created_at_utc` 2026-12-02T15:02:29+00:00), the threshold 0.65 unchanged, the evidence, the known limitations, the replaced model's hashes and the rollback instructions. SHA-256 `057a8fb15afe696ed2bb9e4bcd4087be7c7e8179893a8b604c01923653da5f42`. `candidate_metadata.json` is unchanged |
| `complaint-routing-system/ml/model/MODEL_MANIFEST.json` | now names `models/candidates/V2/complaint_pipeline.joblib` (SHA-256 `0ed1dbfc3d32cf679b31f0b18ad607ebb7009d02696e433326160899c58c05b2`) and the metadata above; the previous model's entry is kept under `previous` |
| `complaint-routing-system/ml/app/config.py` | the default `MODEL_PATH` / `METADATA_PATH` point at the V2 files |
| Documentation | the ML service's and the application's READMEs, ARCHITECTURE.md, ADR 0001 (amended) and ADR 0004 (new), ROADMAP.md (step 8 done; step 7 still pending), and the root README's Limitations paragraph |

### What did not change

- `models/primary/` (every file); the model hashes in sections 9–13 still
  describe it.
- `src/predict.py`, whose command line and evaluation scripts keep using the
  previous model as the research baseline.
- The 0.65 threshold, the 10 categories, `src/routing.py`, preprocessing, the
  prepared data, the backend, the frontend and the database.
- The API contract.
- Human review of every complaint: automatic routing stays off.

### Checks at deployment

- `scripts/verify_model_artifact.py` verifies the V2 files against the new
  manifest.
- The ML service tests read their expectations from the manifest and metadata,
  and pass against V2.
- Before the switch, V2 was checked to refer text with no known words, such as
  "asdfgh qwerty zxcvb", at confidence 0.304. The previous model gave 0.419;
  both are below 0.65.
- On the ten demonstration sentences:
  - "garbage has not been collected…", routed wrongly at 0.936 before, is now
    referred (0.55);
  - "someone spray painted the wall…" is still routed to Building Maintenance,
    now at 0.94.

### Consequences and rollback

- New predictions carry V2's `model_version` and artifact hash. Earlier
  prediction rows are immutable and keep the previous model's identity.
  Dashboard figures that span 2 December mix both models.
- Roll back by restoring `MODEL_MANIFEST.json` and
  `complaint-routing-system/ml/app/config.py` from commit `a2697e6` and
  restarting the ML service.
- The limits in section 15 carry over:
  - the training vocabulary was written by hand;
  - the evidence is synthetic text from one writer;
  - confidence still overstates accuracy;
  - out-of-scope complaints are referred less often;
  - Graffiti remains weak.
- V2 must be re-checked on real reviewed complaints, ideally blind-labelled,
  as they accumulate (roadmap step 7).
