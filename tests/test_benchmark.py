"""Tests for src/benchmark.py: the benchmark v1 cells and draft validation.

The validation tests use small synthetic cells and drafts, never the real
draft. One test checks the committed cells.csv against a fresh plan from the
prepared data, and is skipped when either file is absent.
"""

from __future__ import annotations

import json
from collections import Counter

import pandas as pd
import pytest

import benchmark
import category_mapping
import config

# --------------------------------------------------------------------------
# Cells
# --------------------------------------------------------------------------
# Same shape as the prepared data: 10 categories with 1 to 13 types each.
TYPE_COUNTS = {
    "Building Maintenance": 13, "Graffiti & Vandalism": 1, "Noise & Disturbance": 7,
    "Parking & Vehicles": 5, "Parks & Grounds": 4, "Public Health & Pests": 7,
    "Road Infrastructure": 6, "Street Lighting & Signals": 2,
    "Waste & Sanitation": 4, "Water & Sewer": 2,
}
SYNTH_TYPES = {cat: [f"{cat} type {i}" for i in range(n)] for cat, n in TYPE_COUNTS.items()}
SYNTH_EXCLUDED = [f"excluded type {i}" for i in range(9)]


def assert_u2_balance(cells: pd.DataFrame, types: dict[str, list[str]],
                      excluded: list[str]) -> None:
    assert list(cells.columns) == benchmark.CELL_COLUMNS
    assert len(cells) == 320
    assert list(cells["id"]) == [f"NLB1-{i:03d}" for i in range(1, 321)]

    for category, group in cells.groupby("category"):
        if category == benchmark.NONE_LABEL:
            continue
        assert len(group) == 30
        assert Counter(group["half"]) == {"dev": 15, "sealed": 15}
        assert Counter(group["style"]) == {"short": 10, "medium": 10, "long": 10}
        for _, half in group.groupby("half"):
            assert Counter(half["style"]) == {"short": 5, "medium": 5, "long": 5}
        counts = Counter(group["complaint_type"])
        assert set(counts) == set(types[category])  # every type used (<= 30 types)
        assert max(counts.values()) - min(counts.values()) <= 1

    none = cells[cells["category"] == benchmark.NONE_LABEL]
    assert len(none) == 20
    assert Counter(none["half"]) == {"dev": 10, "sealed": 10}
    for half, group in none.groupby("half"):
        assert dict(Counter(group["style"])) == benchmark.OUT_OF_SCOPE_STYLES[half]
    counts = Counter(none["complaint_type"])
    assert set(counts) == set(excluded)
    assert max(counts.values()) - min(counts.values()) <= 1

    assert set(cells["category"]) == set(types) | {benchmark.NONE_LABEL}


def test_plan_is_balanced_as_approved():
    assert_u2_balance(benchmark.plan_cells(SYNTH_TYPES, SYNTH_EXCLUDED),
                      SYNTH_TYPES, SYNTH_EXCLUDED)


def test_plan_is_reproducible_and_depends_on_the_seed():
    first = benchmark.plan_cells(SYNTH_TYPES, SYNTH_EXCLUDED)
    second = benchmark.plan_cells(SYNTH_TYPES, SYNTH_EXCLUDED)
    pd.testing.assert_frame_equal(first, second)
    other = benchmark.plan_cells(SYNTH_TYPES, SYNTH_EXCLUDED, seed=7)
    assert not first.equals(other)


def test_plan_ids_do_not_reveal_the_category():
    cells = benchmark.plan_cells(SYNTH_TYPES, SYNTH_EXCLUDED)
    # In id order the categories are mixed, not in blocks of 30.
    changes = (cells["category"] != cells["category"].shift()).sum()
    assert changes > 200
    assert cells.head(30)["category"].nunique() >= 6


def _write_synthetic_sources(tmp_path):
    prepared = tmp_path / "prepared.csv"
    rows = [{"complaint_text": f"text {cat} {t}", "category": cat, "complaint_type_raw": t}
            for cat, types in SYNTH_TYPES.items() for t in types]
    pd.DataFrame(rows).to_csv(prepared, index=False)
    stats = tmp_path / "stats.json"
    stats.write_text(json.dumps({"excluded_types": SYNTH_EXCLUDED}), encoding="utf-8")
    return prepared, stats


