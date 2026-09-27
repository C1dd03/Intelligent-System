"""Tests for the evaluation code itself.

Covers `evaluate_models` (metric computation, confusion-matrix extraction,
the comparison artifacts) and `finalize_model` (the model-selection rule, the
abstention-threshold sweep and its knee rule).

Two kinds of test live here:

* Unit tests on small hand-computed examples. The expected values are worked
  out in comments next to the data so the arithmetic can be checked by eye.
* Consistency tests against the persisted artifacts (recorded predictions,
  comparison table, threshold curve, model metadata). These prove that every
  reported number is what the evaluation code produces from the recorded
  predictions -- nothing is typed in by hand. They skip, visibly, when an
  artifact is absent; they never pass silently.

Nothing here fits a model or measures skill. Measured performance lives in
reports/metrics/model_comparison.md.
"""

from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest
from sklearn.metrics import confusion_matrix

import config
import evaluate_models
import finalize_model

PREDICTIONS_ALL = config.MODELS_PRIMARY / "predictions__all.csv"
COMPARISON_CSV = config.REPORTS_METRICS / "model_comparison.csv"
COMPARISON_MD = config.REPORTS_METRICS / "model_comparison.md"
THRESHOLD_CURVE = config.REPORTS_METRICS / "confidence_threshold_curve.csv"
METADATA = config.MODELS_PRIMARY / "model_metadata.json"

METRIC_KEYS = {
    "accuracy",
    "precision_macro", "recall_macro", "f1_macro",
    "precision_weighted", "recall_weighted", "f1_weighted",
}


def _require(*paths):
    missing = [p.name for p in paths if not p.exists()]
    if missing:
        pytest.skip(f"persisted artifact(s) not present: {', '.join(missing)}")


# ---------------------------------------------------------------------------
# Metric computation
# ---------------------------------------------------------------------------

# Six predictions, three classes. Worked by hand:
#   class A: TP 2, FP 1, FN 1 -> precision 2/3, recall 2/3, F1 2/3
#   class B: TP 2, FP 1, FN 0 -> precision 2/3, recall 1,   F1 0.8
#   class C: TP 0, FP 0, FN 1 -> precision 0 (zero_division), recall 0, F1 0
#   support: A 3, B 2, C 1
Y_TRUE = ["A", "A", "A", "B", "B", "C"]
Y_PRED = ["A", "A", "B", "B", "B", "A"]


