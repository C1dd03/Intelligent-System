"""Resident-style benchmark ("benchmark v1"): cells and draft validation.

Why this exists
---------------
The deployed model was trained and evaluated on NYC 311 picklist text
(descriptor + descriptor_2 + location_type, a few words per row). The
application receives full sentences typed by residents. No labelled text of
that kind exists yet, so this module supports a hand-written test set: an AI
assistant drafts resident-style complaints from seeded cells and the project
owner reviews every row. It is synthetic text, not real complaints, and is
reported as such. The data is public NYC 311 service-request data. It is NOT
university data.

Design (approved decision U2)
-----------------------------
    320 items: 30 per category (10 categories) + 20 out of scope ("none").
    Halves:    each category 15 "dev" + 15 "sealed"; out of scope 10 + 10.
    Cell:      (category, NYC complaint type, style), drawn with seed 42.
    Types:     within a category, complaint types are used round-robin in a
               seeded order, so their counts differ by at most one.
    Styles:    short / medium / long, 10/10/10 per category and 5/5/5 per
               half. The 20 out-of-scope cells cannot split 10/10/10; they
               get 4/3/3 in dev and 3/4/3 in sealed (7/7/6 in total).
    Out of scope types: the nine excluded types recorded in
               reports/metrics/data_preparation_stats.json (excluded_types).
    Ids:       NLB1-001 .. NLB1-320 in a seeded random order, so an id does
               not reveal the category.

Commands
--------
    python src/benchmark.py plan
        Writes data/benchmark/v1/cells.csv (id, half, category,
        complaint_type, style). Deterministic: a second run produces the same
        bytes. It refuses to replace an existing cells.csv with different
        content.

    python src/benchmark.py validate data/benchmark/v1/benchmark_draft.csv
        Checks a draft (columns id, half, category, complaint_type, style,
        text, owner_check, note; UTF-8 with or without BOM, any line endings)
        against the cells and the rules below, prints a summary per category
        and half, and exits non-zero on any failure.

    python src/benchmark.py apply-review
        Applies the owner's review record (data/benchmark/v1/owner_review.json)
        to the draft: removes the rows the owner deleted, applies any category
        corrections and writes "ok" in owner_check on every kept row. It
        refuses unless the draft is byte-identical to the file the owner
        reviewed (the record holds its SHA-256), so it can run only once.

    python src/benchmark.py lock
        Re-validates the reviewed draft, requires owner_check = ok on every
        row, checks the review record against it, and writes
        benchmark_dev.csv, benchmark_sealed.csv (id, category, complaint_type,
        style, text; sorted by id; UTF-8 without BOM, \\n line endings) and
        benchmark_manifest.json (counts, the owner's relabels and deletions,
        which rows the owner reviewed and which were accepted without review,
        and the SHA-256 of every file). It refuses to overwrite any of them.
        After the lock, v1 is never edited, and nobody opens
        benchmark_sealed.csv or benchmark_draft.csv; only
        src/benchmark_evaluation.py reads the sealed half, once.

Validation rules
----------------
    * the columns are exactly the eight above;
    * ids are unique and each id is a cell; the row's half, complaint_type
      and style equal the cell's (the category may differ: the owner may
      correct it);
    * category is one of the 10 categories or "none";
    * text is not blank and its word count is within the style's range
      (short 4-10, medium 11-25, long 26-70). A word is a whitespace-separated
      token containing at least one letter or digit;
    * the normalised text (preprocessing.normalize_text) equals no
      complaint_text in the prepared data and no other item's;
    * the text is none of the ten demo sentences (demo_attribution.EXPECTED);
    * no email address, and no run of 7 or more digits, also when the digits
      are split by spaces, dashes, dots or brackets (a phone number);
    * owner_check is empty or "ok" (any case).
    Missing cells (rows the owner deleted) are reported, not failed.
    A text sharing half or more of its content words with a demo sentence is
    reported as a warning (a possible close paraphrase), not a failure.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

import category_mapping
import config
import preprocessing

# --------------------------------------------------------------------------
# Constants
# --------------------------------------------------------------------------
VERSION = "v1"
ID_PREFIX = "NLB1-"

BENCHMARK_DIR = config.PROJECT_ROOT / "data" / "benchmark"
V1_DIR = BENCHMARK_DIR / VERSION
CELLS_CSV = V1_DIR / "cells.csv"
DRAFT_CSV = V1_DIR / "benchmark_draft.csv"
REVIEW_JSON = V1_DIR / "owner_review.json"
PREP_STATS_JSON = config.REPORTS_METRICS / "data_preparation_stats.json"

# Written by the lock.
DEV_NAME = "benchmark_dev.csv"
SEALED_NAME = "benchmark_sealed.csv"
MANIFEST_NAME = "benchmark_manifest.json"
HALF_FILES = {"dev": DEV_NAME, "sealed": SEALED_NAME}
LOCKED_COLUMNS = ["id", "category", "complaint_type", "style", "text"]

SEALED_RULE = (
    "After the lock nobody opens or reads benchmark_sealed.csv or "
    "benchmark_draft.csv. Only src/benchmark_evaluation.py reads the sealed "
    "half, once (--half sealed --final --candidate <dir>), scoring the current "
    "model and one chosen candidate together; it then writes "
    "sealed_scored_at_utc here and refuses any later scoring."
)
DRAFTING_NOTE = (
    "Drafted on 2 December 2026 by an AI assistant (Claude) from the seeded "
    "cells, without loading or running any model. Before drafting, the same "
    "session had read the project's evaluation reports in reports/metrics/, "
    "including the error analysis (error_analysis.md) and the "
    "demonstration-sentence report (demo_attribution.md), so it knew the "
    "deployed model's weak categories. Items were written from their cells, "
    "not aimed at those weaknesses or around them, but the influence cannot be "
    "ruled out. Candidate models are therefore built in a different session."
)

NONE_LABEL = "none"
HALVES = ("dev", "sealed")
STYLES = ("short", "medium", "long")
WORD_RANGES = {"short": (4, 10), "medium": (11, 25), "long": (26, 70)}

PER_CATEGORY = 30                 # items per category
PER_STYLE_PER_HALF = 5            # per category: 5 short/medium/long in each half
OUT_OF_SCOPE = 20                 # items labelled "none"
# 20 cannot split 10/10/10; one extra short in dev, one extra medium in sealed.
OUT_OF_SCOPE_STYLES = {
    "dev": {"short": 4, "medium": 3, "long": 3},
    "sealed": {"short": 3, "medium": 4, "long": 3},
}

CELL_COLUMNS = ["id", "half", "category", "complaint_type", "style"]
DRAFT_COLUMNS = CELL_COLUMNS + ["text", "owner_check", "note"]

_EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[A-Za-z]{2,}")
# Separators that may sit between the digits of a phone number.
_DIGIT_JOINER = re.compile(r"(?<=\d)[\s\-.()]+(?=\d)")
_LONG_DIGITS = re.compile(r"\d{7,}")
_HAS_ALNUM = re.compile(r"[A-Za-z0-9]")


# --------------------------------------------------------------------------
# Cells
# --------------------------------------------------------------------------
def plan_cells(types_by_category: Mapping[str, Iterable[str]],
               excluded_types: Iterable[str],
               seed: int = config.SEED) -> pd.DataFrame:
    """Draw the benchmark cells. Same inputs and seed -> same frame.

    types_by_category maps each category to its NYC complaint types (as they
    appear in the prepared data); excluded_types are the out-of-scope types.
    """
    rng = np.random.default_rng(seed)
    rows: list[dict[str, str]] = []

    for category in sorted(types_by_category):
        types = sorted(set(types_by_category[category]))
        if not types:
            raise ValueError(f"category without complaint types: {category}")
        order = [types[i] for i in rng.permutation(len(types))]
        slots = [(half, style) for half in HALVES for style in STYLES
                 for _ in range(PER_STYLE_PER_HALF)]
        assert len(slots) == PER_CATEGORY
        slots = [slots[i] for i in rng.permutation(len(slots))]
        for k, (half, style) in enumerate(slots):
            rows.append({"half": half, "category": category,
                         "complaint_type": order[k % len(order)], "style": style})

    types = sorted(set(excluded_types))
    if not types:
        raise ValueError("no out-of-scope complaint types")
    order = [types[i] for i in rng.permutation(len(types))]
    slots = [(half, style) for half in HALVES for style in STYLES
             for _ in range(OUT_OF_SCOPE_STYLES[half][style])]
    assert len(slots) == OUT_OF_SCOPE
    slots = [slots[i] for i in rng.permutation(len(slots))]
    for k, (half, style) in enumerate(slots):
        rows.append({"half": half, "category": NONE_LABEL,
                     "complaint_type": order[k % len(order)], "style": style})

    position = rng.permutation(len(rows))
    for row, pos in zip(rows, position):
        row["id"] = f"{ID_PREFIX}{pos + 1:03d}"

    frame = pd.DataFrame(rows)[CELL_COLUMNS]
    return frame.sort_values("id", kind="stable").reset_index(drop=True)


def load_type_map(prepared_csv: Path = config.NYC_CLEAN_CSV) -> dict[str, list[str]]:
    """Category -> sorted complaint types, read from the prepared data."""
    frame = pd.read_csv(prepared_csv, dtype=str, keep_default_na=False,
                        usecols=["category", "complaint_type_raw"])
    mapping = {category: sorted(group["complaint_type_raw"].unique())
               for category, group in frame.groupby("category")}
    if set(mapping) != set(category_mapping.CATEGORIES):
        raise ValueError(f"prepared categories {sorted(mapping)} differ from "
                         f"category_mapping.CATEGORIES")
    return mapping


def load_excluded_types(stats_json: Path = PREP_STATS_JSON) -> list[str]:
    """The excluded complaint types recorded when the data was prepared."""
    return sorted(json.loads(stats_json.read_text(encoding="utf-8"))["excluded_types"])


def frame_to_csv_bytes(frame: pd.DataFrame) -> bytes:
    """UTF-8 without BOM, \\n line endings, minimal quoting."""
    return frame.to_csv(index=False, lineterminator="\n").encode("utf-8")


def write_plan(path: Path = CELLS_CSV,
               prepared_csv: Path = config.NYC_CLEAN_CSV,
               stats_json: Path = PREP_STATS_JSON) -> pd.DataFrame:
    cells = plan_cells(load_type_map(prepared_csv), load_excluded_types(stats_json))
    content = frame_to_csv_bytes(cells)
    if path.exists():
        if path.read_bytes() == content:
            print(f"{path} is already up to date ({len(cells)} cells)")
            return cells
        raise SystemExit(f"refusing to replace {path}: its content differs from "
                         f"the plan. A changed plan is a new benchmark version.")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    print(f"wrote {path} ({len(cells)} cells)")
    return cells


def read_csv_text(path: Path) -> pd.DataFrame:
    """Read a benchmark CSV as text: UTF-8 with or without BOM, any line
    endings (Excel's "CSV UTF-8" adds a BOM and \\r\\n)."""
    return pd.read_csv(path, dtype=str, keep_default_na=False, encoding="utf-8-sig")


# --------------------------------------------------------------------------
# Validation
# --------------------------------------------------------------------------
def word_count(text: str) -> int:
    return sum(1 for token in str(text).split() if _HAS_ALNUM.search(token))


def has_email(text: str) -> bool:
    return bool(_EMAIL.search(str(text)))


def has_long_digit_run(text: str) -> bool:
    joined = _DIGIT_JOINER.sub("", str(text))
    return bool(_LONG_DIGITS.search(joined))


def demo_sentences() -> list[str]:
    """The ten demonstration sentences (demo_attribution.EXPECTED).

    Imported lazily: demo_attribution imports predict, but loads no model at
    import time.
    """
    import demo_attribution
    return list(demo_attribution.EXPECTED)


def load_prepared_texts(prepared_csv: Path = config.NYC_CLEAN_CSV) -> set[str]:
    frame = pd.read_csv(prepared_csv, dtype=str, keep_default_na=False,
                        usecols=["complaint_text"])
    return set(frame["complaint_text"].unique())


def _content_words(text: str) -> set[str]:
    from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS
    return {w for w in preprocessing.normalize_text(text).split()
            if w not in ENGLISH_STOP_WORDS}


@dataclass
class ValidationResult:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    missing_cells: list[str] = field(default_factory=list)
    relabelled: list[str] = field(default_factory=list)
    rows: int = 0

    @property
    def ok(self) -> bool:
        return not self.errors


def validate_frame(draft: pd.DataFrame, cells: pd.DataFrame,
                   prepared_texts: set[str],
                   demos: Sequence[str]) -> ValidationResult:
    """Check a draft frame. Returns every failure, not just the first."""
    result = ValidationResult(rows=len(draft))
    errors = result.errors

    columns = list(draft.columns)
    if sorted(columns) != sorted(DRAFT_COLUMNS) or len(columns) != len(DRAFT_COLUMNS):
        missing = [c for c in DRAFT_COLUMNS if c not in columns]
        extra = [c for c in columns if c not in DRAFT_COLUMNS]
        errors.append(f"columns: missing {missing}, unexpected {extra}")
        return result

    draft = draft.copy()
    for column in ("id", "half", "category", "complaint_type", "style", "owner_check"):
        draft[column] = draft[column].astype(str).str.strip()

    cell_index = {row["id"]: row for row in cells.to_dict("records")}
    valid_categories = set(category_mapping.CATEGORIES) | {NONE_LABEL}

    duplicated = draft.loc[draft["id"].duplicated(keep=False), "id"]
    for item_id in sorted(set(duplicated)):
        errors.append(f"{item_id}: id appears more than once")

    demo_norm = {preprocessing.normalize_text(s): s for s in demos}
    demo_words = [(s, _content_words(s)) for s in demos]
    seen_norm: dict[str, str] = {}

    for row in draft.to_dict("records"):
        item_id = row["id"] or "(blank id)"
        cell = cell_index.get(row["id"])
        if cell is None:
            errors.append(f"{item_id}: not a cell id")
        else:
            for column in ("half", "complaint_type", "style"):
                if row[column] != cell[column]:
                    errors.append(f"{item_id}: {column} {row[column]!r} differs from "
                                  f"the cell's {cell[column]!r}")
            if row["category"] != cell["category"] and row["category"] in valid_categories:
                result.relabelled.append(item_id)

        if row["category"] not in valid_categories:
            errors.append(f"{item_id}: category {row['category']!r} is not one of "
                          f"the 10 categories or {NONE_LABEL!r}")

        if row["owner_check"].lower() not in ("", "ok"):
            errors.append(f"{item_id}: owner_check must be empty or 'ok', "
                          f"got {row['owner_check']!r}")

        text = str(row["text"])
        if not text.strip():
            errors.append(f"{item_id}: text is blank")
            continue

        style = row["style"]
        if style in WORD_RANGES:
            low, high = WORD_RANGES[style]
            n = word_count(text)
            if not low <= n <= high:
                errors.append(f"{item_id}: {n} words, {style} needs {low}-{high}")
        elif cell is not None:
            errors.append(f"{item_id}: unknown style {style!r}")

        norm = preprocessing.normalize_text(text)
        if norm in prepared_texts:
            errors.append(f"{item_id}: normalised text equals a complaint_text "
                          f"in the prepared data")
        if norm in seen_norm:
            errors.append(f"{item_id}: normalised text equals {seen_norm[norm]}'s")
        else:
            seen_norm[norm] = item_id
        if norm in demo_norm:
            errors.append(f"{item_id}: is a demo sentence")
        else:
            words = _content_words(text)
            for sentence, demo_set in demo_words:
                union = words | demo_set
                if union and len(words & demo_set) / len(union) >= 0.5:
                    result.warnings.append(f"{item_id}: shares half or more of its "
                                           f"content words with the demo sentence "
                                           f"{sentence!r}")
        if has_email(text):
            errors.append(f"{item_id}: contains an email address")
        if has_long_digit_run(text):
            errors.append(f"{item_id}: contains a run of 7 or more digits")

    present = set(draft["id"])
    result.missing_cells = sorted(set(cell_index) - present)
    return result


def summarise(draft: pd.DataFrame, result: ValidationResult) -> str:
    lines = [f"rows: {result.rows}"]
    if result.ok and len(draft):
        table = (draft.assign(category=draft["category"].str.strip(),
                              half=draft["half"].str.strip())
                 .pivot_table(index="category", columns="half", values="id",
                              aggfunc="count", fill_value=0))
        table["total"] = table.sum(axis=1)
        lines.append("items per category and half:")
        lines.append(table.to_string())
        styles = (draft.assign(style=draft["style"].str.strip(),
                               half=draft["half"].str.strip())
                  .pivot_table(index="half", columns="style", values="id",
                               aggfunc="count", fill_value=0))
        lines.append("styles per half:")
        lines.append(styles.to_string())
        casual = sum(1 for t in draft["text"] if t == t.lower() or not re.search(r"[.!?]$", t.strip()))
        lines.append(f"all-lowercase or no final punctuation: {casual}")
        checked = int((draft["owner_check"].str.strip().str.lower() == "ok").sum())
        lines.append(f"owner_check ok: {checked} of {len(draft)}")
    lines.append(f"cells without a row: {len(result.missing_cells)}"
                 + (f" ({', '.join(result.missing_cells)})" if result.missing_cells else ""))
    lines.append(f"category differs from the cell: {len(result.relabelled)}"
                 + (f" ({', '.join(result.relabelled)})" if result.relabelled else ""))
    for warning in result.warnings:
        lines.append(f"WARNING {warning}")
    for error in result.errors:
        lines.append(f"FAIL {error}")
    lines.append("validation: " + ("PASSED" if result.ok else f"FAILED ({len(result.errors)} errors)"))
    return "\n".join(lines)


def validate_file(draft_path: Path, cells_path: Path = CELLS_CSV,
                  prepared_csv: Path = config.NYC_CLEAN_CSV,
                  demos: Sequence[str] | None = None) -> tuple[pd.DataFrame, ValidationResult]:
    draft = read_csv_text(draft_path)
    cells = read_csv_text(cells_path)
    result = validate_frame(draft, cells, load_prepared_texts(prepared_csv),
                            demo_sentences() if demos is None else demos)
    return draft, result


# --------------------------------------------------------------------------
# Owner review record
# --------------------------------------------------------------------------
REVIEW_FIELDS = ("approved_on", "draft_sha256_before_review", "method",
                 "owner_check_filled_by", "reviewed_by_owner",
                 "accepted_without_review", "deleted", "relabelled", "replacements")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_review(path: Path = REVIEW_JSON) -> dict:
    review = json.loads(path.read_text(encoding="utf-8"))
    missing = [f for f in REVIEW_FIELDS if f not in review]
    if missing:
        raise ValueError(f"review record {path} lacks {missing}")
    return review


def check_review(review: Mapping, ids: set[str]) -> list[str]:
    """Consistency of a review record with the ids of the draft it applies to.

    Every row is either reviewed by the owner or accepted without review,
    never both; deletions and relabels are decisions on reviewed rows.
    """
    errors: list[str] = []
    for name in ("reviewed_by_owner", "accepted_without_review", "deleted"):
        values = review[name]
        if len(values) != len(set(values)):
            errors.append(f"{name} lists an id twice")
    reviewed = set(review["reviewed_by_owner"])
    accepted = set(review["accepted_without_review"])
    deleted = set(review["deleted"])
    relabelled = dict(review["relabelled"])
    if reviewed & accepted:
        errors.append(f"ids both reviewed and accepted without review: {sorted(reviewed & accepted)}")
    if reviewed | accepted != ids:
        errors.append(f"draft ids not covered: {sorted(ids - reviewed - accepted)}; "
                      f"unknown ids: {sorted((reviewed | accepted) - ids)}")
    if not deleted <= reviewed:
        errors.append(f"deleted ids the owner did not review: {sorted(deleted - reviewed)}")
    if not set(relabelled) <= reviewed - deleted:
        errors.append(f"relabelled ids that are not reviewed and kept: "
                      f"{sorted(set(relabelled) - (reviewed - deleted))}")
    valid = set(category_mapping.CATEGORIES) | {NONE_LABEL}
    bad = {k: v for k, v in relabelled.items() if v not in valid}
    if bad:
        errors.append(f"relabels to an unknown category: {bad}")
    return errors


def apply_review(draft: pd.DataFrame, review: Mapping) -> pd.DataFrame:
    """The reviewed draft: deleted rows removed, relabels applied and "ok" in
    owner_check on every kept row. The input frame is not changed."""
    if (draft["owner_check"].astype(str).str.strip() != "").any():
        raise ValueError("the draft already has owner_check values")
    errors = check_review(review, set(draft["id"]))
    if errors:
        raise ValueError("; ".join(errors))
    out = draft.loc[~draft["id"].isin(set(review["deleted"]))].copy()
    for item_id, category in dict(review["relabelled"]).items():
        out.loc[out["id"] == item_id, "category"] = category
    out["owner_check"] = "ok"
    return out.reset_index(drop=True)


def apply_review_file(draft_path: Path = DRAFT_CSV,
                      review_path: Path = REVIEW_JSON) -> pd.DataFrame:
    raw = draft_path.read_bytes()
    review = load_review(review_path)
    if sha256_bytes(raw) != review["draft_sha256_before_review"]:
        raise SystemExit(f"refusing: {draft_path} is not the file the owner reviewed "
                         f"(sha256 {sha256_bytes(raw)} != "
                         f"{review['draft_sha256_before_review']})")
    reviewed = apply_review(read_csv_text(draft_path), review)
    draft_path.write_bytes(frame_to_csv_bytes(reviewed))
    print(f"applied {review_path.name} to {draft_path.name}: {len(reviewed)} rows kept, "
          f"{len(review['deleted'])} deleted, {len(review['relabelled'])} relabelled, "
          f"owner_check ok on every row")
    return reviewed


# --------------------------------------------------------------------------
# Lock
# --------------------------------------------------------------------------
def lock(draft_path: Path = DRAFT_CSV, cells_path: Path = CELLS_CSV,
         review_path: Path = REVIEW_JSON, out_dir: Path = V1_DIR,
         prepared_csv: Path = config.NYC_CLEAN_CSV,
         demos: Sequence[str] | None = None,
         now: str | None = None) -> dict:
    """Write the two halves and the manifest. Returns the manifest."""
    outputs = {name: out_dir / name for name in (DEV_NAME, SEALED_NAME, MANIFEST_NAME)}
    existing = [p.name for p in outputs.values() if p.exists()]
    if existing:
        raise SystemExit(f"refusing to overwrite {existing}: v1 is locked. "
                         f"A change makes a new version.")

    draft, result = validate_file(draft_path, cells_path, prepared_csv, demos)
    if not result.ok:
        raise SystemExit("refusing to lock: the draft fails validation:\n"
                         + "\n".join(result.errors))
    not_ok = draft.loc[draft["owner_check"].str.strip().str.lower() != "ok", "id"].tolist()
    if not_ok:
        raise SystemExit(f"refusing to lock: owner_check is not 'ok' on {len(not_ok)} rows: "
                         f"{not_ok[:10]}")

    review = load_review(review_path)
    kept = set(draft["id"])
    deleted = set(review["deleted"])
    errors = check_review(review, kept | deleted)
    expected_kept = (set(review["reviewed_by_owner"]) - deleted) | set(review["accepted_without_review"])
    if kept != expected_kept:
        errors.append("the draft's rows differ from the review record's kept rows")
    if sorted(deleted) != result.missing_cells:
        errors.append(f"cells without a row {result.missing_cells} differ from the "
                      f"recorded deletions {sorted(deleted)}")
    draft_categories = dict(zip(draft["id"], draft["category"].str.strip()))
    if set(result.relabelled) != set(review["relabelled"]) or any(
            draft_categories[i] != c for i, c in dict(review["relabelled"]).items()):
        errors.append(f"relabelled rows {result.relabelled} differ from the record "
                      f"{dict(review['relabelled'])}")
    if errors:
        raise SystemExit("refusing to lock: " + "; ".join(errors))

    frame = draft.assign(**{c: draft[c].str.strip() for c in
                            ("id", "half", "category", "complaint_type", "style")})
    halves = {}
    for half, name in HALF_FILES.items():
        part = (frame.loc[frame["half"] == half, LOCKED_COLUMNS]
                .sort_values("id", kind="stable").reset_index(drop=True))
        halves[name] = (part, frame_to_csv_bytes(part))

    counts = {category: {half: int(((frame["category"] == category) & (frame["half"] == half)).sum())
                         for half in HALVES}
              for category in sorted(set(category_mapping.CATEGORIES)) + [NONE_LABEL]}
    styles = {half: {style: int(((frame["half"] == half) & (frame["style"] == style)).sum())
                     for style in STYLES} for half in HALVES}
    reviewed_ids = sorted(review["reviewed_by_owner"])
    accepted_ids = sorted(review["accepted_without_review"])
    manifest = {
        "version": VERSION,
        "created_at_utc": now or datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "owner_approved_on": review["approved_on"],
        "seed": config.SEED,
        "items": {"total": len(frame), **{h: int((frame["half"] == h).sum()) for h in HALVES},
                  "in_scope": int((frame["category"] != NONE_LABEL).sum()),
                  "out_of_scope": int((frame["category"] == NONE_LABEL).sum())},
        "counts": counts,
        "styles": styles,
        "owner_relabelled": len(result.relabelled),
        "owner_relabelled_ids": sorted(result.relabelled),
        "owner_deleted_cells": len(result.missing_cells),
        "owner_deleted_ids": result.missing_cells,
        "replacements": review["replacements"],
        "review": {
            "method": review["method"],
            "owner_check_filled_by": review["owner_check_filled_by"],
            "reviewed_by_owner_count": len(reviewed_ids),
            "accepted_without_review_count": len(accepted_ids),
            "reviewed_by_owner": reviewed_ids,
            "accepted_without_review": accepted_ids,
            "record": review_path.name,
        },
        "drafting": DRAFTING_NOTE,
        "draft_sha256_before_review": review["draft_sha256_before_review"],
        "sha256": {
            "cells.csv": sha256_bytes(cells_path.read_bytes()),
            draft_path.name: sha256_bytes(draft_path.read_bytes()),
            review_path.name: sha256_bytes(review_path.read_bytes()),
            DEV_NAME: sha256_bytes(halves[DEV_NAME][1]),
            SEALED_NAME: sha256_bytes(halves[SEALED_NAME][1]),
        },
        "sealed_rule": SEALED_RULE,
    }

    out_dir.mkdir(parents=True, exist_ok=True)
    for name, (_, content) in halves.items():
        outputs[name].write_bytes(content)
    outputs[MANIFEST_NAME].write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"locked {VERSION}: {manifest['items']['dev']} dev + {manifest['items']['sealed']} "
          f"sealed items; manifest {outputs[MANIFEST_NAME]}")
    return manifest


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------
def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)

    p_plan = sub.add_parser("plan", help="write data/benchmark/v1/cells.csv")
    p_plan.add_argument("--out", type=Path, default=CELLS_CSV)

    p_val = sub.add_parser("validate", help="check a draft CSV")
    p_val.add_argument("csv", type=Path)
    p_val.add_argument("--cells", type=Path, default=CELLS_CSV)
    p_val.add_argument("--prepared", type=Path, default=config.NYC_CLEAN_CSV)

    p_rev = sub.add_parser("apply-review", help="apply the owner's review record to the draft")
    p_rev.add_argument("--draft", type=Path, default=DRAFT_CSV)
    p_rev.add_argument("--review", type=Path, default=REVIEW_JSON)

    p_lock = sub.add_parser("lock", help="write the halves and the manifest")
    p_lock.add_argument("--draft", type=Path, default=DRAFT_CSV)
    p_lock.add_argument("--cells", type=Path, default=CELLS_CSV)
    p_lock.add_argument("--review", type=Path, default=REVIEW_JSON)
    p_lock.add_argument("--out-dir", type=Path, default=V1_DIR)
    p_lock.add_argument("--prepared", type=Path, default=config.NYC_CLEAN_CSV)

    args = parser.parse_args(argv)
    if args.command == "plan":
        write_plan(args.out)
        return 0
    if args.command == "apply-review":
        apply_review_file(args.draft, args.review)
        return 0
    if args.command == "lock":
        lock(args.draft, args.cells, args.review, args.out_dir, args.prepared)
        return 0
    draft, result = validate_file(args.csv, args.cells, args.prepared)
    print(summarise(draft, result))
    return 0 if result.ok else 1


if __name__ == "__main__":
    sys.exit(main())
