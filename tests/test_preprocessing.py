"""Tests for text normalisation and complaint_text construction."""

from __future__ import annotations

import pandas as pd
import pytest

import config
import preprocessing


class TestNormalizeText:
    def test_lowercases(self):
        assert preprocessing.normalize_text("HEAT/HOT WATER") == "heat hot water"

    def test_splits_separators_into_words(self):
        # The critical case: "/" must become a space, not vanish, or
        # "PAINT/PLASTER" would fuse into the single token "paintplaster".
        assert preprocessing.normalize_text("PAINT/PLASTER") == "paint plaster"
        assert preprocessing.normalize_text("Noise-Residential") == "noise residential"

    def test_strips_punctuation(self):
        assert preprocessing.normalize_text("Leak (Use Comments) (WA2)") == \
            "leak use comments wa2"

    def test_collapses_whitespace(self):
        assert preprocessing.normalize_text("  too   many    spaces ") == \
            "too many spaces"

    def test_keeps_digits(self):
        assert "311" in preprocessing.normalize_text("call 311 about this")

    @pytest.mark.parametrize("sentinel", ["N/A", "n/a", "Unspecified",
                                          "(blank)", "  ", "UNKNOWN", "-"])
    def test_sentinels_become_empty(self, sentinel):
        assert preprocessing.normalize_text(sentinel) == ""

    def test_handles_none(self):
        assert preprocessing.normalize_text(None) == ""

    def test_handles_nan(self):
        assert preprocessing.normalize_text(float("nan")) == ""

    def test_is_idempotent(self):
        once = preprocessing.normalize_text("Branch or Limb Has Fallen Down")
        assert preprocessing.normalize_text(once) == once


class TestScalarMatchesVectorised:
    """Train/serve skew guard.

    Training normalises whole columns; prediction normalises one string. If
    those ever diverge the model would score text it was never trained on.
    """

    def test_paths_agree(self):
        samples = ["Pothole", "PAINT/PLASTER", "N/A", "Loud Music/Party",
                   "Leak (Use Comments) (WA2)", "", "Rat Sighting"]

        vectorised = preprocessing.normalize_series(pd.Series(samples)).tolist()
        scalar = [preprocessing.normalize_text(s) for s in samples]

        assert vectorised == scalar


class TestCombineFields:
    def test_joins_normalised_fields(self):
        frame = pd.DataFrame([{"a": "Pothole", "b": "Street"}])
        assert preprocessing.combine_fields(frame, ["a", "b"]).iloc[0] == \
            "pothole street"

    def test_sentinel_field_is_dropped_not_spelled_out(self):
        # "N/A" must not survive as the tokens "n a".
        frame = pd.DataFrame([{"a": "Pothole", "b": "N/A", "c": "Street"}])
        result = preprocessing.combine_fields(frame, ["a", "b", "c"]).iloc[0]

        assert result == "pothole street"
        assert " n a " not in f" {result} "

    def test_all_sentinels_yields_empty(self):
        frame = pd.DataFrame([{"a": "N/A", "b": "Unspecified"}])
        assert preprocessing.combine_fields(frame, ["a", "b"]).iloc[0] == ""

    def test_missing_column_raises(self):
        frame = pd.DataFrame([{"a": "x"}])
        with pytest.raises(KeyError):
            preprocessing.combine_fields(frame, ["a", "nonexistent"])

    def test_empty_frame_does_not_crash(self):
        frame = pd.DataFrame({"a": pd.Series(dtype="object"),
                              "b": pd.Series(dtype="object")})
        result = preprocessing.combine_fields(frame, ["a", "b"])
        assert len(result) == 0


class TestIsUsable:
    def test_flags_short_and_empty_text(self):
        series = pd.Series(["pothole street", "", "a", "rat sighting"])
        usable = preprocessing.is_usable(series)

        assert usable.tolist() == [True, False, False, True]

    def test_threshold_comes_from_config(self):
        assert config.MIN_TEXT_LENGTH >= 1