class TestComputeMetrics:
    def test_returns_exactly_the_seven_reported_metrics(self):
        assert set(evaluate_models.compute_metrics(Y_TRUE, Y_PRED)) == METRIC_KEYS

    def test_accuracy_is_the_fraction_of_correct_predictions(self):
        metrics = evaluate_models.compute_metrics(Y_TRUE, Y_PRED)
        assert metrics["accuracy"] == pytest.approx(4 / 6)

    def test_macro_averages_treat_every_class_equally(self):
        metrics = evaluate_models.compute_metrics(Y_TRUE, Y_PRED)
        assert metrics["precision_macro"] == pytest.approx((2 / 3 + 2 / 3 + 0) / 3)
        assert metrics["recall_macro"] == pytest.approx((2 / 3 + 1 + 0) / 3)
        assert metrics["f1_macro"] == pytest.approx((2 / 3 + 0.8 + 0) / 3)

    def test_weighted_averages_weight_each_class_by_its_support(self):
        metrics = evaluate_models.compute_metrics(Y_TRUE, Y_PRED)
        assert metrics["precision_weighted"] == pytest.approx(
            (3 * 2 / 3 + 2 * 2 / 3 + 1 * 0) / 6)
        assert metrics["recall_weighted"] == pytest.approx(
            (3 * 2 / 3 + 2 * 1 + 1 * 0) / 6)
        assert metrics["f1_weighted"] == pytest.approx(
            (3 * 2 / 3 + 2 * 0.8 + 1 * 0) / 6)

    def test_weighted_recall_always_equals_accuracy(self):
        rng = np.random.default_rng(config.SEED)
        y_true = rng.choice(list("ABCD"), size=200)
        y_pred = rng.choice(list("ABCD"), size=200)
        metrics = evaluate_models.compute_metrics(y_true, y_pred)
        assert metrics["recall_weighted"] == pytest.approx(metrics["accuracy"])

    def test_perfect_predictions_score_one_everywhere(self):
        metrics = evaluate_models.compute_metrics(Y_TRUE, Y_TRUE)
        assert all(v == pytest.approx(1.0) for v in metrics.values())

    def test_macro_f1_exposes_a_majority_class_predictor(self):
        """Why the project selects on macro-F1 rather than accuracy."""
        y_true = ["A"] * 9 + ["B"]
        y_pred = ["A"] * 10
        metrics = evaluate_models.compute_metrics(y_true, y_pred)
        # accuracy 0.9; F1(A) = 2 * 0.9 * 1 / (0.9 + 1) = 18/19; F1(B) = 0
        # -> macro-F1 = 9/19
        assert metrics["accuracy"] == pytest.approx(0.9)
        assert metrics["f1_macro"] == pytest.approx(9 / 19)
        assert metrics["f1_macro"] < 0.5 < metrics["accuracy"]

    def test_a_class_never_predicted_does_not_raise_or_produce_nan(self):
        # class C above is never predicted -> zero_division=0 must apply
        metrics = evaluate_models.compute_metrics(Y_TRUE, Y_PRED)
        assert all(np.isfinite(v) for v in metrics.values())

    def test_row_order_does_not_matter(self):
        order = np.random.default_rng(config.SEED).permutation(len(Y_TRUE))
        shuffled = evaluate_models.compute_metrics(
            [Y_TRUE[i] for i in order], [Y_PRED[i] for i in order])
        assert shuffled == pytest.approx(
            evaluate_models.compute_metrics(Y_TRUE, Y_PRED))

    def test_pandas_series_give_the_same_result_as_lists(self):
        """evaluate_models.main passes DataFrame columns, not lists."""
        from_series = evaluate_models.compute_metrics(
            pd.Series(Y_TRUE), pd.Series(Y_PRED))
        assert from_series == pytest.approx(
            evaluate_models.compute_metrics(Y_TRUE, Y_PRED))


# ---------------------------------------------------------------------------
# Confusion-matrix extraction
# ---------------------------------------------------------------------------

# Twelve predictions, three classes. Confusion matrix (rows = actual class):
#          predicted A  B  C
#   actual A         3  2  0     (5 rows)
#   actual B         0  3  1     (4 rows)
#   actual C         1  1  1     (3 rows)
CONF_TRUE = ["A"] * 5 + ["B"] * 4 + ["C"] * 3
CONF_PRED = ["A", "A", "A", "B", "B",
             "B", "B", "B", "C",
             "A", "B", "C"]
LABELS = ["A", "B", "C"]
COLUMNS = ["actual", "predicted", "count", "pct_of_actual_class"]


