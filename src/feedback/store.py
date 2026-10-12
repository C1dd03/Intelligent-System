"""FeedbackStore: every read and write against the feedback database.

The store knows nothing about the model. It receives the router's prediction
dict plus a model identity, and it uses `routing.route` -- the same table the
router uses -- to derive the department for a human's final category.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

import routing
from feedback import schema, settings


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _new_id() -> str:
    return uuid.uuid4().hex


def _row(r: sqlite3.Row | None) -> dict | None:
    if r is None:
        return None
    d = dict(r)
    for key in ("needs_manual_review", "category_changed", "department_changed", "override",
                "suggestion_shown", "excluded", "pii_flag"):
        if key in d and d[key] is not None:
            d[key] = bool(d[key])
    if "structured_json" in d:
        d["structured"] = json.loads(d.pop("structured_json")) if d["structured_json"] else None
    return d


class FeedbackStore:
    def __init__(self, db_path: Path | str = settings.DB_PATH):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(self.db_path), check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(schema.DDL)

    def close(self) -> None:
        self.conn.close()

    # ------------------------------------------------------------------ writes
    def add_complaint(self, raw_text: str, channel: str, structured: dict | None = None,
                      submitted_at_utc: str | None = None, pii_flag: bool = False) -> str:
        if not isinstance(raw_text, str) or not raw_text.strip():
            raise ValueError("raw_text must be a non-empty string")
        if channel not in settings.CHANNELS:
            raise ValueError(f"channel must be one of {settings.CHANNELS}")
        complaint_id = _new_id()
        self.conn.execute(
            "INSERT INTO complaints (complaint_id, submitted_at_utc, channel, raw_text, structured_json, pii_flag, created_at_utc)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (complaint_id, submitted_at_utc or _now(), channel, raw_text,
             json.dumps(structured) if structured else None, int(bool(pii_flag)), _now()),
        )
        return complaint_id

    def add_prediction(self, complaint_id: str, result: dict, model: dict, latency_ms: float | None = None) -> str:
        """`result` is predict.ComplaintRouter.predict(...) verbatim; `model` carries
        model_version, model_artifact_sha256, model_name, threshold_used, model_input_text."""
        prediction_id = _new_id()
        self.conn.execute(
            "INSERT INTO predictions (prediction_id, complaint_id, model_version, model_artifact_sha256, model_name,"
            " threshold_used, model_input_text, normalized_text, predicted_category, confidence, confidence_type,"
            " needs_manual_review, review_reason, predicted_department, latency_ms, predicted_at_utc)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (prediction_id, complaint_id, model["model_version"], model["model_artifact_sha256"], model["model_name"],
             model.get("threshold_used"), model["model_input_text"], result.get("normalized_text", ""),
             result.get("predicted_category"), result.get("confidence"), result.get("confidence_type", "unknown"),
             int(bool(result.get("needs_manual_review"))), result.get("reason"),
             result["assigned_department"], latency_ms, _now()),
        )
        return prediction_id

    def add_review(self, complaint_id: str, decision: str, reviewer_id: str, final_category: str | None = None,
                   correction_note: str | None = None, suggestion_shown: bool = True,
                   label_quality: str = "single_review") -> str:
        """Record a human decision against the LATEST prediction for the complaint.

        confirmed  -> final_category = predicted_category (which must exist)
        corrected  -> final_category given, must be a known category and differ from the prediction
        referred   -> no category; department = routing fallback
        The department is always derived with routing.route(final_category).
        """
        if decision not in settings.DECISIONS:
            raise ValueError(f"decision must be one of {settings.DECISIONS}")
        if label_quality not in settings.LABEL_QUALITY:
            raise ValueError(f"label_quality must be one of {settings.LABEL_QUALITY}")
        if not reviewer_id or not str(reviewer_id).strip():
            raise ValueError("reviewer_id is required")
        prediction = self.latest_prediction(complaint_id)
        if prediction is None:
            raise ValueError(f"complaint {complaint_id} has no prediction to review")

        if decision == "confirmed":
            if prediction["predicted_category"] is None:
                raise ValueError("cannot confirm a prediction that has no category; use referred or corrected")
            if final_category not in (None, prediction["predicted_category"]):
                raise ValueError("confirmed must not carry a different category; use corrected")
            final_category = prediction["predicted_category"]
        elif decision == "corrected":
            if final_category is None:
                raise ValueError("corrected requires final_category")
            if final_category not in routing.known_categories():
                raise ValueError(f"unknown category {final_category!r}; known: {routing.known_categories()}")
            if final_category == prediction["predicted_category"]:
                raise ValueError("corrected category equals the prediction; use confirmed")
        else:  # referred
            if final_category is not None:
                raise ValueError("referred must not carry a category")

        final_department = routing.route(final_category)
        category_changed = final_category != prediction["predicted_category"]
        department_changed = final_department != prediction["predicted_department"]
        override = category_changed or department_changed
        review_id = _new_id()
        self.conn.execute(
            "INSERT INTO reviews (review_id, complaint_id, prediction_id, decision, final_category, final_department,"
            " category_changed, department_changed, override, reviewer_id, reviewed_at_utc, correction_note,"
            " suggestion_shown, label_quality, excluded, exclusion_reason, created_at_utc)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)",
            (review_id, complaint_id, prediction["prediction_id"], decision, final_category, final_department,
             int(category_changed), int(department_changed), int(override), str(reviewer_id), _now(),
             correction_note, int(bool(suggestion_shown)), label_quality, _now()),
        )
        return review_id

    def exclude_review(self, review_id: str, reason: str) -> None:
        if not reason or not reason.strip():
            raise ValueError("an exclusion reason is required")
        cur = self.conn.execute("UPDATE reviews SET excluded = 1, exclusion_reason = ? WHERE review_id = ?", (reason, review_id))
        if cur.rowcount == 0:
            raise ValueError(f"unknown review {review_id}")

    def set_label_quality(self, review_id: str, label_quality: str) -> None:
        if label_quality not in settings.LABEL_QUALITY:
            raise ValueError(f"label_quality must be one of {settings.LABEL_QUALITY}")
        cur = self.conn.execute("UPDATE reviews SET label_quality = ? WHERE review_id = ?", (label_quality, review_id))
        if cur.rowcount == 0:
            raise ValueError(f"unknown review {review_id}")

    def assign_blind(self, complaint_id: str, assigned_by: str) -> None:
        """Mark a complaint for blind labelling: the API then withholds the
        prediction until a review exists, and the review records suggestion_shown = 0."""
        if self.get_complaint_row(complaint_id) is None:
            raise ValueError(f"unknown complaint {complaint_id}")
        self.conn.execute("INSERT OR IGNORE INTO blind_assignments (complaint_id, assigned_at_utc, assigned_by) VALUES (?, ?, ?)",
                          (complaint_id, _now(), str(assigned_by)))

    def record_reveal(self, complaint_id: str, revealed_by: str) -> None:
        """Record that `revealed_by` was shown the withheld suggestion of a blind,
        unreviewed complaint; their later review then has suggestion_shown = 1."""
        if not revealed_by or not str(revealed_by).strip():
            raise ValueError("revealed_by is required")
        self.conn.execute("INSERT INTO prediction_reveals (complaint_id, revealed_by, revealed_at_utc) VALUES (?, ?, ?)",
                          (complaint_id, str(revealed_by), _now()))

    # ------------------------------------------------------------------- reads
    def get_complaint_row(self, complaint_id: str) -> dict | None:
        return _row(self.conn.execute("SELECT * FROM complaints WHERE complaint_id = ?", (complaint_id,)).fetchone())

    def latest_prediction(self, complaint_id: str) -> dict | None:
        return _row(self.conn.execute(
            "SELECT * FROM predictions WHERE complaint_id = ? ORDER BY predicted_at_utc DESC, rowid DESC LIMIT 1",
            (complaint_id,)).fetchone())

    def predictions(self, complaint_id: str) -> list[dict]:
        return [_row(r) for r in self.conn.execute(
            "SELECT * FROM predictions WHERE complaint_id = ? ORDER BY predicted_at_utc, rowid", (complaint_id,))]

    def reviews(self, complaint_id: str) -> list[dict]:
        return [_row(r) for r in self.conn.execute(
            "SELECT * FROM reviews WHERE complaint_id = ? ORDER BY reviewed_at_utc, rowid", (complaint_id,))]

    def latest_review(self, complaint_id: str) -> dict | None:
        return _row(self.conn.execute(
            "SELECT * FROM reviews WHERE complaint_id = ? ORDER BY reviewed_at_utc DESC, rowid DESC LIMIT 1",
            (complaint_id,)).fetchone())

    def is_blind(self, complaint_id: str) -> bool:
        return self.conn.execute("SELECT 1 FROM blind_assignments WHERE complaint_id = ?", (complaint_id,)).fetchone() is not None

    def has_revealed(self, complaint_id: str, person: str) -> bool:
        return self.conn.execute("SELECT 1 FROM prediction_reveals WHERE complaint_id = ? AND revealed_by = ?",
                                 (complaint_id, str(person))).fetchone() is not None

    def get_record(self, complaint_id: str, reveal_prediction: bool = True) -> dict | None:
        """The complaint with its prediction history and reviews. When the
        complaint is assigned for blind labelling and has no review yet, the
        prediction is withheld unless reveal_prediction is True."""
        complaint = self.get_complaint_row(complaint_id)
        if complaint is None:
            return None
        reviews = self.reviews(complaint_id)
        blind = self.is_blind(complaint_id)
        withhold = blind and not reviews and not reveal_prediction
        record = {
            "complaint": complaint,
            "blind": blind,
            "prediction_withheld": withhold,
            "prediction": None if withhold else self.latest_prediction(complaint_id),
            "predictions": [] if withhold else self.predictions(complaint_id),
            "reviews": reviews,
            "latest_review": reviews[-1] if reviews else None,
            "status": "reviewed" if reviews else "pending",
        }
        return record

    def list_complaints(self, status: str = "pending", limit: int = 50) -> list[dict]:
        if status == "pending":
            sql = ("SELECT c.complaint_id FROM complaints c WHERE NOT EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id)"
                   " ORDER BY c.submitted_at_utc DESC LIMIT ?")
        elif status == "reviewed":
            sql = ("SELECT c.complaint_id FROM complaints c WHERE EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id)"
                   " ORDER BY c.submitted_at_utc DESC LIMIT ?")
        else:
            sql = "SELECT complaint_id FROM complaints ORDER BY submitted_at_utc DESC LIMIT ?"
        ids = [r["complaint_id"] for r in self.conn.execute(sql, (int(limit),))]
        return [self.get_record(i, reveal_prediction=False) for i in ids]

    def stats(self) -> dict:
        q = lambda sql, *p: self.conn.execute(sql, p).fetchone()[0]
        total = q("SELECT COUNT(*) FROM complaints")
        reviewed = q("SELECT COUNT(DISTINCT complaint_id) FROM reviews")
        latest = ("SELECT r.* FROM reviews r JOIN (SELECT complaint_id, MAX(reviewed_at_utc || rowid) k FROM reviews GROUP BY complaint_id) m"
                  " ON m.complaint_id = r.complaint_id AND (r.reviewed_at_utc || r.rowid) = m.k")
        rows = [dict(r) for r in self.conn.execute(latest)]
        by_decision = {d: sum(1 for r in rows if r["decision"] == d) for d in settings.DECISIONS}
        overrides = sum(1 for r in rows if r["override"])
        # Latest reviews made without seeing the suggestion are independent labels, not
        # confirmations of a visible suggestion: counted apart (by_decision still holds all).
        blind = [r for r in rows if not r["suggestion_shown"]]
        return {
            "complaints": total, "reviewed": reviewed, "pending": total - reviewed,
            "decisions": by_decision,
            "blind_labels": {"matched": sum(1 for r in blind if r["decision"] == "confirmed"),
                             "differed": sum(1 for r in blind if r["decision"] == "corrected"),
                             "referred": sum(1 for r in blind if r["decision"] == "referred")},
            "with_suggestion_shown": {d: sum(1 for r in rows if r["suggestion_shown"] and r["decision"] == d)
                                      for d in settings.DECISIONS},
            "override_rate": round(overrides / len(rows), 4) if rows else None,
            "blind_assigned": q("SELECT COUNT(*) FROM blind_assignments"),
            "excluded": sum(1 for r in rows if r["excluded"]),
            "dataset_versions": q("SELECT COUNT(*) FROM dataset_versions"),
            "model_versions_seen": [r[0] for r in self.conn.execute("SELECT DISTINCT model_version FROM predictions")],
        }

    def labelled_records(self, min_label_quality: str = "single_review", include_excluded: bool = False,
                         blind_only: bool = False) -> list[dict]:
        """One row per complaint: its latest review joined to the prediction that
        review was made against. Only confirmed / corrected decisions carry a
        label; referred ones are returned with final_category None so callers
        can count them, and are dropped from the labelled export."""
        order = {q: i for i, q in enumerate(settings.LABEL_QUALITY)}
        out = []
        for cid in [r["complaint_id"] for r in self.conn.execute("SELECT complaint_id FROM complaints ORDER BY submitted_at_utc")]:
            review = self.latest_review(cid)
            if review is None:
                continue
            if review["excluded"] and not include_excluded:
                continue
            if order[review["label_quality"]] < order[min_label_quality]:
                continue
            if blind_only and review["suggestion_shown"]:
                continue
            prediction = _row(self.conn.execute("SELECT * FROM predictions WHERE prediction_id = ?", (review["prediction_id"],)).fetchone())
            complaint = self.get_complaint_row(cid)
            out.append({
                "complaint_id": cid, "submitted_at_utc": complaint["submitted_at_utc"], "channel": complaint["channel"],
                "raw_text": complaint["raw_text"], "normalized_text": prediction["normalized_text"],
                "model_input_text": prediction["model_input_text"], "structured": complaint["structured"],
                "pii_flag": complaint["pii_flag"],
                "predicted_category": prediction["predicted_category"], "confidence": prediction["confidence"],
                "confidence_type": prediction["confidence_type"], "needs_manual_review": prediction["needs_manual_review"],
                "predicted_department": prediction["predicted_department"], "model_version": prediction["model_version"],
                "threshold_used": prediction["threshold_used"],
                "decision": review["decision"], "final_category": review["final_category"],
                "final_department": review["final_department"], "override": review["override"],
                "reviewer_id": review["reviewer_id"], "reviewed_at_utc": review["reviewed_at_utc"],
                "suggestion_shown": review["suggestion_shown"], "label_quality": review["label_quality"],
                "review_id": review["review_id"], "excluded": review["excluded"], "exclusion_reason": review["exclusion_reason"],
            })
        return out

    # ------------------------------------------------------------ datasets
    def next_version_number(self) -> int:
        return int(self.conn.execute("SELECT COALESCE(MAX(version_number), 0) + 1 FROM dataset_versions").fetchone()[0])

    def record_dataset_version(self, version_number: int, description: str, criteria: dict, members: list[dict],
                               file_path: Path, sha256: str, duplicate_groups: int) -> str:
        version_id = f"v{version_number:03d}"
        self.conn.execute(
            "INSERT INTO dataset_versions (version_id, version_number, created_at_utc, description, criteria_json,"
            " record_count, duplicate_groups, file_path, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (version_id, version_number, _now(), description, json.dumps(criteria), len(members), duplicate_groups,
             str(file_path), sha256))
        self.conn.executemany(
            "INSERT INTO dataset_members (version_id, complaint_id, review_id, final_category, text_hash, duplicate_group)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            [(version_id, m["complaint_id"], m["review_id"], m["final_category"], m["text_hash"], m["duplicate_group"]) for m in members])
        return version_id

    def dataset_versions(self) -> list[dict]:
        return [dict(r) for r in self.conn.execute("SELECT * FROM dataset_versions ORDER BY version_number")]