def test_write_plan_is_idempotent_and_refuses_a_changed_file(tmp_path):
    prepared, stats = _write_synthetic_sources(tmp_path)
    out = tmp_path / "v1" / "cells.csv"
    benchmark.write_plan(out, prepared, stats)
    content = out.read_bytes()
    assert not content.startswith(b"\xef\xbb\xbf") and b"\r\n" not in content
    benchmark.write_plan(out, prepared, stats)          # same content: accepted
    assert out.read_bytes() == content
    out.write_bytes(content.replace(b"short", b"long", 1))
    with pytest.raises(SystemExit, match="refusing to replace"):
        benchmark.write_plan(out, prepared, stats)


def test_load_type_map_requires_the_ten_categories(tmp_path):
    prepared = tmp_path / "prepared.csv"
    pd.DataFrame([{"complaint_text": "x y", "category": "Water & Sewer",
                   "complaint_type_raw": "Sewer"}]).to_csv(prepared, index=False)
    with pytest.raises(ValueError, match="differ"):
        benchmark.load_type_map(prepared)


@pytest.mark.skipif(not (benchmark.CELLS_CSV.exists() and config.NYC_CLEAN_CSV.exists()
                         and benchmark.PREP_STATS_JSON.exists()),
                    reason="cells.csv or the prepared data is absent")
def test_committed_cells_match_a_fresh_plan():
    types = benchmark.load_type_map()
    excluded = benchmark.load_excluded_types()
    fresh = benchmark.plan_cells(types, excluded)
    assert benchmark.CELLS_CSV.read_bytes() == benchmark.frame_to_csv_bytes(fresh)
    assert_u2_balance(benchmark.read_csv_text(benchmark.CELLS_CSV), types, excluded)
    assert len(excluded) == 9
    assert all(category_mapping.is_excluded(t) for t in excluded)


# --------------------------------------------------------------------------
# Validation, on synthetic cells and drafts
# --------------------------------------------------------------------------
CELLS = pd.DataFrame([
    {"id": "NLB1-001", "half": "dev", "category": "Road Infrastructure",
     "complaint_type": "Street Condition", "style": "short"},
    {"id": "NLB1-002", "half": "sealed", "category": "Water & Sewer",
     "complaint_type": "Sewer", "style": "medium"},
    {"id": "NLB1-003", "half": "dev", "category": "Noise & Disturbance",
     "complaint_type": "Noise - Residential", "style": "long"},
    {"id": "NLB1-004", "half": "sealed", "category": "none",
     "complaint_type": "Panhandling", "style": "short"},
])
TEXTS = {
    "NLB1-001": "Big hole in the road outside my house.",
    "NLB1-002": "The drain at the corner overflows every time it rains and the water comes up to the curb.",
    "NLB1-003": ("My upstairs neighbors play drums every evening until late. The walls shake "
                 "and my baby wakes up crying. I have asked them politely three times and "
                 "nothing changed at all."),
    "NLB1-004": "A man asks for money at the station door.",
}
PREPARED = {"pothole", "street light out location type intersection"}
DEMOS = ["the lamp post outside the bakery has been broken for ages"]


def make_draft(overrides: dict[str, dict[str, str]] | None = None) -> pd.DataFrame:
    rows = []
    for cell in CELLS.to_dict("records"):
        row = {**cell, "text": TEXTS[cell["id"]], "owner_check": "", "note": ""}
        row.update((overrides or {}).get(cell["id"], {}))
        rows.append(row)
    return pd.DataFrame(rows)[benchmark.DRAFT_COLUMNS]


def run(draft: pd.DataFrame) -> benchmark.ValidationResult:
    return benchmark.validate_frame(draft, CELLS, PREPARED, DEMOS)


def errors_of(draft: pd.DataFrame) -> str:
    return "\n".join(run(draft).errors)


def test_a_clean_draft_passes():
    result = run(make_draft())
    assert result.ok, result.errors
    assert result.missing_cells == [] and result.relabelled == [] and result.warnings == []


