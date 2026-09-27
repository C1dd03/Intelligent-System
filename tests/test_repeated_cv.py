"""Tests for the repeated grouped cross-validation (src/repeated_cv.py).

Synthetic checks: the seeded fold assignment keeps every descriptor group in
one fold, covers every row, differs between seeds, repeats for the same seed,
and keeps every category in every training fold; first-place counts and the
paired difference are computed correctly. Persisted checks (skipped if the
artifacts are absent): 100 runs, one per seed x fold x model, no overlap
possible, summary equals a recomputation. Nothing here fits on project data.
"""

from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

import config
import repeated_cv


def _frame(n_groups: int = 40, seed: int = 0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    categories = ["A", "B", "C"]
    for g in range(n_groups):
        # category C is rare: only three groups, like Graffiti & Vandalism
        category = "C" if g < 3 else categories[g % 2]
        for _ in range(int(rng.integers(1, 30))):
            rows.append({"descriptor_group": f"g{g}", "category": category,
                         "complaint_text": f"text of g{g}"})
    return pd.DataFrame(rows)


class TestFoldAssignment:
    def test_groups_are_never_split_and_every_row_is_assigned(self):
        frame = _frame()
        folds = repeated_cv.assign_folds(frame, seed=1)
        assert len(folds) == len(frame) and set(folds) <= set(range(repeated_cv.N_FOLDS))
        assert (frame.assign(fold=folds).groupby("descriptor_group")["fold"].nunique() == 1).all()

    def test_same_seed_repeats_and_different_seeds_differ(self):
        frame = _frame()
        a, b, c = (repeated_cv.assign_folds(frame, s) for s in (7, 7, 8))
        assert (a == b).all()
        assert (a != c).any()

    def test_every_category_is_present_in_every_training_fold(self):
        frame = _frame()
        for seed in range(6):
            folds = repeated_cv.assign_folds(frame, seed)
            for k in range(repeated_cv.N_FOLDS):
                assert frame.loc[folds != k, "category"].nunique() == 3, (seed, k)

    def test_folds_are_balanced_in_rows(self):
        frame = _frame(n_groups=200)
        folds = repeated_cv.assign_folds(frame, seed=3)
        sizes = pd.Series(folds).value_counts()
        assert sizes.max() - sizes.min() <= 30     # at most one group's worth of imbalance


def _runs() -> pd.DataFrame:
    rows = []
    for seed in (1, 2):
        for fold in range(2):
            rows += [
                {"seed": seed, "fold": fold, "model": "linear_svm", "accuracy": 0.70, "f1_macro": 0.80 + 0.01 * fold, "fit_seconds": 1},
                {"seed": seed, "fold": fold, "model": "logistic_regression", "accuracy": 0.72, "f1_macro": 0.78, "fit_seconds": 1},
                {"seed": seed, "fold": fold, "model": "random_forest", "accuracy": 0.55, "f1_macro": 0.68, "fit_seconds": 1},
                {"seed": seed, "fold": fold, "model": "decision_tree", "accuracy": 0.50, "f1_macro": 0.58, "fit_seconds": 1},
            ]
    return pd.DataFrame(rows)


class TestAggregation:
    def test_first_place_counts_and_mean_rank(self):
        runs = _runs()
        f1 = repeated_cv.first_place_counts(runs, "f1_macro")
        acc = repeated_cv.first_place_counts(runs, "accuracy")
        assert f1["linear_svm"] == 4 and f1["logistic_regression"] == 0
        assert acc["logistic_regression"] == 4 and acc["linear_svm"] == 0
        ranks = repeated_cv.mean_rank(runs, "f1_macro")
        assert ranks["linear_svm"] == 1 and ranks["logistic_regression"] == 2 and ranks["decision_tree"] == 4

    def test_ties_count_for_every_tied_model(self):
        runs = _runs()
        runs.loc[runs["model"] == "logistic_regression", "f1_macro"] = runs.loc[runs["model"] == "linear_svm", "f1_macro"].to_numpy()
        f1 = repeated_cv.first_place_counts(runs, "f1_macro")
        assert f1["linear_svm"] == 4 and f1["logistic_regression"] == 4

    def test_summary_means_and_sd(self):
        table = repeated_cv.summarise(_runs()).set_index("model")
        assert table.loc["linear_svm", "f1_macro_mean"] == pytest.approx(0.805)
        assert table.loc["linear_svm", "f1_macro_sd"] == pytest.approx(np.std([0.80, 0.81, 0.80, 0.81], ddof=1), abs=1e-4)
        assert table.loc["linear_svm", "runs"] == 4

    def test_paired_difference_uses_the_same_fold(self):
        pair = repeated_cv.paired(_runs(), "linear_svm", "logistic_regression")
        assert pair["runs"] == 4
        assert pair["accuracy"]["mean"] == pytest.approx(-0.02)
        assert pair["f1_macro"]["runs_first_higher"] == 4 and pair["accuracy"]["runs_second_higher"] == 4


class TestPersisted:
    def test_runs_artifact_is_complete_and_summary_matches(self):
        if not (repeated_cv.OUT_RUNS.exists() and repeated_cv.OUT_SUMMARY.exists() and repeated_cv.OUT_JSON.exists()):
            pytest.skip("repeated_cv artifacts not present")
        runs = pd.read_csv(repeated_cv.OUT_RUNS)
        assert len(runs) == len(repeated_cv.SEEDS) * repeated_cv.N_FOLDS * len(repeated_cv.MODELS)
        assert runs.groupby(["seed", "fold"])["model"].nunique().eq(len(repeated_cv.MODELS)).all()
        assert (runs["categories_in_train"] == 10).all()
        assert (runs["n_train"] + runs["n_test"] == 203000).all()
        assert (runs["train_groups"] + runs["test_groups"] == 440).all()
        summary = pd.read_csv(repeated_cv.OUT_SUMMARY).set_index("model")
        recomputed = repeated_cv.summarise(runs).set_index("model")
        for model in repeated_cv.MODELS:
            for column in ("accuracy_mean", "f1_macro_mean", "f1_macro_first_places", "accuracy_first_places"):
                assert summary.loc[model, column] == recomputed.loc[model, column], (model, column)
        assert summary["f1_macro_first_places"].sum() >= 25
        recorded = json.loads(repeated_cv.OUT_JSON.read_text(encoding="utf-8"))
        assert recorded["complete"] is True
        assert recorded["design"]["model_random_state"] == config.SEED

    def test_deployed_pipeline_is_not_written_by_the_analysis(self):
        if not repeated_cv.OUT_JSON.exists():
            pytest.skip("repeated_cv artifacts not present")
        deployed = config.MODELS_PRIMARY / "complaint_pipeline.joblib"
        if not deployed.exists():
            pytest.skip("deployed pipeline not present")
        recorded = json.loads(repeated_cv.OUT_JSON.read_text(encoding="utf-8"))
        assert deployed.stat().st_mtime < pd.Timestamp(recorded["created_at_utc"]).timestamp()
