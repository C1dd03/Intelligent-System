"""Tests for the group bootstrap (src/bootstrap_ci.py).

The point of a group bootstrap is that whole groups move together, so the
unit tests check exactly that on tiny synthetic data: rows are partitioned
into groups, a replicate holds every row of each drawn group as many times as
it was drawn, and every model is scored on the same replicate. A consistency
test checks the persisted intervals, if present, against the comparison
table. Nothing here fits a model.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

import bootstrap_ci
import config
import evaluate_models


class TestGroupRows:
    def test_every_row_belongs_to_exactly_one_group(self):
        rows = bootstrap_ci.group_rows(pd.Series(["a", "b", "a", "c", "b", "a"]))
        assert sorted(np.concatenate(rows).tolist()) == list(range(6))

    def test_groups_keep_first_appearance_order_and_their_rows(self):
        rows = bootstrap_ci.group_rows(pd.Series(["a", "b", "a", "c", "b", "a"]))
        assert [r.tolist() for r in rows] == [[0, 2, 5], [1, 4], [3]]


class TestReplicate:
    def test_a_replicate_holds_whole_groups_with_multiplicity(self):
        rows = bootstrap_ci.group_rows(pd.Series(list("aabccc")))
        idx = bootstrap_ci.replicate_rows(rows, np.array([2, 0, 2]))
        # group c (rows 3,4,5) twice, group a (rows 0,1) once, group b never
        assert sorted(idx.tolist()) == [0, 1, 3, 3, 4, 4, 5, 5]

    def test_draws_are_reproducible_from_the_project_seed(self):
        first = bootstrap_ci.draw_groups(np.random.default_rng(config.SEED), 5, 10)
        second = bootstrap_ci.draw_groups(np.random.default_rng(config.SEED), 5, 10)
        assert first.shape == (10, 5)
        assert (first == second).all()
        assert first.min() >= 0 and first.max() < 5


# Eight rows in four groups of two; the second model is deliberately worse.
Y_TRUE = np.array([0, 0, 1, 1, 2, 2, 0, 1])
GOOD = np.array([0, 0, 1, 1, 2, 2, 0, 1])
WORSE = np.array([0, 1, 1, 1, 2, 0, 0, 1])
GROUPS = pd.Series(list("aabbccdd"))


class TestBootstrapSplit:
    def test_every_model_is_scored_on_the_same_replicate(self):
        aligned = {"m1": (Y_TRUE, WORSE), "m2": (Y_TRUE, WORSE.copy())}
        rows = bootstrap_ci.group_rows(GROUPS)
        draws = bootstrap_ci.draw_groups(np.random.default_rng(0), len(rows), 25)
        stats = bootstrap_ci.bootstrap_split(aligned, rows, draws)
        for metric in bootstrap_ci.METRICS:
            assert len(stats["m1"][metric]) == 25
            assert (stats["m1"][metric] == stats["m2"][metric]).all()

    def test_replicate_scores_are_compute_metrics_on_the_replicate(self):
        aligned = {"m": (Y_TRUE, WORSE)}
        rows = bootstrap_ci.group_rows(GROUPS)
        draws = bootstrap_ci.draw_groups(np.random.default_rng(1), len(rows), 10)
        stats = bootstrap_ci.bootstrap_split(aligned, rows, draws)
        idx = bootstrap_ci.replicate_rows(rows, draws[3])
        expected = evaluate_models.compute_metrics(Y_TRUE[idx], WORSE[idx])
        assert stats["m"]["accuracy"][3] == expected["accuracy"]
        assert stats["m"]["f1_macro"][3] == expected["f1_macro"]

    def test_a_perfect_model_has_a_degenerate_interval_at_one(self):
        aligned = {"m": (Y_TRUE, GOOD)}
        rows = bootstrap_ci.group_rows(GROUPS)
        draws = bootstrap_ci.draw_groups(np.random.default_rng(2), len(rows), 50)
        stats = bootstrap_ci.bootstrap_split(aligned, rows, draws)
        assert bootstrap_ci.percentile_interval(stats["m"]["accuracy"]) == (1.0, 1.0)
        assert bootstrap_ci.percentile_interval(stats["m"]["f1_macro"]) == (1.0, 1.0)

    def test_paired_difference_is_taken_replicate_by_replicate(self):
        aligned = {"good": (Y_TRUE, GOOD), "worse": (Y_TRUE, WORSE)}
        rows = bootstrap_ci.group_rows(GROUPS)
        draws = bootstrap_ci.draw_groups(np.random.default_rng(3), len(rows), 50)
        stats = bootstrap_ci.bootstrap_split(aligned, rows, draws)
        diff = stats["good"]["f1_macro"] - stats["worse"]["f1_macro"]
        assert (diff >= 0).all()          # the perfect model never scores lower
        assert diff.max() > 0             # and is strictly better on some replicates


class TestPercentileInterval:
    def test_bounds_are_the_2_5th_and_97_5th_percentiles(self):
        values = np.arange(1, 1001) / 1000
        low, high = bootstrap_ci.percentile_interval(values)
        assert low == pytest.approx(np.percentile(values, 2.5))
        assert high == pytest.approx(np.percentile(values, 97.5))
        assert low < high

    def test_level_is_95_percent_by_default(self):
        assert bootstrap_ci.CONFIDENCE_LEVEL == 0.95


class TestAlignment:
    @pytest.fixture
    def recorded(self, tmp_path, monkeypatch):
        monkeypatch.setattr(config, "MODELS_PRIMARY", tmp_path)
        pd.DataFrame({
            "split": ["x"] * 3, "model": ["m"] * 3,
            "y_true": ["A", "B", "B"], "y_pred": ["A", "B", "A"],
        }).to_csv(tmp_path / "predictions__x.csv", index=False)

    def test_recorded_predictions_that_do_not_match_the_split_raise(self, recorded):
        test = pd.DataFrame({"category": ["A", "A", "B"]})
        with pytest.raises(AssertionError, match="does not match"):
            bootstrap_ci.align_predictions("x", test)

    def test_aligned_predictions_are_encoded_one_to_one(self, recorded):
        test = pd.DataFrame({"category": ["A", "B", "B"]})
        categories, aligned = bootstrap_ci.align_predictions("x", test)
        y_true, y_pred = aligned["m"]
        assert categories == ["A", "B"]
        assert y_true.tolist() == [0, 1, 1]
        assert y_pred.tolist() == [0, 1, 0]
        assert evaluate_models.compute_metrics(y_true, y_pred) == pytest.approx(
            evaluate_models.compute_metrics(["A", "B", "B"], ["A", "B", "A"]))


class TestPersistedIntervals:
    def test_persisted_point_estimates_are_the_reported_numbers(self):
        if not (bootstrap_ci.OUT_CSV.exists() and bootstrap_ci.COMPARISON.exists()):
            pytest.skip("bootstrap_ci.csv or model_comparison.csv not present")
        intervals = pd.read_csv(bootstrap_ci.OUT_CSV)
        table = pd.read_csv(bootstrap_ci.COMPARISON).set_index(["split", "model"])
        assert len(intervals) == 2 * 4 * len(bootstrap_ci.METRICS)
        for row in intervals.itertuples():
            assert row.point_estimate == table.loc[(row.split, row.model), row.metric]
            assert row.ci_low <= row.ci_high
            assert row.n_resamples == bootstrap_ci.N_RESAMPLES
            assert row.group_unit == bootstrap_ci.SPLITS[row.split][1]