@pytest.mark.parametrize("overrides, message", [
    ({"NLB1-004": {"id": "NLB1-001", "style": "short", "half": "dev",
                   "complaint_type": "Street Condition", "text": "A different short text here."}},
     "appears more than once"),
    ({"NLB1-004": {"id": "NLB1-999"}}, "not a cell id"),
    ({"NLB1-001": {"half": "sealed"}}, "half 'sealed' differs from the cell's 'dev'"),
    ({"NLB1-001": {"complaint_type": "Sewer"}}, "complaint_type 'Sewer' differs"),
    ({"NLB1-001": {"style": "medium"}}, "style 'medium' differs"),
    ({"NLB1-001": {"category": "Potholes"}}, "is not one of the 10 categories"),
    ({"NLB1-001": {"category": "None"}}, "is not one of the 10 categories"),
    ({"NLB1-001": {"text": "   "}}, "text is blank"),
    ({"NLB1-001": {"text": "Hole in road"}}, "3 words, short needs 4-10"),
    ({"NLB1-001": {"text": "one two three four five six seven eight nine ten eleven"}},
     "11 words, short needs 4-10"),
    ({"NLB1-002": {"text": "The drain overflows every time it rains on our block"}},
     "10 words, medium needs 11-25"),
    ({"NLB1-003": {"text": " ".join(["word"] * 71)}}, "71 words, long needs 26-70"),
    ({"NLB1-001": {"text": "Street light out, location type: intersection"}},
     "equals a complaint_text in the prepared data"),
    ({"NLB1-004": {"text": "BIG HOLE IN THE ROAD -- outside my house!"}},
     "normalised text equals NLB1-001's"),
    ({"NLB1-002": {"text": "The lamp post outside the BAKERY has been broken, for ages!!"}},
     "is a demo sentence"),
    ({"NLB1-002": {"text": "Please email me at someone@example.com about the flooded drain on the corner"}},
     "contains an email address"),
    ({"NLB1-002": {"text": "Call me at 2125550123 about the flooded drain on the corner please"}},
     "run of 7 or more digits"),
    ({"NLB1-002": {"text": "Call me at 212-555-0123 about the flooded drain on the corner please"}},
     "run of 7 or more digits"),
    ({"NLB1-002": {"text": "Call me at (212) 555 0123 about the flooded drain on the corner please"}},
     "run of 7 or more digits"),
    ({"NLB1-001": {"owner_check": "yes"}}, "owner_check must be empty or 'ok'"),
])
def test_each_rule_is_enforced(overrides, message):
    assert message in errors_of(make_draft(overrides))


def test_columns_must_be_exactly_the_eight():
    assert "columns: missing ['note']" in errors_of(make_draft().drop(columns="note"))
    assert "unexpected ['extra']" in errors_of(make_draft().assign(extra=""))


def test_allowed_variations_pass():
    draft = make_draft({
        "NLB1-001": {"category": "Water & Sewer", "owner_check": " OK "},   # relabelled
        "NLB1-002": {"text": "It flooded at 4 am and again at 11 pm on the corner",
                     "owner_check": "ok", "note": "could also be Road Infrastructure"},
        "NLB1-003": {"category": "none"},                                     # relabelled to none
    }).drop(index=3)                                                          # a deleted row
    result = run(draft)
    assert result.ok, result.errors
    assert result.relabelled == ["NLB1-001", "NLB1-003"]
    assert result.missing_cells == ["NLB1-004"]


def test_a_close_paraphrase_of_a_demo_sentence_is_a_warning_not_an_error():
    result = run(make_draft({"NLB1-001": {"text": "The lamp post outside the bakery is broken."}}))
    assert result.ok
    assert len(result.warnings) == 1 and "NLB1-001" in result.warnings[0]


def test_word_count_ignores_tokens_without_letters_or_digits():
    assert benchmark.word_count("can't stop - now !") == 3
    assert benchmark.word_count("at 4am, on the 3rd floor") == 6


def test_the_demo_sentences_are_the_ten_of_demo_attribution():
    import demo_attribution
    assert benchmark.demo_sentences() == list(demo_attribution.EXPECTED)
    assert len(benchmark.demo_sentences()) == 10


def _write_files(tmp_path, draft: pd.DataFrame, *, bom: bool, crlf: bool):
    draft_path = tmp_path / "draft.csv"
    text = draft.to_csv(index=False, lineterminator="\r\n" if crlf else "\n")
    draft_path.write_bytes(text.encode("utf-8-sig" if bom else "utf-8"))
    cells_path = tmp_path / "cells.csv"
    cells_path.write_bytes(benchmark.frame_to_csv_bytes(CELLS))
    prepared_path = tmp_path / "prepared.csv"
    pd.DataFrame({"complaint_text": sorted(PREPARED)}).to_csv(prepared_path, index=False)
    return draft_path, cells_path, prepared_path


