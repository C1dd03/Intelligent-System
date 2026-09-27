"""Tests for the location ablation (src/location_ablation.py).

Synthetic checks: the partition fingerprint is deterministic and
seed-specific; a descriptor-only pipeline is fitted on text without the
location field (its vocabulary holds no location-only token); per-class and
pair extraction are correct; paired differences are taken fold by fold.
Persisted checks (skipped if artifacts are absent): the 25 partitions are
exactly Phase 8's (fold sizes, group counts and the baseline scores match
`repeated_cv__runs.csv`), the runs are complete, and the deployed pipeline
predates the analysis. Nothing here fits on project data.
"""

from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest
from sklearn.feature_extraction.text import TfidfVectorizer

import config
import error_analysis
import location_ablation
import location_sensitivity
import repeated_cv
import train_models


class TestFingerprint:
    def test_fingerprint_is_deterministic_and_seed_specific(self):
        a = location_ablation.partition_fingerprint(np.array([0, 1, 2, 0, 1]))
        b = location_ablation.partition_fingerprint(np.array([0, 1, 2, 0, 1]))
        c = location_ablation.partition_fingerprint(np.array([1, 1, 2, 0, 1]))
        assert a == b and a != c and len(a) == 16


@pytest.fixture
def attributor(tmp_path):
    raw = pd.DataFrame({
        "descriptor": ["Pothole", "Loud Music/Party", "Rat Sighting", "Trash"],
        "descriptor_2": ["N/A", None, None, "Litter"],
        "location_type": ["Street", "Residential Building", "Restaurant", "Sidewalk"],
    })
    raw.to_csv(tmp_path / "raw.csv", index=False)
    return error_analysis.FieldAttributor(TfidfVectorizer(**config.TFIDF_PARAMS), tmp_path / "raw.csv")


class TestDescriptorOnlyFit:
    def test_vocabulary_fitted_on_stripped_text_has_no_location_only_token(self, attributor):
        texts = pd.Series(["pothole street", "loud music party residential building",
                           "rat sighting restaurant", "trash litter sidewalk"] * 2)
        labels = pd.Series(["Road Infrastructure", "Noise & Disturbance", "Public Health & Pests", "Waste & Sanitation"] * 2)
        stripped, stats = location_sensitivity.strip_location(texts, attributor)
        assert stats["untraced_kept_as_is"] == 0
        pipeline = train_models.make_pipeline(train_models.build_models()["logistic_regression"])
        pipeline.fit(stripped, labels)
        vocabulary = set(pipeline.named_steps["tfidf"].vocabulary_)
        assert not vocabulary & {"street", "residential", "building", "restaurant", "sidewalk"}
        assert {"pothole", "loud", "rat", "trash"} <= vocabulary
        assert location_ablation.rows_without_feature(pipeline, pd.Series(["park", "pothole"])) == 1


class TestExtraction:
    def test_per_class_and_pairs(self):
        y_true = ["A", "A", "B", "B", "C"]
        y_pred = ["A", "B", "B", "B", "A"]
        classes = location_ablation.per_class_rows(y_true, y_pred, ["A", "B", "C"], {"k": 1})
        by = {c["class"]: c for c in classes}
        assert by["A"]["recall"] == 0.5 and by["A"]["precision"] == 0.5 and by["B"]["recall"] == 1.0
        assert by["C"]["support"] == 1 and by["C"]["recall"] == 0.0
        pairs = location_ablation.pair_rows(y_true, y_pred, ["A", "B", "C"], {"k": 1})
        assert {(p["actual"], p["predicted"], p["rows"], p["actual_rows"]) for p in pairs} == {("A", "B", 1, 2), ("C", "A", 1, 1)}

    def test_paired_difference_is_per_fold(self):
        runs = pd.DataFrame([
            {"seed": 1, "fold": 0, "model": "m", "variant": "baseline", "accuracy": 0.7},
            {"seed": 1, "fold": 0, "model": "m", "variant": "descriptor_only", "accuracy": 0.6},
            {"seed": 1, "fold": 1, "model": "m", "variant": "baseline", "accuracy": 0.5},
            {"seed": 1, "fold": 1, "model": "m", "variant": "descriptor_only", "accuracy": 0.8},
        ])
        d = location_ablation.paired_by_fold(runs, "accuracy", "m")
        assert d.tolist() == pytest.approx([-0.1, 0.3])


@pytest.fixture(scope="module")
def artifacts():
    """The persisted ablation runs, summary JSON and the Phase-8 runs they
    must match. Loaded once per module."""
    if not (location_ablation.OUT_RUNS.exists() and location_ablation.OUT_JSON.exists()
            and location_ablation.PHASE8_RUNS.exists() and config.NYC_CLEAN_CSV.exists()):
        pytest.skip("location_ablation or repeated_cv artifacts not present")
    return (pd.read_csv(location_ablation.OUT_RUNS),
            json.loads(location_ablation.OUT_JSON.read_text(encoding="utf-8")),
            pd.read_csv(location_ablation.PHASE8_RUNS))


class TestPersisted:
    def test_runs_are_complete(self, artifacts):
        runs, recorded, _ = artifacts
        assert recorded["complete"] is True
        assert len(runs) == len(repeated_cv.SEEDS) * repeated_cv.N_FOLDS * 2 * 2
        assert runs.groupby(["seed", "fold", "model"])["variant"].nunique().eq(2).all()

    def test_partitions_are_exactly_phase8(self, artifacts):
        runs, recorded, phase8 = artifacts
        base = runs[runs["variant"] == "baseline"].set_index(["seed", "fold", "model"])
        ref = phase8.set_index(["seed", "fold", "model"])
        for key in base.index:
            for column in ("n_train", "n_test", "train_groups", "test_groups"):
                assert base.loc[key, column] == ref.loc[key, column], (key, column)
            assert base.loc[key, "accuracy"] == ref.loc[key, "accuracy"], key
            assert base.loc[key, "f1_macro"] == ref.loc[key, "f1_macro"], key
        assert base["matches_phase8"].astype(bool).all()
        assert recorded["baseline_matches_phase8"]["matched"] == recorded["baseline_matches_phase8"]["checked"] == len(base)

    def test_fingerprints_reproduce_from_the_assignment_function(self, artifacts):
        runs, recorded, _ = artifacts
        frame = error_analysis.load_prepared_frame()
        for seed in repeated_cv.SEEDS:
            expected = location_ablation.partition_fingerprint(repeated_cv.assign_folds(frame, seed))
            assert recorded["partition_fingerprints"][str(seed)] == expected
            assert (runs.loc[runs["seed"] == seed, "partition_fingerprint"] == expected).all()

    def test_deployed_pipeline_predates_the_analysis(self, artifacts):
        _, recorded, _ = artifacts
        deployed = config.MODELS_PRIMARY / "complaint_pipeline.joblib"
        if not deployed.exists():
            pytest.skip("deployed pipeline not present")
        assert recorded["deployed_model_touched"] is False
        assert deployed.stat().st_mtime < pd.Timestamp(recorded["created_at_utc"]).timestamp()