class TestTopConfusions:
    def test_only_non_zero_off_diagonal_cells_are_reported(self):
        table = evaluate_models.top_confusions(CONF_TRUE, CONF_PRED, LABELS)
        cells = set(zip(table["actual"], table["predicted"], table["count"]))
        assert cells == {("A", "B", 2), ("B", "C", 1), ("C", "A", 1), ("C", "B", 1)}

    def test_largest_error_mode_comes_first_and_limit_is_honoured(self):
        table = evaluate_models.top_confusions(CONF_TRUE, CONF_PRED, LABELS, limit=1)
        assert len(table) == 1
        assert tuple(table.iloc[0][["actual", "predicted", "count"]]) == ("A", "B", 2)

    def test_counts_are_sorted_descending(self):
        table = evaluate_models.top_confusions(CONF_TRUE, CONF_PRED, LABELS)
        assert list(table["count"]) == sorted(table["count"], reverse=True)

    def test_percentage_is_relative_to_the_actual_class(self):
        table = (evaluate_models.top_confusions(CONF_TRUE, CONF_PRED, LABELS)
                 .set_index(["actual", "predicted"]))
        assert table.loc[("A", "B"), "pct_of_actual_class"] == 40.0   # 2 of 5
        assert table.loc[("B", "C"), "pct_of_actual_class"] == 25.0   # 1 of 4
        assert table.loc[("C", "A"), "pct_of_actual_class"] == 33.3   # 1 of 3

    def test_counts_agree_with_sklearn_confusion_matrix(self):
        table = evaluate_models.top_confusions(CONF_TRUE, CONF_PRED, LABELS, limit=100)
        matrix = confusion_matrix(CONF_TRUE, CONF_PRED, labels=LABELS)
        for i, actual in enumerate(LABELS):
            off_diagonal = int(matrix[i].sum() - matrix[i, i])
            reported = int(table.loc[table["actual"] == actual, "count"].sum())
            assert reported == off_diagonal, actual

    def test_perfect_predictions_give_an_empty_table_with_the_columns(self):
        table = evaluate_models.top_confusions(CONF_TRUE, CONF_TRUE, LABELS)
        assert table.empty
        assert list(table.columns) == COLUMNS

    def test_label_order_does_not_change_the_content(self):
        forward = evaluate_models.top_confusions(CONF_TRUE, CONF_PRED, LABELS)
        reverse = evaluate_models.top_confusions(CONF_TRUE, CONF_PRED, LABELS[::-1])
        key = ["actual", "predicted"]
        pd.testing.assert_frame_equal(
            forward.sort_values(key).reset_index(drop=True),
            reverse.sort_values(key).reset_index(drop=True),
        )


class TestConfusionFigure:
    def test_plot_confusion_writes_a_png(self, tmp_path):
        path = tmp_path / "cm.png"
        evaluate_models.plot_confusion(CONF_TRUE, CONF_PRED, LABELS, "unit test", path)
        assert path.exists() and path.stat().st_size > 0
        assert path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"


class TestMarkdownTable:
    def test_header_separator_and_rows(self):
        frame = pd.DataFrame({"Model": ["x"], "F1": [0.5]})
        lines = evaluate_models.md_table(frame).splitlines()
        assert lines == ["| Model | F1 |", "| --- | --- |", "| x | 0.5 |"]

    def test_missing_values_render_empty(self):
        frame = pd.DataFrame({"a": [1.0, np.nan]})
        assert evaluate_models.md_table(frame).splitlines()[-1] == "|  |"


# ---------------------------------------------------------------------------
# The evaluation script end to end, on synthetic predictions
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def outputs(tmp_path_factory):
    """Run evaluate_models.main() once on a tiny synthetic predictions file in
    a temporary directory and return (metrics_dir, figures_dir).

    Module-scoped because the run draws four confusion-matrix figures (~2.5 s);
    the tests only read what it wrote. The patched paths are restored as soon
    as the run finishes, so nothing else sees them.
    """
    tmp_path = tmp_path_factory.mktemp("evaluation")
    rows = []

    def add(split, model, y_true, y_pred, fit_seconds):
        rows.extend(
            {"split": split, "model": model, "y_true": t, "y_pred": p,
             "fit_seconds": fit_seconds}
            for t, p in zip(y_true, y_pred)
        )

    add("standard", "m1", Y_TRUE, Y_TRUE, 1.5)                         # perfect
    add("standard", "m2", Y_TRUE, Y_PRED, 2.5)                         # worked example
    add("descriptor_disjoint", "m1", ["A"] * 9 + ["B"], ["A"] * 10, 1.5)  # majority guesser
    add("descriptor_disjoint", "m2", Y_TRUE, Y_TRUE, 2.5)              # perfect
    predictions = tmp_path / "predictions__all.csv"
    pd.DataFrame(rows).to_csv(predictions, index=False)

    metrics_dir, figures_dir = tmp_path / "metrics", tmp_path / "figures"
    patch = pytest.MonkeyPatch()
    patch.setattr(evaluate_models, "PREDICTIONS", predictions)
    patch.setattr(config, "REPORTS_METRICS", metrics_dir)
    patch.setattr(config, "REPORTS_FIGURES", figures_dir)
    try:
        assert evaluate_models.main() == 0
    finally:
        patch.undo()
    return metrics_dir, figures_dir