def test_validate_file_reads_an_excel_style_csv(tmp_path):
    # Excel's "CSV UTF-8" writes a BOM and \r\n line endings.
    paths = _write_files(tmp_path, make_draft({"NLB1-001": {"owner_check": "ok"}}),
                         bom=True, crlf=True)
    draft, result = benchmark.validate_file(*paths, demos=DEMOS)
    assert result.ok, result.errors
    assert list(draft.columns) == benchmark.DRAFT_COLUMNS
    assert draft.loc[0, "id"] == "NLB1-001"


# --------------------------------------------------------------------------
# Owner review record and lock, on synthetic files
# --------------------------------------------------------------------------
def make_review(draft_bytes: bytes, **changes) -> dict:
    review = {
        "approved_on": "2026-12-02",
        "draft_sha256_before_review": benchmark.sha256_bytes(draft_bytes),
        "method": "synthetic", "owner_check_filled_by": "test",
        "reviewed_by_owner": ["NLB1-002", "NLB1-003"],
        "accepted_without_review": ["NLB1-001", "NLB1-004"],
        "deleted": ["NLB1-003"],
        "relabelled": {"NLB1-002": "Road Infrastructure"},
        "replacements": "none",
    }
    review.update(changes)
    return review


def _write_review(tmp_path, review: dict):
    path = tmp_path / "owner_review.json"
    path.write_text(json.dumps(review), encoding="utf-8")
    return path


def test_apply_review_deletes_relabels_and_fills_owner_check():
    draft = make_draft()
    before = draft.copy()
    reviewed = benchmark.apply_review(draft, make_review(b""))
    pd.testing.assert_frame_equal(draft, before)                 # input unchanged
    assert list(reviewed["id"]) == ["NLB1-001", "NLB1-002", "NLB1-004"]
    assert reviewed.loc[reviewed["id"] == "NLB1-002", "category"].item() == "Road Infrastructure"
    assert set(reviewed["owner_check"]) == {"ok"}


@pytest.mark.parametrize("changes, message", [
    ({"accepted_without_review": ["NLB1-001", "NLB1-002", "NLB1-004"]}, "both reviewed and accepted"),
    ({"accepted_without_review": ["NLB1-001"]}, "draft ids not covered: ['NLB1-004']"),
    ({"deleted": ["NLB1-001"]}, "deleted ids the owner did not review"),
    ({"relabelled": {"NLB1-003": "none"}}, "not reviewed and kept"),
    ({"relabelled": {"NLB1-002": "Potholes"}}, "unknown category"),
    ({"reviewed_by_owner": ["NLB1-002", "NLB1-002", "NLB1-003"]}, "lists an id twice"),
])
def test_apply_review_refuses_an_inconsistent_record(changes, message):
    with pytest.raises(ValueError, match=message.replace("[", r"\[").replace("]", r"\]")):
        benchmark.apply_review(make_draft(), make_review(b"", **changes))


def test_apply_review_refuses_a_draft_with_owner_check_values():
    with pytest.raises(ValueError, match="already has owner_check"):
        benchmark.apply_review(make_draft({"NLB1-001": {"owner_check": "ok"}}), make_review(b""))


def test_apply_review_file_runs_only_on_the_reviewed_file(tmp_path):
    draft_path, _, _ = _write_files(tmp_path, make_draft(), bom=True, crlf=True)
    review_path = _write_review(tmp_path, make_review(draft_path.read_bytes()))
    benchmark.apply_review_file(draft_path, review_path)
    assert len(benchmark.read_csv_text(draft_path)) == 3
    with pytest.raises(SystemExit, match="not the file the owner reviewed"):
        benchmark.apply_review_file(draft_path, review_path)   # a second run


def _reviewed_files(tmp_path):
    draft_path, cells_path, prepared_path = _write_files(tmp_path, make_draft(), bom=False, crlf=False)
    review_path = _write_review(tmp_path, make_review(draft_path.read_bytes()))
    benchmark.apply_review_file(draft_path, review_path)
    return draft_path, cells_path, review_path, prepared_path


