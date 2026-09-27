"""Thin adapter around the repository's predict.ComplaintRouter.

Responsibilities, and nothing more:
  * verify the artifact hashes against the manifest, then load the router once;
  * compute the model identity the same way src/feedback/service.py does;
  * rename the router's result keys to the contract's names and add timing.

It does not re-implement preprocessing, scoring, thresholding or routing, and
it imports no training code. The router is used exactly as src/predict.py's
command line uses it.
"""

from __future__ import annotations

import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from ..config import Settings
from ..core.artifact import VerifiedArtifact, verify_artifact


def _import_router_class(src_path: Path):
    """Import predict.ComplaintRouter from the repository's src/ directory."""
    if str(src_path) not in sys.path:
        sys.path.insert(0, str(src_path))
    import predict  # noqa: WPS433  (repository module, imported unchanged)

    return predict.ComplaintRouter


class PredictionService:
    def __init__(self, router, verified: VerifiedArtifact) -> None:
        self.router = router
        self.verified = verified
        meta = router.metadata
        selected = str(meta.get("selected_model", "unknown"))
        # Same construction as src/feedback/service.py ComplaintService.model_identity.
        self.model_identity = {
            "model_name": selected,
            "model_version": f"{selected}@{meta.get('created_at_utc', 'unknown')}",
            "model_artifact_sha256": verified.model_sha256,
            "threshold_used": router.threshold,
            "confidence_type": router.confidence_type,
        }

    @classmethod
    def create(cls, settings: Settings) -> "PredictionService":
        verified = verify_artifact(settings.model_path, settings.metadata_path, settings.manifest_path)
        router_class = _import_router_class(settings.src_path)
        router = router_class(model_path=settings.model_path, metadata_path=settings.metadata_path)
        return cls(router, verified)

    # ---------------------------------------------------------------- API
    def predict(self, text: str) -> dict:
        started = time.perf_counter()
        result = self.router.predict(text)
        latency_ms = (time.perf_counter() - started) * 1000.0
        return {
            **self.model_identity,
            "model_input_text": result["complaint"],
            "normalized_text": result["normalized_text"],
            "predicted_category": result["predicted_category"],
            "confidence": result["confidence"],
            # The router labels the score it returns; on the empty-text path it
            # says not_applicable, otherwise it is the metadata's confidence type.
            "confidence_type": result["confidence_type"],
            "needs_manual_review": result["needs_manual_review"],
            "review_reason": result["reason"],
            "predicted_department": result["assigned_department"],
            "latency_ms": round(latency_ms, 3),
            "predicted_at_utc": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
        }

    def model_info(self) -> dict:
        return {
            **self.model_identity,
            "model_metadata_sha256": self.verified.metadata_sha256,
            "created_at_utc": self.router.metadata.get("created_at_utc"),
            "categories": [str(c) for c in self.router.categories],
            "verified_against_manifest": True,
        }
