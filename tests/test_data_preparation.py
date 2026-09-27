"""Tests for the raw -> modelling dataset pipeline.

Covers the data-quality cases the brief requires: missing text, duplicate
records, invalid categories, and an empty dataset.
"""

from __future__ import annotations

import pandas as pd
import pytest

import config
import data_preparation
import preprocessing


class TestAssignCategories:
    def test_maps_known_types(self, raw_frame):
        stats = {}
        result = data_preparation.assign_categories(raw_frame, stats)

        assert set(result["category"]) <= set(
            __import__("category_mapping").CATEGORIES
        )
        assert "Road Infrastructure" in set(result["category"])

    def test_drops_excluded_and_unmapped_types(self, raw_frame):
        stats = {}
        result = data_preparation.assign_categories(raw_frame, stats)

        kept_types = set(result["complaint_type"])
        assert "Panhandling" not in kept_types          # excluded by design
        assert "Totally Invented Type" not in kept_types  # unmapped

    def test_reports_unmapped_types_rather_than_hiding_them(self, raw_frame):
        """An unmapped type must be surfaced, not silently dropped."""
        stats = {}
        data_preparation.assign_categories(raw_frame, stats)

        assert "Totally Invented Type" in stats["unmapped_types"]
        assert "Panhandling" in stats["excluded_types"]
        assert "Panhandling" not in stats["unmapped_types"]

    def test_empty_frame_does_not_crash(self):
        empty = pd.DataFrame(columns=[
            "unique_key", "complaint_type", "descriptor",
            "descriptor_2", "location_type", "agency", "agency_name",
        ])
        result = data_preparation.assign_categories(empty, {})

        assert len(result) == 0


class TestBuildText:
    def test_creates_complaint_text(self, raw_frame):
        frame = data_preparation.assign_categories(raw_frame, {})
        result = data_preparation.build_text(frame, {})

        assert "complaint_text" in result.columns
        assert (result["complaint_text"].str.len() > 0).all()

    def test_drops_rows_whose_text_is_all_sentinels(self, raw_frame):
        """The Sewer row has N/A, (blank), Unspecified -- nothing usable."""
        frame = data_preparation.assign_categories(raw_frame, {})
        stats = {}
        result = data_preparation.build_text(frame, stats)

        assert stats["rows_dropped_empty_text"] >= 1
        assert "Sewer" not in set(result["complaint_type"])

    def test_text_excludes_the_label_and_agency(self, raw_frame):
        """complaint_text must not contain the label or the responding agency."""
        frame = data_preparation.assign_categories(raw_frame, {})
        result = data_preparation.build_text(frame, {})

        for _, row in result.iterrows():
            text = row["complaint_text"]
            # The agency acronym would be a near-perfect predictor.
            assert row["agency"].lower() not in text.split()
            # The category label itself must never appear verbatim.
            assert row["category"].lower() not in text

    def test_rebuild_is_deterministic(self, raw_frame):
        frame = data_preparation.assign_categories(raw_frame, {})
        first = data_preparation.build_text(frame, {})
        second = data_preparation.build_text(frame, {})

        assert first["complaint_text"].tolist() == second["complaint_text"].tolist()


class TestMeasureDuplication:
    """Duplicates are measured and kept, not dropped.

    Global deduplication was rejected on measurement (it left ~1,481 rows with
    the smallest category at ~10). The no-duplicates-across-the-split
    guarantee now lives in train_models.verify_split -- tested in
    test_ml_pipeline.py -- so these tests check the measuring, not dropping.
    """

    @pytest.fixture
    def measured(self, raw_frame):
        frame = data_preparation.assign_categories(raw_frame, {})
        frame = data_preparation.build_text(frame, {})
        stats = {}
        result = data_preparation.measure_duplication(frame, stats)
        return frame, result, stats

    def test_rows_are_kept_not_dropped(self, measured):
        frame, result, stats = measured

        # Keys 1-4 survive (5: all-sentinel text, 6: excluded, 7: unmapped);
        # rows 1 and 4 are identical Pothole/Street records and BOTH remain.
        assert len(result) == len(frame) == 4
        assert result.duplicated(subset=["complaint_text", "category"]).any()

        for key in ("total_rows", "unique_complaint_texts",
                    "unique_text_category_pairs", "mean_repetitions_per_text",
                    "ambiguous_texts"):
            assert key in stats, f"stats missing {key}"

    def test_records_frequency_per_phrasing(self, measured):
        _, result, _ = measured

        pothole = result[result["complaint_text"].str.contains("pothole")]
        assert len(pothole) == 2
        # Every occurrence carries the phrasing's total frequency.
        assert (pothole["source_row_count"] == 2).all()

        light = result[result["complaint_text"].str.contains("street light")]
        assert len(light) == 1
        assert int(light.iloc[0]["source_row_count"]) == 1

    def test_counts_unique_phrasings(self, measured):
        _, result, stats = measured

        assert stats["total_rows"] == 4
        assert stats["unique_complaint_texts"] == 3
        assert stats["unique_complaint_texts"] == result["complaint_text"].nunique()
        assert stats["unique_text_category_pairs"] == 3
        # No phrasing in the fixture maps to more than one category.
        assert stats["ambiguous_texts"] == 0
        assert stats["mean_repetitions_per_text"] == pytest.approx(4 / 3, abs=0.05)