class TestEvaluationScript:
    """Reads the artifacts that evaluate_models.main() wrote for the synthetic
    predictions file (see the `outputs` fixture). Checks that the comparison
    artifacts are derived from the predictions file and nothing else."""

    def test_comparison_table_has_one_row_per_split_and_model(self, outputs):
        metrics_dir, _ = outputs
        table = pd.read_csv(metrics_dir / "model_comparison.csv")
        assert len(table) == 4
        assert set(zip(table["split"], table["model"])) == {
            ("standard", "m1"), ("standard", "m2"),
            ("descriptor_disjoint", "m1"), ("descriptor_disjoint", "m2"),
        }

    def test_table_values_are_the_computed_metrics_rounded_to_four_places(self, outputs):
        metrics_dir, _ = outputs
        table = (pd.read_csv(metrics_dir / "model_comparison.csv")
                 .set_index(["split", "model"]))
        row = table.loc[("standard", "m2")]
        for key, value in evaluate_models.compute_metrics(Y_TRUE, Y_PRED).items():
            assert row[key] == round(value, 4), key
        assert row["n_test"] == 6
        assert row["fit_seconds"] == 2.5
        assert table.loc[("standard", "m1"), "f1_macro"] == 1.0
        assert table.loc[("descriptor_disjoint", "m1"), "accuracy"] == 0.9
        assert table.loc[("descriptor_disjoint", "m1"), "f1_macro"] == round(9 / 19, 4)

    def test_generalisation_gap_is_split_a_minus_split_b(self, outputs):
        metrics_dir, _ = outputs
        markdown = (metrics_dir / "model_comparison.md").read_text(encoding="utf-8")
        assert "## Generalisation gap" in markdown
        assert "| Model | F1 macro (B) | F1 macro (A) | Gap (A - B) |" in markdown
        # m1: 9/19 = 0.4737 on B, 1.0 on A -> gap 0.5263
        assert "| m1 | 0.4737 | 1.0 | 0.5263 |" in markdown
        # m2: 1.0 on B, 0.4889 on A -> a negative gap is reported, not clipped
        assert "| m2 | 1.0 | 0.4889 | -0.5111 |" in markdown

    def test_a_report_and_a_figure_are_written_for_every_pair(self, outputs):
        metrics_dir, figures_dir = outputs
        for split in ("standard", "descriptor_disjoint"):
            for model in ("m1", "m2"):
                report = metrics_dir / f"classification_report__{split}__{model}.txt"
                figure = figures_dir / f"confusion_matrix__{split}__{model}.png"
                assert report.exists() and figure.exists(), (split, model)
                text = report.read_text(encoding="utf-8")
                assert f"Split : {evaluate_models.SPLIT_LABELS[split]}" in text

    def test_json_summary_lists_the_labels_and_all_results(self, outputs):
        metrics_dir, _ = outputs
        summary = json.loads(
            (metrics_dir / "model_comparison.json").read_text(encoding="utf-8"))
        assert summary["labels"] == ["A", "B", "C"]
        assert len(summary["results"]) == 4

    def test_missing_predictions_file_is_an_error_not_a_guess(self, tmp_path, monkeypatch):
        monkeypatch.setattr(evaluate_models, "PREDICTIONS", tmp_path / "absent.csv")
        assert evaluate_models.main() == 1


