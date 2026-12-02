"""Tests for src/candidate_model.py and src/resident_vocabulary.py (Phase 2).

Small synthetic data only: no benchmark half, no prepared data and no saved
model is read. The data scope is public NYC 311 service requests, not
university data.
"""

from __future__ import annotations

import hashlib
import itertools
import json
import math

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn.calibration import CalibratedClassifierCV
from sklearn.pipeline import FeatureUnion
from sklearn.svm import LinearSVC

import benchmark
import benchmark_evaluation as be
import candidate_model as cm
import category_mapping
import config
import predict
import resident_vocabulary as rv

ROAD, WATER, NOISE, LIGHT = ("Road Infrastructure", "Water & Sewer", "Noise & Disturbance",
                             "Street Lighting & Signals")

TERMS = {
    "Street Condition": ("sinkhole", "bumpy", "crater", "asphalt"),
    "Sewer": ("storm drain", "manhole", "puddles"),
    "Noise - Residential": ("stomping", "loud neighbors", "footsteps", "loud tv", "thumping"),
    "Street Light Condition": ("lamp post", "pitch black", "flickering"),
}

# (text, rows, category, descriptor group, complaint type)
TEXTS = [
    ("pothole street", 10, ROAD, "Pothole", "Street Condition"),
    ("cave in street", 15, ROAD, "Cave-in", "Street Condition"),
    ("sewer backup sa sa", 5, WATER, "Sewer Backup", "Sewer"),
    ("catch basin clogged", 1, WATER, "Catch Basin", "Sewer"),
    ("loud music party residential building", 7, NOISE, "Loud Music/Party", "Noise - Residential"),
    ("banging pounding residential building", 2, NOISE, "Banging/Pounding", "Noise - Residential"),
    ("street light out", 25, LIGHT, "Street Light Out", "Street Light Condition"),
]


def synthetic_frame() -> pd.DataFrame:
    rows = []
    for text, n, category, group, ctype in TEXTS:
        rows += [{"complaint_text": text, "category": category, "descriptor_group": group,
                  "source_row_count": 1, "complaint_type_raw": ctype}] * n
    # one text shared by two complaint types: each row must get its own type's terms
    rows += [{"complaint_text": "street sidewalk", "category": ROAD, "descriptor_group": "Mixed",
              "source_row_count": 1, "complaint_type_raw": "Street Condition"}] * 4
    rows += [{"complaint_text": "street sidewalk", "category": WATER, "descriptor_group": "Mixed",
              "source_row_count": 1, "complaint_type_raw": "Sewer"}] * 6
    frame = pd.DataFrame(rows)
    # a shuffled, non-contiguous index, as a split part has
    frame = frame.sample(frac=1.0, random_state=3)
    frame.index = frame.index * 7 + 11
    return frame


# --------------------------------------------------------------------------
# Augmentation (U8)
# --------------------------------------------------------------------------
@pytest.mark.parametrize("n, m", [(1, 0), (2, 1), (5, 2), (7, 2), (10, 3), (15, 5), (25, 8), (144, 43)])
def test_augmented_row_count_is_floor_of_030n_plus_half(n, m):
    assert cm.augmented_row_count(n) == m == math.floor(3 * n / 10 + 1 / 2)


def test_augment_keeps_rows_labels_groups_and_types():
    frame = synthetic_frame()
    out = cm.augment(frame, TERMS)
    assert len(out) == len(frame)
    assert list(out.index) == list(frame.index) and list(out.columns) == list(frame.columns)
    for column in ("category", "descriptor_group", "complaint_type_raw", "source_row_count"):
        pd.testing.assert_series_equal(out[column], frame[column])


def test_augment_changes_exactly_the_u8_number_of_rows_per_text():
    frame = synthetic_frame()
    out = cm.augment(frame, TERMS)
    changed = out["complaint_text"] != frame["complaint_text"]
    for text, group in frame.groupby("complaint_text"):
        assert changed.loc[group.index].sum() == cm.augmented_row_count(len(group)), text
    assert changed.sum() == sum(cm.augmented_row_count(n) for n in (10, 15, 5, 1, 7, 2, 25, 10))


def _suffix_is_terms_of(suffix: str, pool) -> bool:
    for k in range(2, 5):
        for combo in itertools.permutations(pool, k):
            if " ".join(combo) == suffix:
                return True
    return False