class TestBalanceCategories:
    def test_drops_categories_below_the_minimum(self, monkeypatch, training_frame):
        monkeypatch.setattr(config, "MIN_ROWS_PER_CATEGORY", 5)
        monkeypatch.setattr(config, "MAX_ROWS_PER_CATEGORY", 1000)

        # Each category has 4 rows, so all fall below a minimum of 5.
        result = data_preparation.balance_categories(training_frame, {})

        assert len(result) == 0

    def test_caps_oversized_categories(self, monkeypatch):
        monkeypatch.setattr(config, "MIN_ROWS_PER_CATEGORY", 1)
        monkeypatch.setattr(config, "MAX_ROWS_PER_CATEGORY", 3)

        frame = pd.DataFrame({
            "complaint_text": [f"text number {i}" for i in range(20)],
            "category": ["Road Infrastructure"] * 20,
        })
        result = data_preparation.balance_categories(frame, {})

        assert len(result) == 3

    def test_capping_is_reproducible(self, monkeypatch):
        monkeypatch.setattr(config, "MIN_ROWS_PER_CATEGORY", 1)
        monkeypatch.setattr(config, "MAX_ROWS_PER_CATEGORY", 5)

        frame = pd.DataFrame({
            "complaint_text": [f"text number {i}" for i in range(30)],
            "category": ["Waste & Sanitation"] * 30,
        })
        first = data_preparation.balance_categories(frame, {})
        second = data_preparation.balance_categories(frame, {})

        assert first["complaint_text"].tolist() == second["complaint_text"].tolist()


class TestLeakageVerification:
    def test_accepts_a_correctly_built_frame(self, raw_frame):
        frame = data_preparation.assign_categories(raw_frame, {})
        frame = data_preparation.build_text(frame, {})

        data_preparation.verify_no_leakage(frame)  # must not raise

    def test_rejects_a_contaminated_feature_column(self, raw_frame):
        """If complaint_text is tampered with, the check must fail loudly."""
        frame = data_preparation.assign_categories(raw_frame, {})
        frame = data_preparation.build_text(frame, {})

        # Simulate the label leaking into the feature.
        frame = frame.copy()
        frame["complaint_text"] = frame["complaint_text"] + " " + \
            frame["category"].str.lower()

        with pytest.raises(AssertionError):
            data_preparation.verify_no_leakage(frame)

    def test_rejects_a_label_column_that_equals_the_feature(self, raw_frame):
        """The second guard must be live: a leaky column identical to
        complaint_text has to raise, on its own, with its own message."""
        frame = data_preparation.assign_categories(raw_frame, {})
        frame = data_preparation.build_text(frame, {})

        frame = frame.copy()
        frame["agency"] = frame["complaint_text"]  # copy the feature into a leaky column

        with pytest.raises(AssertionError, match="identical to complaint_text"):
            data_preparation.verify_no_leakage(frame)

    def test_second_guard_ignores_an_empty_frame(self):
        empty = pd.DataFrame({c: pd.Series(dtype="string")
                              for c in ["descriptor", "descriptor_2",
                                        "location_type", "agency",
                                        "complaint_text"]})
        data_preparation.verify_no_leakage(empty)  # must not raise


class TestConfigurationSanity:
    def test_no_leaky_column_is_configured_as_a_feature(self):
        overlap = set(config.LEAKY_COLUMNS) & set(config.FEATURE_SOURCE_COLUMNS)

        assert not overlap, f"leaky columns used as features: {overlap}"

    def test_label_source_is_not_a_feature(self):
        assert config.LABEL_SOURCE_COLUMN not in config.FEATURE_SOURCE_COLUMNS

    def test_resolution_description_is_never_downloaded(self):
        """It names the responding agency verbatim -- severe target leakage."""
        assert "resolution_description" not in config.NYC_COLUMNS
