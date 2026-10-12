"""ComplaintService: the deployed router + the feedback store.

The router is used exactly as predict.py uses it. The service adds model
identity (name, metadata timestamp, artifact hash), timing, and persistence.
It contains no training code and imports none.
"""

from __future__ import annotations

import hashlib
import time
from pathlib import Path

import predict
import routing
from feedback import settings
from feedback.store import FeedbackStore


def artifact_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class ComplaintService:
    def __init__(self, router: predict.ComplaintRouter | None = None, store: FeedbackStore | None = None):
        self.router = router or predict.ComplaintRouter()
        self.store = store or FeedbackStore(settings.DB_PATH)
        meta = self.router.metadata
        self.model_identity = {
            "model_name": str(meta.get("selected_model", "unknown")),
            "model_version": f"{meta.get('selected_model', 'unknown')}@{meta.get('created_at_utc', 'unknown')}",
            "model_artifact_sha256": artifact_sha256(self.router.model_path),
            "threshold_used": self.router.threshold,
            "confidence_type": self.router.confidence_type,
        }

    # ---------------------------------------------------------------- flow
    def submit(self, raw_text: str, channel: str = "web", structured: dict | None = None,
               pii_flag: bool = False) -> dict:
        """Store the complaint, predict with the unchanged router, store the
        prediction, and return the full record.

        The model input is the raw text as typed. Structured fields (e.g. a
        location picked from a list) are stored beside it but are NOT appended
        to the model input: doing so would change what the model sees and is a
        separate decision (see README, Feedback capture)."""
        complaint_id = self.store.add_complaint(raw_text, channel, structured, pii_flag=pii_flag)
        started = time.perf_counter()
        result = self.router.predict(raw_text)
        latency_ms = (time.perf_counter() - started) * 1000
        self.store.add_prediction(complaint_id, result, {**self.model_identity, "model_input_text": raw_text}, latency_ms)
        return self.store.get_record(complaint_id, reveal_prediction=True)

    def review(self, complaint_id: str, decision: str, reviewer_id: str, final_category: str | None = None,
               correction_note: str | None = None, label_quality: str = "single_review") -> dict:
        """Record the human decision. suggestion_shown is False when the
        complaint was assigned for blind labelling, had no earlier review, and
        this reviewer did not reveal the withheld suggestion before deciding."""
        blind = (self.store.is_blind(complaint_id) and not self.store.reviews(complaint_id)
                 and not self.store.has_revealed(complaint_id, reviewer_id))
        self.store.add_review(complaint_id, decision, reviewer_id, final_category=final_category,
                              correction_note=correction_note, suggestion_shown=not blind,
                              label_quality=label_quality)
        return self.store.get_record(complaint_id, reveal_prediction=True)

    def record(self, complaint_id: str, reveal_prediction: bool = False, revealed_by: str | None = None) -> dict | None:
        """The record; with reveal_prediction a withheld suggestion is shown. A
        reveal that actually shows something withheld is recorded against
        `revealed_by` (required then), so that person's review counts as having
        seen the suggestion."""
        if reveal_prediction and self.store.is_blind(complaint_id) and not self.store.reviews(complaint_id):
            self.store.record_reveal(complaint_id, revealed_by or "")
        return self.store.get_record(complaint_id, reveal_prediction=reveal_prediction)

    def categories(self) -> list[dict]:
        return [{"category": c, "department": routing.route(c)} for c in routing.known_categories()]

    def health(self) -> dict:
        return {
            "status": "ok",
            **self.model_identity,
            "categories": len(self.router.categories),
            "database": str(self.store.db_path),
            "retraining": "not performed by this service",
        }
