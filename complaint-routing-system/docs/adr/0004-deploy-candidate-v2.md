# ADR 0004 — Deploy candidate model V2

**Status:** Accepted (2026-12-02) by the project owner.

## Context

The model deployed since 27 September 2026 (`models/primary/`, ADR 0001) was
trained and tested only on NYC 311 picklist text, a few words per row. The
application receives full sentences typed by residents.

There were not enough real labelled complaints to measure on: 5 complaints and
1 review in the database. So in December 2026 the project built a synthetic,
resident-style benchmark: 316 complaints drafted by an AI assistant from seeded
cells and reviewed in part by the owner (`data/benchmark/`,
`EXPERIMENT_CONFIG.md` section 14). On the benchmark's development half the
previous model chose the right category for 61.7% of complaints, against
72.3% on the held-out NYC 311 split B.

Three candidates were then built beside it, with the classifier, threshold,
categories and routing unchanged (`EXPERIMENT_CONFIG.md` section 15):
- V1, character n-grams: failed the split-B guard;
- V2, training text augmented with everyday resident words from the
  hand-written list in `src/resident_vocabulary.py`: chosen on the development
  half;
- V3, both changes.

## Decision rule (agreed before the sealed result was seen)

Switch only if, on the sealed half, all four hold:
1. the accuracy gain's 95% interval is above zero;
2. fewer complaints are routed to the wrong office at the 0.65 threshold;
3. no category gets clearly worse;
4. the candidate passed the split-B guard.

## Evidence (sealed half, scored once, 2026-12-02T15:12:44Z)

| | Previous model | V2 |
|---|---|---|
| Right category (148 in-scope complaints) | 63.5% | 74.3% |
| Difference | | +10.8 points, 95% interval [+4.7, +16.9], exact McNemar p = 0.0009 |
| Routed to the wrong office at 0.65 | 38 | 27 |
| Categories worse on recall or precision | | none |
| Split-B guard macro-F1 (pass mark 0.7878) | 0.8078 | 0.8128 |

All four conditions held. Report:
`reports/metrics/benchmark_v1_final__sealed.md`.

## Decision

Deploy V2. The ML service reads
`models/candidates/V2/complaint_pipeline.joblib` (SHA-256
`0ed1dbfc3d32cf679b31f0b18ad607ebb7009d02696e433326160899c58c05b2`) and its
deployment metadata `models/candidates/V2/model_metadata.json` in place.
`ml/model/MODEL_MANIFEST.json` records both hashes, and the previous model's
under `previous`. As before, the service refuses to start on any mismatch.

What stays the same:
- the threshold (0.65), the 10 categories, the routing table, preprocessing and
  the API contract;
- human review of every complaint: automatic routing (roadmap step 9) stays off.

The previous model stays unchanged at `models/primary/`. It remains the
research baseline used by `src/predict.py` and the evaluation scripts.

## Consequences

- New predictions record `model_version`
  `linear_svm@2026-12-02T15:02:29+00:00` and V2's artifact hash. Earlier
  predictions keep the previous model's identity, because prediction rows are
  immutable. Dashboard figures that span the switch therefore mix two models;
  `model_versions_seen` shows which.
- Rollback: restore `MODEL_MANIFEST.json` and `ml/app/config.py` from commit
  `a2697e6`, then restart the ML service.
- Known limitations, recorded in the deployment metadata:
  - the training vocabulary was written by hand;
  - the evidence is synthetic text from one writer;
  - confidence still overstates accuracy (0.90+ band: 84.2% right at a mean
    confidence of 0.978);
  - out-of-scope complaints were referred less often (2 of 10, against 4 of 10);
  - Graffiti remains weak (5 of 15).
- Real reviewed complaints, ideally blind-labelled, remain the measurement that
  matters (roadmap step 7). V2 should be re-checked on them as they accumulate.
