"""Versioned export of human-labelled complaints.

What is exported: one row per complaint whose latest review is confirmed or
corrected, not excluded, and at or above the requested label quality. Referred
complaints are counted in the manifest but carry no label and are not rows.

Duplicate handling: each row gets a `duplicate_group`. Rows with identical
normalised text share a group; rows whose token sets overlap at Jaccard >=
settings.NEAR_DUPLICATE_JACCARD are joined into the same group (union-find).
A future training run must split by `duplicate_group` (GroupShuffleSplit or
GroupKFold), which is the same guarantee train_models.verify_split enforces
for the primary corpus. Nothing here trains anything.

Usage
-----
    python src/feedback/dataset.py --description "first export"
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from feedback import settings
from feedback.store import FeedbackStore


def text_hash(normalized_text: str) -> str:
    return hashlib.sha256(normalized_text.encode("utf-8")).hexdigest()[:16]


def duplicate_groups(texts: list[str], jaccard: float = settings.NEAR_DUPLICATE_JACCARD) -> list[str]:
    """Group id per text: identical texts and near-duplicates (token-set Jaccard
    >= threshold) share a group. O(n^2) in distinct texts; fine for the scale a
    feedback store reaches, and exact rather than approximate."""
    parent = list(range(len(texts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i, j):
        parent[find(i)] = find(j)

    tokens = [set(t.split()) for t in texts]
    first_index: dict[str, int] = {}
    for i, t in enumerate(texts):
        if t in first_index:
            union(i, first_index[t])
        else:
            first_index[t] = i
    distinct = list(first_index.items())
    for a in range(len(distinct)):
        ta, ia = tokens[distinct[a][1]], distinct[a][1]
        if not ta:
            continue
        for b in range(a + 1, len(distinct)):
            tb, ib = tokens[distinct[b][1]], distinct[b][1]
            if not tb:
                continue
            inter = len(ta & tb)
            if inter and inter / len(ta | tb) >= jaccard:
                union(ia, ib)
    roots = [find(i) for i in range(len(texts))]
    return [f"g{text_hash(texts[r])}" for r in roots]


def export_dataset(store: FeedbackStore, description: str = "", exports_dir: Path = settings.EXPORTS_DIR,
                   min_label_quality: str = "single_review", blind_only: bool = False) -> dict:
    exports_dir.mkdir(parents=True, exist_ok=True)
    records = store.labelled_records(min_label_quality=min_label_quality, include_excluded=False, blind_only=blind_only)
    labelled = [r for r in records if r["decision"] in ("confirmed", "corrected") and r["final_category"]]
    referred = [r for r in records if r["decision"] == "referred"]
    frame = pd.DataFrame(labelled)
    if not frame.empty:
        frame["text_hash"] = frame["normalized_text"].map(text_hash)
        frame["duplicate_group"] = duplicate_groups(frame["normalized_text"].tolist())
        frame["is_duplicate"] = frame.duplicated("duplicate_group", keep=False)
        frame["structured"] = frame["structured"].map(lambda s: json.dumps(s) if s else "")
    else:
        for col in ("text_hash", "duplicate_group", "is_duplicate"):
            frame[col] = []

    number = store.next_version_number()
    version_id = f"v{number:03d}"
    csv_path = exports_dir / f"labelled_complaints_{version_id}.csv"
    frame.to_csv(csv_path, index=False, encoding="utf-8")
    sha = hashlib.sha256(csv_path.read_bytes()).hexdigest()
    criteria = {"min_label_quality": min_label_quality, "blind_only": blind_only, "decisions": ["confirmed", "corrected"],
                "excluded_records": "omitted", "near_duplicate_jaccard": settings.NEAR_DUPLICATE_JACCARD}
    members = [{"complaint_id": r.complaint_id, "review_id": r.review_id, "final_category": r.final_category,
                "text_hash": r.text_hash, "duplicate_group": r.duplicate_group} for r in frame.itertuples()] if not frame.empty else []
    groups = int(frame["duplicate_group"].nunique()) if not frame.empty else 0
    store.record_dataset_version(number, description, criteria, members, csv_path, sha, groups)
    manifest = {
        "version_id": version_id, "created_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "description": description, "criteria": criteria, "file": str(csv_path), "sha256": sha,
        "records": len(labelled), "referred_not_exported": len(referred),
        "by_category": dict(Counter(r["final_category"] for r in labelled)),
        "by_decision": dict(Counter(r["decision"] for r in labelled)),
        "override_rows": sum(1 for r in labelled if r["override"]),
        "blind_rows": sum(1 for r in labelled if not r["suggestion_shown"]),
        "duplicate_groups": groups, "rows_in_duplicate_groups": int(frame["is_duplicate"].sum()) if not frame.empty else 0,
        "model_versions": sorted({r["model_version"] for r in labelled}),
        "note": ("Labels are human decisions recorded beside, never over, the model's prediction. Split any future "
                 "training by duplicate_group. This export does not train or change anything."),
    }
    (exports_dir / f"labelled_complaints_{version_id}.manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--description", default="")
    parser.add_argument("--min-label-quality", default="single_review", choices=settings.LABEL_QUALITY)
    parser.add_argument("--blind-only", action="store_true")
    parser.add_argument("--db", default=str(settings.DB_PATH))
    args = parser.parse_args()
    store = FeedbackStore(args.db)
    manifest = export_dataset(store, args.description, min_label_quality=args.min_label_quality, blind_only=args.blind_only)
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    raise SystemExit(main())