# ---------------------------------------------------------------------------
# The persisted comparison table must be derived from the recorded predictions
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def persisted():
    """The recorded predictions and the comparison table built from them.
    Loaded once per module: the predictions file has ~394k rows."""
    _require(PREDICTIONS_ALL, COMPARISON_CSV)
    return (pd.read_csv(PREDICTIONS_ALL),
            pd.read_csv(COMPARISON_CSV).set_index(["split", "model"]))


class TestPersistedComparisonTable:
    """The reported table must be exactly what compute_metrics gives on the
    recorded predictions. This is the guard against invented numbers."""

    def test_every_row_is_reproduced_from_the_recorded_predictions(self, persisted):
        predictions, table = persisted
        seen = set()
        for (split, model), group in predictions.groupby(["split", "model"]):
            row = table.loc[(split, model)]
            recomputed = evaluate_models.compute_metrics(group["y_true"], group["y_pred"])
            for key, value in recomputed.items():
                assert row[key] == pytest.approx(round(value, 4), abs=1e-9), \
                    (split, model, key)
            assert row["n_test"] == len(group)
            assert row["fit_seconds"] == float(group["fit_seconds"].iloc[0])
            seen.add((split, model))
        assert seen == set(table.index)

    def test_table_covers_all_four_models_on_both_splits(self, persisted):
        _, table = persisted
        assert set(table.index.get_level_values("split")) == set(config.SPLIT_NAMES)
        assert set(table.index.get_level_values("model")) == set(evaluate_models.MODEL_LABELS)
        assert len(table) == 8

    def test_a_classification_report_and_figure_exist_for_every_row(self, persisted):
        _, table = persisted
        for split, model in table.index:
            stem = f"{split}__{model}"
            assert (config.REPORTS_METRICS / f"classification_report__{stem}.txt").exists()
            assert (config.REPORTS_FIGURES / f"confusion_matrix__{stem}.png").exists()

    def test_documented_error_modes_are_reproduced_from_the_recorded_predictions(self, persisted):
        """Every row of every 'Dominant misclassification patterns' table in
        the report is what top_confusions returns for that split and model."""
        _require(COMPARISON_MD)
        predictions, _ = persisted
        markdown = COMPARISON_MD.read_text(encoding="utf-8")
        labels = sorted(predictions["y_true"].unique())
        for (split, model), group in predictions.groupby(["split", "model"]):
            table = evaluate_models.top_confusions(group["y_true"], group["y_pred"], labels)
            for i in range(len(table)):
                line = evaluate_models.md_table(table.iloc[[i]]).splitlines()[-1]
                assert line in markdown, (split, model, line)


# ---------------------------------------------------------------------------
# Model selection
# ---------------------------------------------------------------------------

def _comparison(rows):
    return pd.DataFrame(rows, columns=["split", "model", "accuracy", "f1_macro"])


# Split A favours "lr" on both metrics; split B accuracy favours "lr";
# split B macro-F1 favours "svm". Only the last of these may decide.
SYNTHETIC_COMPARISON = _comparison([
    ("standard",            "lr",  0.97, 0.97),
    ("standard",            "svm", 0.96, 0.96),
    ("standard",            "rf",  0.70, 0.70),
    ("descriptor_disjoint", "lr",  0.75, 0.78),
    ("descriptor_disjoint", "svm", 0.72, 0.81),
    ("descriptor_disjoint", "rf",  0.56, 0.68),
])


