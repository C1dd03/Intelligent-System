"""Paths and constants for the feedback service. Kept out of config.py so the
ML configuration file stays exactly as recorded in EXPERIMENT_CONFIG.md."""

from __future__ import annotations

from pathlib import Path

import config

FEEDBACK_DIR: Path = config.PROJECT_ROOT / "data" / "feedback"
DB_PATH: Path = FEEDBACK_DIR / "feedback.sqlite"
EXPORTS_DIR: Path = FEEDBACK_DIR / "exports"
STATIC_DIR: Path = Path(__file__).resolve().parent / "static"

HOST = "127.0.0.1"
PORT = 8765

CHANNELS = ("web", "mobile", "api", "test")
DECISIONS = ("confirmed", "corrected", "referred")
LABEL_QUALITY = ("single_review", "double_review", "adjudicated")

# Two normalised texts whose token sets overlap at least this much (Jaccard)
# are placed in the same duplicate group at export time, so a later split can
# keep them on one side -- the same guarantee train_models.verify_split gives
# for identical phrasings.
NEAR_DUPLICATE_JACCARD = 0.8
