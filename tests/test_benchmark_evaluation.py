"""Tests for src/benchmark_evaluation.py.

A throwaway router is trained on synthetic text (the pattern of
test_feedback.py) and a synthetic benchmark directory with its own manifest is
written to a temporary folder. The real benchmark halves are never read here.
"""

from __future__ import annotations

import hashlib
import json

import joblib
import pandas as pd
import pytest
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import FeatureUnion, Pipeline

import benchmark
import benchmark_evaluation as be
import config
import evaluate_models
import predict
import train_models

ROAD, WATER, NOISE = "Road Infrastructure", "Water & Sewer", "Noise & Disturbance"

TRAIN = [
    ("pothole street surface broken", ROAD), ("cracked road surface damaged", ROAD),
    ("broken pavement street defect", ROAD), ("road surface cave in street", ROAD),
    ("water leak pipe burst", WATER), ("sewer backup drain blocked water", WATER),
    ("water main leaking pipe", WATER), ("drain overflowing sewer water", WATER),
    ("loud music party neighbors", NOISE), ("loud talking music night", NOISE),
    ("banging pounding noise neighbors", NOISE), ("noise music loud party", NOISE),
]


def _save_router(directory, threshold=0.65, metadata_name="model_metadata.json"):
    frame = pd.DataFrame(TRAIN, columns=["complaint_text", "category"])
    pipeline = train_models.make_pipeline(train_models.build_models()["logistic_regression"])
    pipeline.fit(frame["complaint_text"], frame["category"])
    directory.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipeline, directory / "complaint_pipeline.joblib")
    (directory / metadata_name).write_text(json.dumps({
        "confidence_type": "probability", "low_confidence_threshold": threshold}), encoding="utf-8")
    return directory


@pytest.fixture(scope="module")
def model_dir(tmp_path_factory):
    return _save_router(tmp_path_factory.mktemp("models") / "V9")


@pytest.fixture(scope="module")
def router(model_dir):
    return predict.ComplaintRouter(model_path=model_dir / "complaint_pipeline.joblib",
                                   metadata_path=model_dir / "model_metadata.json")


DEV_ROWS = [
    ("NLB1-001", ROAD, "Street Condition", "short", "The street surface is broken and cracked."),
    ("NLB1-002", WATER, "Water System", "medium", "Water is leaking from a burst pipe under the road."),
    ("NLB1-003", NOISE, "Noise - Residential", "short", "Loud music and a party next door."),
    ("NLB1-004", "none", "Panhandling", "short", "asdfgh qwerty zxcvb"),
]
SEALED_ROWS = [
    ("NLB1-005", ROAD, "Street Condition", "short", "Big cracked pavement on our road."),
    ("NLB1-006", WATER, "Sewer", "medium", "The sewer drain is blocked and overflowing with water."),
    ("NLB1-007", "none", "Drug Activity", "short", "zzz qqq xxx yyy"),
]