class TestModelSelection:
    def test_selection_rule_constants(self):
        assert finalize_model.SELECTION_SPLIT == "descriptor_disjoint"
        assert finalize_model.SELECTION_METRIC == "f1_macro"

    def test_winner_is_the_best_macro_f1_on_the_descriptor_disjoint_split(self):
        name, _ = finalize_model.select_model(SYNTHETIC_COMPARISON)
        assert name == "svm"

    def test_higher_accuracy_on_the_selection_split_does_not_win(self):
        split_b = SYNTHETIC_COMPARISON.query("split == 'descriptor_disjoint'")
        most_accurate = split_b.sort_values("accuracy").iloc[-1]["model"]
        name, _ = finalize_model.select_model(SYNTHETIC_COMPARISON)
        assert most_accurate == "lr"
        assert name != most_accurate

    def test_the_standard_split_does_not_influence_the_choice(self):
        split_a = SYNTHETIC_COMPARISON.query("split == 'standard'")
        assert split_a.sort_values("f1_macro").iloc[-1]["model"] == "lr"
        with_a, _ = finalize_model.select_model(SYNTHETIC_COMPARISON)
        without_a, _ = finalize_model.select_model(
            SYNTHETIC_COMPARISON.query("split != 'standard'"))
        assert with_a == without_a == "svm"

    def test_rationale_records_the_full_descending_ranking(self):
        _, rationale = finalize_model.select_model(SYNTHETIC_COMPARISON)
        assert [r["model"] for r in rationale["ranking"]] == ["svm", "lr", "rf"]
        scores = [r["f1_macro"] for r in rationale["ranking"]]
        assert scores == sorted(scores, reverse=True)
        assert rationale["selected_model"] == "svm"
        assert rationale["selection_split"] == "descriptor_disjoint"
        assert rationale["selection_metric"] == "f1_macro"
        assert rationale["score_on_selection_split"] == pytest.approx(0.81)
        assert rationale["accuracy_on_selection_split"] == pytest.approx(0.72)

    def test_rationale_reports_the_winner_on_the_standard_split_too(self):
        _, rationale = finalize_model.select_model(SYNTHETIC_COMPARISON)
        assert rationale["score_on_standard_split"] == pytest.approx(0.96)
        assert rationale["accuracy_on_standard_split"] == pytest.approx(0.96)

    def test_standard_split_figures_are_omitted_when_absent(self):
        _, rationale = finalize_model.select_model(
            SYNTHETIC_COMPARISON.query("split != 'standard'"))
        assert "score_on_standard_split" not in rationale
        assert "accuracy_on_standard_split" not in rationale

    def test_missing_selection_split_is_an_error(self):
        with pytest.raises(ValueError, match="descriptor_disjoint"):
            finalize_model.select_model(
                SYNTHETIC_COMPARISON.query("split == 'standard'"))

    def test_persisted_selection_matches_the_deployed_metadata(self):
        _require(COMPARISON_CSV, METADATA)
        metadata = json.loads(METADATA.read_text(encoding="utf-8"))
        name, rationale = finalize_model.select_model(pd.read_csv(COMPARISON_CSV))
        recorded = metadata["selection_rationale"]
        assert name == metadata["selected_model"]
        assert rationale["ranking"] == recorded["ranking"]
        for key in ("score_on_selection_split", "accuracy_on_selection_split",
                    "score_on_standard_split", "accuracy_on_standard_split"):
            assert rationale[key] == recorded[key], key


# ---------------------------------------------------------------------------
# Abstention threshold: the sweep and the knee rule
# ---------------------------------------------------------------------------

class _FixedProbabilityPipeline:
    """Stands in for a fitted pipeline: a fixed class list and a fixed
    probability matrix, so the threshold rule can be tested on its own.

    Each item is described by the confidence of its top class and whether that
    top class is the right answer. The confidence goes in column 0 and the
    remainder is shared equally over the other columns, so predict_proba's row
    maximum is exactly the confidence and the arg-max is always column 0.
    """

    def __init__(self, classes, confidences, correct):
        self.classes_ = np.asarray(classes)
        n_classes = len(classes)
        confidences = np.asarray(confidences, dtype=float)
        assert (confidences > 1 / n_classes).all(), "top class must be unambiguous"
        rest = (1 - confidences) / (n_classes - 1)
        self._proba = np.repeat(rest[:, None], n_classes, axis=1)
        self._proba[:, 0] = confidences
        self.y_val = np.where(np.asarray(correct, dtype=bool),
                              self.classes_[0], self.classes_[1])
        self.x_val = np.arange(len(confidences))

    def predict_proba(self, x):
        assert len(x) == len(self._proba)
        return self._proba