def test_augment_appends_two_to_four_distinct_terms_of_the_rows_own_type():
    frame = synthetic_frame()
    out = cm.augment(frame, TERMS)
    changed = out.index[out["complaint_text"] != frame["complaint_text"]]
    assert len(changed) > 0
    for i in changed:
        original, new = frame.at[i, "complaint_text"], out.at[i, "complaint_text"]
        assert new.startswith(original + " ")
        suffix = new[len(original) + 1:]
        assert _suffix_is_terms_of(suffix, TERMS[frame.at[i, "complaint_type_raw"]]), (i, new)
    # the shared text: Sewer rows never get Street Condition terms and vice versa
    shared = out.loc[(frame["complaint_text"] == "street sidewalk") & (out["complaint_text"] != "street sidewalk")]
    for i in shared.index:
        other = "Sewer" if frame.at[i, "complaint_type_raw"] == "Street Condition" else "Street Condition"
        assert not any(term in out.at[i, "complaint_text"] for term in TERMS[other])


def test_augment_is_reproducible_with_the_seed():
    frame = synthetic_frame()
    first, second = cm.augment(frame, TERMS, seed=42), cm.augment(frame, TERMS, seed=42)
    pd.testing.assert_frame_equal(first, second)
    assert not cm.augment(frame, TERMS, seed=7)["complaint_text"].equals(first["complaint_text"])


def test_augment_leaves_the_input_frame_unchanged():
    frame = synthetic_frame()
    before = frame.copy(deep=True)
    cm.augment(frame, TERMS)
    pd.testing.assert_frame_equal(frame, before)


def test_augment_refuses_a_type_without_terms():
    frame = synthetic_frame()
    with pytest.raises(ValueError, match="without terms"):
        cm.augment(frame, {k: v for k, v in TERMS.items() if k != "Sewer"})


def test_augmentation_summary_counts_the_changed_rows():
    frame = synthetic_frame()
    summary = cm.augmentation_summary(frame, cm.augment(frame, TERMS))
    assert summary["rows"] == len(frame)
    assert summary["rows_augmented"] == 3 + 5 + 2 + 0 + 2 + 1 + 8 + 3
    assert summary["distinct_texts"] == 8 and summary["distinct_texts_with_augmented_rows"] == 7


# --------------------------------------------------------------------------
# The vocabulary file (U8)
# --------------------------------------------------------------------------
def test_vocabulary_keys_are_known_complaint_types():
    assert set(rv.TERMS) <= set(category_mapping.COMPLAINT_TYPE_TO_CATEGORY)


def test_vocabulary_has_3_to_12_lowercase_terms_per_type_without_category_names():
    names = rv.category_name_forms()
    assert "waste sanitation" in names and "waste and sanitation" in names
    for complaint_type, terms in rv.TERMS.items():
        assert 3 <= len(terms) <= 12, complaint_type
        assert len(set(terms)) == len(terms), complaint_type
        for term in terms:
            assert term == term.lower() and 1 <= len(term.split()) <= 2, term
            assert not any(name in term for name in names), term
            assert not set(term.split()) & set(rv.LABEL_WORDS), term
    assert rv.check() == []


def test_vocabulary_check_reports_each_rule():
    bad = {"Not A Type": ("one", "two", "three"),
           "Sewer": ("Manhole", "storm drain", "water and sewer", "drain sanitation"),
           "Rodent": ("rats", "mice"),
           "Graffiti": ("tags", "tags", "three word term")}
    problems = " | ".join(rv.check(bad))
    for expected in ("not a known complaint type", "is not one or two lowercase words",
                     "contains a category name", "uses a label word", "2 terms, needs 3-12",
                     "a term appears twice"):
        assert expected in problems


def test_informed_by_lists_development_ids_for_every_type():
    assert set(rv.INFORMED_BY) == set(rv.TERMS)
    ids = rv.informed_ids()
    assert ids and all(len(i) == 8 and i.startswith("NLB1-") and i[5:].isdigit() for i in ids)


