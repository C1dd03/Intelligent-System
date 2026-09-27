"""End-to-end prediction: complaint text -> category -> service department.

    user complaint
          |
          v
    preprocessing.normalize_text     (identical to training)
          |
          v
    TF-IDF + classifier              (one saved sklearn Pipeline)
          |
          v
    predicted category  + confidence
          |
          v
    routing.route()                  (configurable lookup table)
          |
          v
    assigned service department

Confidence reporting
--------------------
The score returned is whatever the selected model genuinely supports, and its
nature is always labelled. Nothing is fabricated:

  probability            LogisticRegression / RandomForest -- native
                         `predict_proba`.
  calibrated_probability LinearSVC wrapped in CalibratedClassifierCV. These are
                         Platt-scaled decision-function margins, not native
                         probabilities.
  decision_margin        An uncalibrated LinearSVC. Higher means "further from
                         the decision boundary". NOT a probability and not
                         comparable across models -- so the low-confidence
                         threshold is NOT applied: the prediction is routed
                         normally and the raw margin is reported, labelled
                         `decision_margin`, never presented as a probability.
                         (The deployed model is calibrated, so this path is
                         not exercised in practice.)

Usage
-----
    python src/predict.py --demo
    python src/predict.py --text "there is a large pothole on the main road"
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

import config
import preprocessing
import routing

DEFAULT_MODEL = config.MODELS_PRIMARY / "complaint_pipeline.joblib"
DEFAULT_METADATA = config.MODELS_PRIMARY / "model_metadata.json"


class ComplaintRouter:
    """Loads the saved pipeline once and serves predictions."""

    def __init__(self, model_path: Path | None = None,
                 metadata_path: Path | None = None) -> None:
        self.model_path = Path(model_path or DEFAULT_MODEL)
        if not self.model_path.exists():
            raise FileNotFoundError(
                f"{self.model_path} not found. Run finalize_model.py first."
            )

        self.pipeline = joblib.load(self.model_path)

        metadata_path = Path(metadata_path or DEFAULT_METADATA)
        self.metadata = (
            json.loads(metadata_path.read_text(encoding="utf-8"))
            if metadata_path.exists() else {}
        )

        self.threshold = self.metadata.get(
            "low_confidence_threshold", config.LOW_CONFIDENCE_THRESHOLD
        )
        self.confidence_type = self.metadata.get("confidence_type", "unknown")
        self.categories = list(getattr(self.pipeline, "classes_", []))

    # -- internals ---------------------------------------------------------
    def _score(self, text: str) -> tuple[str, float | None, str]:
        """Return (category, confidence, confidence_type) for one text."""
        if hasattr(self.pipeline, "predict_proba"):
            probabilities = self.pipeline.predict_proba([text])[0]
            index = int(np.argmax(probabilities))
            category = self.pipeline.classes_[index]
            kind = self.metadata.get("confidence_type", "probability")
            return category, float(probabilities[index]), kind

        if hasattr(self.pipeline, "decision_function"):
            scores = self.pipeline.decision_function([text])
            scores = np.atleast_2d(scores)[0]
            index = int(np.argmax(scores))
            category = self.pipeline.classes_[index]
            # Deliberately NOT squashed into 0-1. Presenting a raw margin as a
            # probability would be exactly the fake confidence score the brief
            # forbids.
            return category, float(scores[index]), "decision_margin"

        return self.pipeline.predict([text])[0], None, "unavailable"

    # -- public API --------------------------------------------------------
    def predict(self, complaint: str) -> dict:
        """Classify one complaint and assign a department."""
        normalized = preprocessing.normalize_text(complaint)

        # Guard before touching the model: empty input has no valid prediction.
        if len(normalized) < config.MIN_TEXT_LENGTH:
            return {
                "complaint": complaint,
                "normalized_text": normalized,
                "predicted_category": None,
                "confidence": None,
                "confidence_type": "not_applicable",
                "assigned_department": routing.FALLBACK_DEPARTMENT,
                "needs_manual_review": True,
                "reason": "complaint text is empty or too short to classify",
            }

        category, confidence, kind = self._score(normalized)

        low_confidence = (
            kind in {"probability", "calibrated_probability"}
            and confidence is not None
            and confidence < self.threshold
        )

        if low_confidence:
            return {
                "complaint": complaint,
                "normalized_text": normalized,
                "predicted_category": category,
                "confidence": confidence,
                "confidence_type": kind,
                "assigned_department": routing.FALLBACK_DEPARTMENT,
                "needs_manual_review": True,
                "reason": (
                    f"confidence {confidence:.3f} is below the "
                    f"{self.threshold:.2f} threshold"
                ),
            }

        return {
            "complaint": complaint,
            "normalized_text": normalized,
            "predicted_category": category,
            "confidence": confidence,
            "confidence_type": kind,
            "assigned_department": routing.route(category),
            "needs_manual_review": False,
            "reason": None,
        }

    def predict_batch(self, complaints) -> pd.DataFrame:
        return pd.DataFrame([self.predict(c) for c in complaints])


# -- functional wrapper ----------------------------------------------------
_SHARED: ComplaintRouter | None = None


def classify_and_route(complaint: str) -> dict:
    """Convenience entry point that reuses one loaded model."""
    global _SHARED
    if _SHARED is None:
        _SHARED = ComplaintRouter()
    return _SHARED.predict(complaint)


# -- demonstration ---------------------------------------------------------
# FUNCTIONAL DEMONSTRATION EXAMPLES.
#
# These are hand-written by the project author to exercise the end-to-end path.
# They are NOT drawn from the dataset and are NOT evidence of accuracy. The
# measured results come only from the held-out test sets in
# reports/metrics/model_comparison.md.
#
# They also honestly expose a known limitation: the model is trained on short
# controlled-vocabulary picklist text, so natural sentences like these are
# out-of-distribution for it. Where they fail, that failure is the finding.
DEMO_COMPLAINTS = [
    "there is a large pothole on the main road near the bus stop",
    "the street light on the corner of our block has been out for a week",
    "garbage has not been collected from our building for three days",
    "water is leaking from a burst pipe in the hallway of our apartment building",
    "a tree branch has fallen down and is blocking the sidewalk",
    "rats were seen near the trash bins behind the restaurant",
    "loud music from the next building every night",
    "a car has been parked in front of the driveway for days",
    "someone spray painted the wall of the store on our street",
    "asdfgh qwerty zxcvb",
]


def _print_result(result: dict) -> None:
    print(f"\n  Complaint : {result['complaint']}")

    category = result["predicted_category"] or "-"
    print(f"  Category  : {category}")

    if result["confidence"] is None:
        print(f"  Confidence: n/a ({result['confidence_type']})")
    elif result["confidence_type"] == "decision_margin":
        print(f"  Confidence: {result['confidence']:.3f} "
              f"(decision margin -- NOT a probability)")
    else:
        print(f"  Confidence: {result['confidence']:.3f} "
              f"({result['confidence_type']})")

    print(f"  Department: {result['assigned_department']}")
    if result["needs_manual_review"]:
        print(f"  ** manual review: {result['reason']}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--text", help="classify a single complaint")
    parser.add_argument("--demo", action="store_true",
                        help="run the functional demonstration examples")
    parser.add_argument("--model", type=Path, default=None)
    args = parser.parse_args()

    if not args.text and not args.demo:
        parser.error("pass --text or --demo")

    # A non-default model must never silently borrow the primary model's
    # threshold and confidence type: look for its metadata beside it.
    metadata = args.model.parent / "model_metadata.json" if args.model else None

    try:
        router = ComplaintRouter(model_path=args.model, metadata_path=metadata)
    except FileNotFoundError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print(f"Model: {router.model_path.name}")
    print(f"Confidence type: {router.confidence_type}   "
          f"Threshold: {router.threshold}")
    print(f"Categories: {len(router.categories)}")

    if args.text:
        _print_result(router.predict(args.text))
        return 0

    print("\n" + "=" * 72)
    print("FUNCTIONAL DEMONSTRATION EXAMPLES")
    print("Hand-written inputs. Not dataset evaluation -- see")
    print("reports/metrics/model_comparison.md for measured performance.")
    print("=" * 72)

    for complaint in DEMO_COMPLAINTS:
        _print_result(router.predict(complaint))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