def _items(*bands):
    """bands: (confidence, n_items, n_correct) -> (confidences, correct flags)."""
    confidences, correct = [], []
    for confidence, n_items, n_correct in bands:
        confidences += [confidence] * n_items
        correct += [True] * n_correct + [False] * (n_items - n_correct)
    return confidences, correct


CLASSES = ["A", "B", "C", "D"]
THRESHOLDS = [round(0.05 * i, 2) for i in range(20)]


class TestThresholdCurve:
    @pytest.fixture
    def swept(self):
        # 10 items: 4 at 0.30 (2 right), 4 at 0.60 (3 right), 2 at 0.90 (both right)
        confidences, correct = _items((0.30, 4, 2), (0.60, 4, 3), (0.90, 2, 2))
        pipe = _FixedProbabilityPipeline(CLASSES, confidences, correct)
        return finalize_model.tune_threshold(pipe, pipe.x_val, pipe.y_val,
                                             target_accuracy=0.8)

    def test_curve_sweeps_twenty_thresholds_from_0_to_0_95(self, swept):
        _, curve = swept
        assert list(curve["threshold"]) == THRESHOLDS

    def test_answered_and_referred_partition_the_validation_set(self, swept):
        _, curve = swept
        assert (curve["n_answered"] + curve["n_referred"] == 10).all()
        assert (curve["coverage"] == (curve["n_answered"] / 10).round(4)).all()

    def test_coverage_never_rises_as_the_threshold_rises(self, swept):
        _, curve = swept
        assert (curve["coverage"].diff().dropna() <= 0).all()

    def test_accuracy_on_answered_is_computed_per_band(self, swept):
        _, curve = swept
        by_threshold = curve.set_index("threshold")
        accuracy = by_threshold["accuracy_on_answered"]
        assert accuracy[0.0] == 0.7                # all 10 answered, 7 right
        assert accuracy[0.30] == 0.7               # confidence 0.30 >= 0.30: still answered
        assert accuracy[0.35] == round(5 / 6, 4)   # only the 0.60 and 0.90 items
        assert accuracy[0.65] == 1.0               # only the two 0.90 items
        assert by_threshold.loc[0.95, "n_answered"] == 0
        assert pd.isna(accuracy[0.95])             # nothing answered -> no accuracy, not 0