# --------------------------------------------------------------------------
# Pipelines (U7)
# --------------------------------------------------------------------------
TINY = [
    ("pothole street surface broken", ROAD, "Street Condition"),
    ("cracked road surface damaged", ROAD, "Street Condition"),
    ("broken pavement street defect", ROAD, "Street Condition"),
    ("road surface cave in street", ROAD, "Street Condition"),
    ("street light out dark", LIGHT, "Street Light Condition"),
    ("lamp post not working light", LIGHT, "Street Light Condition"),
    ("traffic signal broken light", LIGHT, "Street Light Condition"),
    ("street lamp flickering light out", LIGHT, "Street Light Condition"),
    ("loud music party neighbors", NOISE, "Noise - Residential"),
    ("loud talking music night", NOISE, "Noise - Residential"),
    ("banging pounding noise neighbors", NOISE, "Noise - Residential"),
    ("noise music loud party upstairs", NOISE, "Noise - Residential"),
    ("sewer backup drain blocked", WATER, "Sewer"),
    ("catch basin clogged water", WATER, "Sewer"),
    ("manhole overflow sewer water", WATER, "Sewer"),
    ("drain overflowing sewer water", WATER, "Sewer"),
]


def tiny_frame() -> pd.DataFrame:
    frame = pd.DataFrame(TINY * 2, columns=["complaint_text", "category", "complaint_type_raw"])
    frame["descriptor_group"] = frame["complaint_text"]
    return frame


@pytest.mark.parametrize("variant", cm.VARIANTS)
def test_each_variant_fits_calibrated_with_sorted_classes_and_plain_pickle(variant, tmp_path):
    frame = tiny_frame()
    if variant in cm.AUGMENTED_VARIANTS:
        frame = cm.augment(frame, TERMS)
    pipeline = cm.build_pipeline(variant)
    pipeline.fit(frame["complaint_text"], frame["category"])

    assert hasattr(pipeline, "predict_proba")
    assert list(pipeline.classes_) == sorted(frame["category"].unique())
    proba = pipeline.predict_proba(["the street lamp is out", "loud party upstairs"])
    assert proba.shape == (2, 4) and np.allclose(proba.sum(axis=1), 1.0)

    clf = pipeline.named_steps["clf"]
    assert isinstance(clf, CalibratedClassifierCV)
    assert (clf.method, clf.cv) == ("sigmoid", 3)
    assert isinstance(clf.estimator, LinearSVC)
    assert clf.estimator.class_weight == "balanced" and clf.estimator.random_state == config.SEED
    if variant in cm.CHAR_VARIANTS:
        union = pipeline.named_steps["features"]
        assert isinstance(union, FeatureUnion)
        parts = dict(union.transformer_list)
        assert list(parts) == ["tfidf", "chars"]
        assert parts["tfidf"].get_params()["ngram_range"] == (1, 2)
        chars = parts["chars"].get_params()
        assert (chars["analyzer"], chars["ngram_range"], chars["min_df"], chars["sublinear_tf"],
                chars["strip_accents"]) == ("char_wb", (3, 5), 2, True, "unicode")
    else:
        assert [name for name, _ in pipeline.steps] == ["tfidf", "clf"]

    check = cm.pickle_check(pipeline)
    assert check["only_sklearn_numpy_scipy"], check["outside_sklearn_numpy_scipy"]
    assert set(check["module_roots"]) <= {"sklearn", "numpy", "scipy"}

    # the router the ML service uses loads it, with the candidate's own metadata
    path = tmp_path / "complaint_pipeline.joblib"
    joblib.dump(pipeline, path)
    (tmp_path / "candidate_metadata.json").write_text(json.dumps(
        {"low_confidence_threshold": 0.65, "confidence_type": "calibrated_probability"}), encoding="utf-8")
    router = predict.ComplaintRouter(model_path=path, metadata_path=tmp_path / "candidate_metadata.json")
    result = router.predict("The street lamp outside is out")
    assert router.threshold == 0.65 and result["confidence_type"] == "calibrated_probability"
    assert result["predicted_category"] in router.categories


def test_the_guard_pipeline_is_the_uncalibrated_linear_svm():
    pipeline = cm.build_pipeline("V2", calibrated=False)
    assert isinstance(pipeline.named_steps["clf"], LinearSVC)


def test_pickle_check_flags_objects_outside_scikit_learn_numpy_and_scipy():
    check = cm.pickle_check({"frame": pd.DataFrame({"a": [1]})})
    assert not check["only_sklearn_numpy_scipy"]
    assert any(name.startswith("pandas") for name in check["outside_sklearn_numpy_scipy"])


def test_unknown_variant_is_refused():
    with pytest.raises(ValueError, match="unknown variant"):
        cm.build_pipeline("V4")