def test_lock_writes_sorted_halves_and_a_manifest_with_matching_hashes(tmp_path):
    draft_path, cells_path, review_path, prepared_path = _reviewed_files(tmp_path)
    out = tmp_path / "locked"
    manifest = benchmark.lock(draft_path, cells_path, review_path, out, prepared_path,
                              demos=DEMOS, now="2026-12-02T00:00:00+00:00")
    dev = (out / benchmark.DEV_NAME).read_bytes()
    sealed = (out / benchmark.SEALED_NAME).read_bytes()
    assert not dev.startswith(b"\xef\xbb\xbf") and b"\r\n" not in dev
    dev_frame = benchmark.read_csv_text(out / benchmark.DEV_NAME)
    sealed_frame = benchmark.read_csv_text(out / benchmark.SEALED_NAME)
    assert list(dev_frame.columns) == benchmark.LOCKED_COLUMNS
    assert list(dev_frame["id"]) == ["NLB1-001"]                # NLB1-003 was deleted
    assert list(sealed_frame["id"]) == ["NLB1-002", "NLB1-004"]
    assert sealed_frame.loc[0, "category"] == "Road Infrastructure"
    on_disk = json.loads((out / benchmark.MANIFEST_NAME).read_text(encoding="utf-8"))
    assert on_disk == manifest
    assert manifest["sha256"][benchmark.DEV_NAME] == benchmark.sha256_bytes(dev)
    assert manifest["sha256"][benchmark.SEALED_NAME] == benchmark.sha256_bytes(sealed)
    assert manifest["sha256"][draft_path.name] == benchmark.sha256_bytes(draft_path.read_bytes())
    assert manifest["sha256"]["cells.csv"] == benchmark.sha256_bytes(cells_path.read_bytes())
    assert manifest["items"] == {"total": 3, "dev": 1, "sealed": 2, "in_scope": 2, "out_of_scope": 1}
    assert manifest["owner_relabelled"] == 1 and manifest["owner_relabelled_ids"] == ["NLB1-002"]
    assert manifest["owner_deleted_cells"] == 1 and manifest["owner_deleted_ids"] == ["NLB1-003"]
    assert manifest["review"]["reviewed_by_owner"] == ["NLB1-002", "NLB1-003"]
    assert manifest["review"]["accepted_without_review"] == ["NLB1-001", "NLB1-004"]
    assert "sealed_scored_at_utc" not in manifest
    assert "error_analysis.md" in manifest["drafting"] and "demo_attribution.md" in manifest["drafting"]


def test_lock_refuses_to_overwrite(tmp_path):
    paths = _reviewed_files(tmp_path)
    out = tmp_path / "locked"
    benchmark.lock(*paths[:3], out, paths[3], demos=DEMOS)
    with pytest.raises(SystemExit, match="refusing to overwrite"):
        benchmark.lock(*paths[:3], out, paths[3], demos=DEMOS)


def test_lock_requires_ok_on_every_row(tmp_path):
    draft_path, cells_path, prepared_path = _write_files(tmp_path, make_draft(), bom=False, crlf=False)
    review_path = _write_review(tmp_path, make_review(draft_path.read_bytes()))
    with pytest.raises(SystemExit, match="owner_check is not 'ok' on 4 rows"):
        benchmark.lock(draft_path, cells_path, review_path, tmp_path / "locked", prepared_path, demos=DEMOS)
    assert not (tmp_path / "locked").exists()


def test_lock_refuses_a_draft_that_disagrees_with_the_review_record(tmp_path):
    draft_path, cells_path, review_path, prepared_path = _reviewed_files(tmp_path)
    review = json.loads(review_path.read_text(encoding="utf-8"))
    review["deleted"] = []                                     # record says nothing was deleted
    review_path.write_text(json.dumps(review), encoding="utf-8")
    with pytest.raises(SystemExit, match="refusing to lock"):
        benchmark.lock(draft_path, cells_path, review_path, tmp_path / "locked", prepared_path, demos=DEMOS)
    assert not (tmp_path / "locked").exists()


def test_the_validate_command_exits_non_zero_on_failure(tmp_path, capsys):
    draft_path, cells_path, prepared_path = _write_files(tmp_path, make_draft(), bom=False, crlf=False)
    args = ["validate", str(draft_path), "--cells", str(cells_path), "--prepared", str(prepared_path)]
    assert benchmark.main(args) == 0
    assert "validation: PASSED" in capsys.readouterr().out

    bad = make_draft({"NLB1-001": {"text": "Hole in road"}})
    draft_path.write_bytes(bad.to_csv(index=False).encode("utf-8"))
    assert benchmark.main(args) == 1
    out = capsys.readouterr().out
    assert "FAIL NLB1-001: 3 words" in out and "validation: FAILED (1 errors)" in out