class TestThresholdRule:
    def test_target_met_takes_the_lowest_threshold_that_reaches_it(self):
        confidences, correct = _items((0.30, 4, 2), (0.60, 4, 3), (0.90, 2, 2))
        pipe = _FixedProbabilityPipeline(CLASSES, confidences, correct)

        def chosen(target):
            return finalize_model.tune_threshold(pipe, pipe.x_val, pipe.y_val, target)[0]

        assert chosen(0.70) == 0.0    # met with no abstention at all
        assert chosen(0.80) == 0.35   # first band with 5/6 = 0.8333
        assert chosen(1.00) == 0.65   # first band where only the two sure items remain

    def test_knee_tolerance_is_one_percentage_point(self):
        assert finalize_model.KNEE_TOLERANCE == 0.01

    def test_target_unreachable_takes_the_knee_not_the_peak(self):
        """Within KNEE_TOLERANCE of the best accuracy, prefer coverage."""
        # 1,000 items:
        #   confidence 0.50   200 items  150 right
        #   confidence 0.70   700 items  626 right
        #   confidence 0.90   100 items   90 right
        # thresholds <= 0.50 : 1000 answered, 866 right -> 0.866   coverage 1.0
        # 0.55 .. 0.70       :  800 answered, 716 right -> 0.895   coverage 0.8
        # 0.75 .. 0.90       :  100 answered,  90 right -> 0.900   coverage 0.1  <- peak
        confidences, correct = _items((0.50, 200, 150), (0.70, 700, 626), (0.90, 100, 90))
        pipe = _FixedProbabilityPipeline(CLASSES, confidences, correct)
        chosen, curve = finalize_model.tune_threshold(pipe, pipe.x_val, pipe.y_val,
                                                      target_accuracy=0.95)
        by_threshold = curve.set_index("threshold")
        accuracy = by_threshold["accuracy_on_answered"]
        assert accuracy.max() == 0.9
        assert accuracy.idxmax() == 0.75                    # the peak ...
        assert chosen == 0.55                               # ... is not what is chosen
        assert accuracy[chosen] == 0.895
        assert by_threshold.loc[chosen, "coverage"] == 0.8
        # the 0.866 band is more than KNEE_TOLERANCE below the peak, so its
        # higher coverage does not win
        assert 0.9 - accuracy[0.5] > finalize_model.KNEE_TOLERANCE

    def test_a_wider_tolerance_moves_the_knee_towards_coverage(self, monkeypatch):
        """Same curve as above: with a 5-point tolerance the 0.866 band
        qualifies and wins on coverage."""
        confidences, correct = _items((0.50, 200, 150), (0.70, 700, 626), (0.90, 100, 90))
        pipe = _FixedProbabilityPipeline(CLASSES, confidences, correct)
        monkeypatch.setattr(finalize_model, "KNEE_TOLERANCE", 0.05)
        chosen, _ = finalize_model.tune_threshold(pipe, pipe.x_val, pipe.y_val,
                                                  target_accuracy=0.95)
        assert chosen == 0.0


class TestPersistedThreshold:
    """The persisted threshold curve and the deployed threshold must be what
    tune_threshold produces.

    The curve is reconstructed into an equivalent set of (confidence, correct)
    items: the number of items whose confidence lies in [t_i, t_i+1) is
    n_answered_i - n_answered_i+1, and the number of those that are correct is
    round(accuracy_i * n_answered_i) - round(accuracy_i+1 * n_answered_i+1).
    That lets the real function run without a model, and the curve it produces
    must match the persisted one row for row.
    """

    def test_deployed_threshold_is_reproduced_from_the_persisted_curve(self):
        _require(THRESHOLD_CURVE, METADATA)
        curve = (pd.read_csv(THRESHOLD_CURVE)
                 .sort_values("threshold").reset_index(drop=True))
        metadata = json.loads(METADATA.read_text(encoding="utf-8"))

        answered = curve["n_answered"].tolist() + [0]
        correct = [int(round(a * n)) if n else 0
                   for a, n in zip(curve["accuracy_on_answered"].fillna(0),
                                   curve["n_answered"])] + [0]
        bands = []
        for i, threshold in enumerate(curve["threshold"]):
            n_band = answered[i] - answered[i + 1]
            n_correct = correct[i] - correct[i + 1]
            assert 0 <= n_correct <= n_band, "persisted curve is not internally consistent"
            if n_band:
                bands.append((threshold + 0.001, n_band, n_correct))  # inside the band
        confidences, flags = _items(*bands)
        assert len(confidences) == int(curve.loc[0, "n_answered"])

        pipe = _FixedProbabilityPipeline(metadata["categories"], confidences, flags)
        chosen, rebuilt = finalize_model.tune_threshold(
            pipe, pipe.x_val, pipe.y_val, metadata["threshold_target_accuracy"])

        pd.testing.assert_frame_equal(rebuilt, curve, check_dtype=False)
        assert chosen == metadata["low_confidence_threshold"]