def test_fixed_rule_values():
    assert cm.GUARD_MIN_F1 == 0.7878
    assert cm.SELECTION_MARGIN == 0.03
    assert cm.THRESHOLD == 0.65 and cm.AUGMENT_FRACTION == 0.30 and cm.TERMS_PER_ROW == (2, 4)
    assert list(cm.THRESHOLD_GRID) == [round(0.05 * i, 2) for i in range(20)]


def test_threshold_curve_counts_in_scope_items_only():
    items = pd.DataFrame({"category": [ROAD, ROAD, WATER, "none"],
                          "predicted_category": [ROAD, WATER, WATER, ROAD],
                          "confidence": [0.9, 0.6, 0.3, 0.99]})
    curve = {row["threshold"]: row for row in cm.threshold_curve(items)}
    assert curve[0.0]["coverage"] == 1.0 and curve[0.0]["accuracy_on_answered"] == pytest.approx(0.6667)
    assert curve[0.65]["answered"] == 1 and curve[0.65]["accuracy_on_answered"] == 1.0
    assert curve[0.95]["answered"] == 0 and curve[0.95]["accuracy_on_answered"] is None


# --------------------------------------------------------------------------
# Final-comparison statistics and the sealed rule (U11, U5)
# --------------------------------------------------------------------------
def test_exact_two_sided_mcnemar_with_2_and_8_discordant_items():
    assert round(be.mcnemar_exact(2, 8), 4) == 0.1094


def test_paired_bootstrap_interval_is_reproducible_with_seed_42():
    rng = np.random.default_rng(0)
    a, b = rng.random(150) < 0.6, rng.random(150) < 0.7
    first = be.paired_bootstrap_difference(a, b, seed=42)
    assert first == be.paired_bootstrap_difference(a, b, seed=42)
    assert first != be.paired_bootstrap_difference(a, b, seed=43)
    assert first[0] < float(b.mean() - a.mean()) < first[1]


def _router(directory, rows):
    frame = pd.DataFrame(rows, columns=["complaint_text", "category", "complaint_type_raw"])
    pipeline = cm.build_pipeline("V2")
    pipeline.fit(frame["complaint_text"], frame["category"])
    directory.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipeline, directory / "complaint_pipeline.joblib")
    (directory / "candidate_metadata.json").write_text(json.dumps(
        {"low_confidence_threshold": 0.65, "confidence_type": "calibrated_probability"}), encoding="utf-8")
    return predict.ComplaintRouter(model_path=directory / "complaint_pipeline.joblib",
                                   metadata_path=directory / "candidate_metadata.json")


def _bench(tmp_path):
    directory = tmp_path / "bench"
    directory.mkdir()
    halves = {benchmark.DEV_NAME: [("NLB1-001", ROAD, "Street Condition", "short", "Pothole on my street.")],
              benchmark.SEALED_NAME: [("NLB1-002", WATER, "Sewer", "short", "The sewer drain is blocked."),
                                      ("NLB1-003", "none", "Panhandling", "short", "zzz qqq xxx")]}
    hashes = {}
    for name, rows in halves.items():
        data = benchmark.frame_to_csv_bytes(pd.DataFrame(rows, columns=benchmark.LOCKED_COLUMNS))
        (directory / name).write_bytes(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
    manifest = {"version": "v1", "created_at_utc": "2026-12-02T00:00:00+00:00",
                "items": {"total": 3, "dev": 1, "sealed": 2}, "sha256": hashes,
                "drafting": "Synthetic test rows.",
                "review": {"method": "Test review.", "owner_check_filled_by": "the test"},
                "owner_deleted_cells": 0, "owner_deleted_ids": [], "owner_relabelled": 0}
    (directory / benchmark.MANIFEST_NAME).write_text(json.dumps(manifest), encoding="utf-8")
    return directory


def test_the_sealed_half_is_refused_a_second_time(tmp_path):
    current = _router(tmp_path / "current", TINY * 2)
    candidate = _router(tmp_path / "V3", TINY * 2)
    bench = _bench(tmp_path)
    be.run_final(current, candidate, "V3", bench, tmp_path / "out", n_resamples=20)
    manifest = json.loads((bench / benchmark.MANIFEST_NAME).read_text(encoding="utf-8"))
    assert manifest["sealed_scored_at_utc"]
    with pytest.raises(SystemExit, match="already scored"):
        be.run_final(current, candidate, "V3", bench, tmp_path / "out2", n_resamples=20)
    assert not (tmp_path / "out2").exists()