def make_benchmark(tmp_path, dev_rows=DEV_ROWS, sealed_rows=SEALED_ROWS):
    directory = tmp_path / "bench"
    directory.mkdir()
    hashes = {}
    for name, rows in ((benchmark.DEV_NAME, dev_rows), (benchmark.SEALED_NAME, sealed_rows)):
        data = benchmark.frame_to_csv_bytes(pd.DataFrame(rows, columns=benchmark.LOCKED_COLUMNS))
        (directory / name).write_bytes(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
    manifest = {
        "version": "v1", "created_at_utc": "2026-12-02T00:00:00+00:00",
        "items": {"total": len(dev_rows) + len(sealed_rows), "dev": len(dev_rows),
                  "sealed": len(sealed_rows)},
        "sha256": hashes, "drafting": "Synthetic test rows.",
        "review": {"method": "Test review.", "owner_check_filled_by": "the test"},
        "owner_deleted_cells": 0, "owner_deleted_ids": [], "owner_relabelled": 0,
    }
    (directory / benchmark.MANIFEST_NAME).write_text(json.dumps(manifest), encoding="utf-8")
    return directory


# --------------------------------------------------------------------------
# Statistics
# --------------------------------------------------------------------------
@pytest.mark.parametrize("k, n, expected", [
    (8, 10, (0.4902, 0.9433)), (15, 15, (0.7961, 1.0000)), (0, 15, (0.0000, 0.2039)),
])
def test_wilson_interval(k, n, expected):
    lo, hi = be.wilson(k, n)
    assert (round(lo, 4), round(hi, 4)) == expected


def test_wilson_of_nothing_is_undefined():
    assert be.wilson(0, 0) == (None, None)


def test_exact_mcnemar():
    assert round(be.mcnemar_exact(2, 8), 4) == 0.1094
    assert be.mcnemar_exact(8, 2) == be.mcnemar_exact(2, 8)
    assert be.mcnemar_exact(0, 0) == 1.0


# --------------------------------------------------------------------------
# Measures on hand-made items
# --------------------------------------------------------------------------
def item(i, category, predicted, confidence, referred, style="short", oov="", share=0.0, inactive=False):
    correct = (predicted == category) if category != "none" else referred
    return {"id": f"NLB1-{i:03d}", "category": category, "predicted_category": predicted,
            "confidence": confidence, "needs_manual_review": referred, "correct": correct,
            "oov_words": oov, "style": style, "oov_share": share, "no_active_feature": inactive}


HAND_ITEMS = pd.DataFrame([
    item(1, ROAD, ROAD, 0.30, True),                          # 0.00-0.50, referred, right
    item(2, ROAD, WATER, 0.55, True, "medium"),               # 0.50-0.65, referred, wrong
    item(3, WATER, WATER, 0.64, True, "long", "rats", 0.5),   # 0.50-0.65, referred, right
    item(4, WATER, WATER, 0.65, False),                       # 0.65-0.80 (lower edge), routed, right
    item(5, NOISE, ROAD, 0.79, False, "medium"),              # 0.65-0.80, routed, wrong
    item(6, NOISE, NOISE, 0.85, False),                       # 0.80-0.90, routed, right
    item(7, ROAD, ROAD, 0.90, False, "long"),                 # 0.90-1.00 (lower edge), routed, right
    item(8, WATER, NOISE, 1.00, False),                       # 0.90-1.00 (upper edge), routed, wrong
    item(9, "none", ROAD, 0.40, True, oov="asdfgh", share=1.0, inactive=True),
    item(10, "none", NOISE, 0.80, False),
    item(11, "none", NOISE, 0.70, False),
    item(12, "none", WATER, 0.50, True),
])
CATEGORIES = sorted([ROAD, WATER, NOISE])


@pytest.fixture(scope="module")
def hand_measures():
    return be.measures(HAND_ITEMS, 0.65, CATEGORIES, n_resamples=50)


def test_accuracy_and_macro_f1_equal_compute_metrics(hand_measures):
    ins = HAND_ITEMS[HAND_ITEMS["category"] != "none"]
    expected = evaluate_models.compute_metrics(ins["category"], ins["predicted_category"])
    overall = hand_measures["overall"]
    assert overall["accuracy"] == pytest.approx(expected["accuracy"]) == 5 / 8
    assert overall["f1_macro"] == pytest.approx(expected["f1_macro"])
    assert overall["n"] == 8 and overall["correct"] == 5
    assert overall["accuracy_wilson95"] == be.wilson(5, 8)


def test_reliability_bands(hand_measures):
    bands = {b["band"]: b for b in hand_measures["reliability"]}
    assert list(bands) == ["0.00-0.50", "0.50-0.65", "0.65-0.80", "0.80-0.90", "0.90-1.00"]
    assert [b["items"] for b in bands.values()] == [1, 2, 2, 1, 2]
    assert [b["correct"] for b in bands.values()] == [1, 1, 1, 1, 1]
    assert bands["0.50-0.65"]["mean_confidence"] == pytest.approx(0.595)
    assert bands["0.90-1.00"]["mean_confidence"] == pytest.approx(0.95)
    assert bands["0.65-0.80"]["accuracy"] == pytest.approx(0.5)


def test_routed_counts_at_the_threshold(hand_measures):
    t = hand_measures["at_threshold"]
    assert (t["n"], t["routed"], t["routed_correct"], t["routed_wrong"]) == (8, 5, 3, 2)
    assert (t["referred"], t["referred_right"], t["referred_wrong"]) == (3, 2, 1)
    assert t["routed_share"] == pytest.approx(5 / 8)
    assert t["routed_accuracy"] == pytest.approx(3 / 5)
    assert t["routed_accuracy_wilson95"] == be.wilson(3, 5)


def test_out_of_scope_referral_share(hand_measures):
    oos = hand_measures["out_of_scope"]
    assert (oos["n"], oos["referred"]) == (4, 2)
    assert oos["referred_share"] == pytest.approx(0.5)
    assert oos["routed_to"] == {NOISE: 2}


def test_per_category_and_vocabulary(hand_measures):
    per = {c["category"]: c for c in hand_measures["per_category"]}
    assert (per[WATER]["items"], per[WATER]["correct"], per[WATER]["predicted"]) == (3, 2, 3)
    assert per[WATER]["recall_wilson95"] == be.wilson(2, 3)
    assert per[WATER]["precision"] == pytest.approx(2 / 3)
    assert hand_measures["top_confusions"][0]["count"] == 1
    v = hand_measures["vocabulary"]
    assert v["ids_with_no_active_feature"] == ["NLB1-009"]
    assert dict(v["most_common_oov_words"]) == {"rats": 1, "asdfgh": 1}
    assert v["mean_oov_share_in_scope"] == pytest.approx(0.5 / 8)


# --------------------------------------------------------------------------
# Scoring through a router
# --------------------------------------------------------------------------
def test_score_items_goes_through_the_router(router):
    frame = pd.DataFrame(DEV_ROWS, columns=benchmark.LOCKED_COLUMNS)
    items = be.score_items(router, frame)
    assert list(items.columns) == be.ITEM_COLUMNS
    for row, text in zip(items.itertuples(), frame["text"]):
        expected = router.predict(text)
        assert row.predicted_category == expected["predicted_category"]
        assert row.needs_manual_review == expected["needs_manual_review"]
        assert row.confidence == pytest.approx(expected["confidence"], abs=1e-6)
    junk = items.set_index("id").loc["NLB1-004"]
    assert junk["no_active_feature"] and junk["oov_words"] == "asdfgh qwerty zxcvb"
    assert junk["correct"] == junk["needs_manual_review"]       # out of scope: right = referred


def test_word_vectorizer_inside_a_feature_union():
    union = Pipeline([("features", FeatureUnion([("tfidf", TfidfVectorizer()),
                                                 ("chars", TfidfVectorizer(analyzer="char_wb"))])),
                      ("clf", LogisticRegression())])
    assert be.word_vectorizer(union) is dict(union.named_steps["features"].transformer_list)["tfidf"]


# --------------------------------------------------------------------------
# Refusals and outputs, on a synthetic benchmark directory
# --------------------------------------------------------------------------
def _args(model_dir, bench, out, *extra):
    return ["--model", str(model_dir), "--benchmark-dir", str(bench), "--out-dir", str(out), *extra]


def test_refuses_a_half_whose_hash_does_not_match_the_manifest(tmp_path, model_dir, capsys):
    bench = make_benchmark(tmp_path)
    dev = bench / benchmark.DEV_NAME
    dev.write_bytes(dev.read_bytes().replace(b"broken", b"damaged"))
    out = tmp_path / "out"
    assert be.main(_args(model_dir, bench, out)) == 2
    assert "does not match the manifest" in capsys.readouterr().err
    assert not out.exists()


@pytest.mark.parametrize("extra", [
    ["--half", "sealed"],
    ["--half", "sealed", "--candidate", "X"],
    ["--final", "--candidate", "X"],
    ["--half", "sealed", "--final"],
])
def test_refuses_the_sealed_half_without_final(tmp_path, model_dir, capsys, extra):
    bench = make_benchmark(tmp_path)
    (bench / benchmark.SEALED_NAME).unlink()       # any read of it would fail loudly
    args = ["--benchmark-dir", str(bench), "--out-dir", str(tmp_path / "out"), *extra]
    if "--candidate" not in extra:
        args += ["--model", str(model_dir)]
    assert be.main(args) == 2
    assert "sealed half is scored only with" in capsys.readouterr().err


def test_a_dev_run_writes_its_reports_and_never_overwrites_them(tmp_path, model_dir, capsys):
    bench = make_benchmark(tmp_path)
    out = tmp_path / "out"
    assert be.main(_args(model_dir, bench, out)) == 0
    md = (out / "benchmark_v1_V9__dev.md").read_text(encoding="utf-8")
    payload = json.loads((out / "benchmark_v1_V9__dev.json").read_text(encoding="utf-8"))
    items = pd.read_csv(out / "benchmark_v1_V9__dev__items.csv")
    assert len(items) == 4 and list(items.columns) == be.ITEM_COLUMNS
    assert payload["model"]["threshold"] == 0.65 and payload["half"] == "dev"
    assert payload["measures"]["overall"]["n"] == 3
    assert "72.3%" in md and "87.1%" in md and "80.7%" in md and "only indicative" in md
    assert be.main(_args(model_dir, bench, out)) == 2
    assert "refusing to overwrite" in capsys.readouterr().err


def test_a_candidate_needs_its_own_metadata(tmp_path, capsys):
    lonely = tmp_path / "V8"
    _save_router(lonely, metadata_name="other.json")
    bench = make_benchmark(tmp_path)
    assert be.main(_args(lonely, bench, tmp_path / "out")) == 2
    assert "no metadata beside" in capsys.readouterr().err


def test_the_final_comparison_runs_once_and_is_recorded(tmp_path, router, model_dir):
    other = predict.ComplaintRouter(model_path=_save_router(tmp_path / "V7", threshold=0.4)
                                    / "complaint_pipeline.joblib",
                                    metadata_path=tmp_path / "V7" / "model_metadata.json")
    bench = make_benchmark(tmp_path)
    out = tmp_path / "out"
    payload = be.run_final(router, other, "V7", bench, out, n_resamples=50)
    manifest = json.loads((bench / benchmark.MANIFEST_NAME).read_text(encoding="utf-8"))
    assert manifest["sealed_scored_at_utc"] == payload["created_at_utc"]
    for suffix in (".md", ".json", "__items.csv"):
        assert (out / f"benchmark_v1_final__sealed{suffix}").exists()
    comparison = payload["comparison"]
    assert comparison["in_scope_items"] == 2
    assert comparison["accuracy_difference"] == pytest.approx(
        comparison["accuracy_candidate"] - comparison["accuracy_current"])
    with pytest.raises(SystemExit, match="already scored"):
        be.run_final(router, other, "V7", bench, tmp_path / "out2", n_resamples=50)


@pytest.mark.skipif(not (config.REPORTS_METRICS / "model_comparison.csv").exists(),
                    reason="saved reports absent")
def test_the_split_b_reference_figures_are_the_saved_ones():
    comparison = pd.read_csv(config.REPORTS_METRICS / "model_comparison.csv")
    row = comparison[(comparison["split"] == "descriptor_disjoint") & (comparison["model"] == "linear_svm")]
    assert row["accuracy"].item() == be.SPLIT_B["accuracy"]
    curve = pd.read_csv(config.REPORTS_METRICS / "confidence_threshold_curve.csv")
    at = curve[curve["threshold"].round(2) == 0.65]
    assert at["coverage"].item() == be.SPLIT_B["routed_share"]
    assert at["accuracy_on_answered"].item() == be.SPLIT_B["routed_accuracy"]
