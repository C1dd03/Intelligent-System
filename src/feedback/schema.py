"""SQLite schema for feedback capture.

Three facts per complaint, each in its own table and never merged:

    complaints    what was submitted, exactly as submitted
    predictions   what the deployed model said, with model identity -- IMMUTABLE
    reviews       what the human decided -- APPEND-ONLY; the decision columns
                  are immutable, only data-quality columns (label_quality,
                  excluded, exclusion_reason) may change

plus dataset_versions / dataset_members for versioned exports, and
blind_assignments with prediction_reveals for the blind-labelling workflow
(who was shown a withheld suggestion before deciding; append-only).
"""

from __future__ import annotations

DDL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS complaints (
    complaint_id      TEXT PRIMARY KEY,
    submitted_at_utc  TEXT NOT NULL,
    channel           TEXT NOT NULL,
    raw_text          TEXT NOT NULL,
    structured_json   TEXT,
    pii_flag          INTEGER NOT NULL DEFAULT 0,
    created_at_utc    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS predictions (
    prediction_id          TEXT PRIMARY KEY,
    complaint_id           TEXT NOT NULL REFERENCES complaints(complaint_id),
    model_version          TEXT NOT NULL,
    model_artifact_sha256  TEXT NOT NULL,
    model_name             TEXT NOT NULL,
    threshold_used         REAL,
    model_input_text       TEXT NOT NULL,
    normalized_text        TEXT NOT NULL,
    predicted_category     TEXT,
    confidence             REAL,
    confidence_type        TEXT NOT NULL,
    needs_manual_review    INTEGER NOT NULL,
    review_reason          TEXT,
    predicted_department   TEXT NOT NULL,
    latency_ms             REAL,
    predicted_at_utc       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS predictions_by_complaint ON predictions(complaint_id, predicted_at_utc);

-- The ML prediction is historical evidence: it can be added to, never changed.
CREATE TRIGGER IF NOT EXISTS predictions_no_update BEFORE UPDATE ON predictions
BEGIN SELECT RAISE(ABORT, 'predictions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS predictions_no_delete BEFORE DELETE ON predictions
BEGIN SELECT RAISE(ABORT, 'predictions are immutable'); END;

CREATE TABLE IF NOT EXISTS reviews (
    review_id           TEXT PRIMARY KEY,
    complaint_id        TEXT NOT NULL REFERENCES complaints(complaint_id),
    prediction_id       TEXT NOT NULL REFERENCES predictions(prediction_id),
    decision            TEXT NOT NULL CHECK (decision IN ('confirmed', 'corrected', 'referred')),
    final_category      TEXT,
    final_department    TEXT NOT NULL,
    category_changed    INTEGER NOT NULL,
    department_changed  INTEGER NOT NULL,
    override            INTEGER NOT NULL,
    reviewer_id         TEXT NOT NULL,
    reviewed_at_utc     TEXT NOT NULL,
    correction_note     TEXT,
    suggestion_shown    INTEGER NOT NULL DEFAULT 1,
    label_quality       TEXT NOT NULL DEFAULT 'single_review'
                        CHECK (label_quality IN ('single_review', 'double_review', 'adjudicated')),
    excluded            INTEGER NOT NULL DEFAULT 0,
    exclusion_reason    TEXT,
    created_at_utc      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reviews_by_complaint ON reviews(complaint_id, reviewed_at_utc);

-- A decision, once made, is part of the record. A change of mind is a new row.
CREATE TRIGGER IF NOT EXISTS reviews_decision_immutable BEFORE UPDATE OF
    complaint_id, prediction_id, decision, final_category, final_department,
    category_changed, department_changed, override, reviewer_id,
    reviewed_at_utc, correction_note, suggestion_shown, created_at_utc
ON reviews
BEGIN SELECT RAISE(ABORT, 'review decisions are immutable; add a new review'); END;
CREATE TRIGGER IF NOT EXISTS reviews_no_delete BEFORE DELETE ON reviews
BEGIN SELECT RAISE(ABORT, 'reviews are append-only'); END;

CREATE TABLE IF NOT EXISTS blind_assignments (
    complaint_id     TEXT PRIMARY KEY REFERENCES complaints(complaint_id),
    assigned_at_utc  TEXT NOT NULL,
    assigned_by      TEXT NOT NULL
);

-- A withheld suggestion that someone chose to see. A review by that person is
-- then recorded with suggestion_shown = 1, because they saw it before deciding.
CREATE TABLE IF NOT EXISTS prediction_reveals (
    complaint_id     TEXT NOT NULL REFERENCES complaints(complaint_id),
    revealed_by      TEXT NOT NULL,
    revealed_at_utc  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS prediction_reveals_by_complaint ON prediction_reveals(complaint_id, revealed_by);
CREATE TRIGGER IF NOT EXISTS prediction_reveals_no_update BEFORE UPDATE ON prediction_reveals
BEGIN SELECT RAISE(ABORT, 'reveals are append-only'); END;
CREATE TRIGGER IF NOT EXISTS prediction_reveals_no_delete BEFORE DELETE ON prediction_reveals
BEGIN SELECT RAISE(ABORT, 'reveals are append-only'); END;

CREATE TABLE IF NOT EXISTS dataset_versions (
    version_id        TEXT PRIMARY KEY,
    version_number    INTEGER NOT NULL UNIQUE,
    created_at_utc    TEXT NOT NULL,
    description       TEXT,
    criteria_json     TEXT NOT NULL,
    record_count      INTEGER NOT NULL,
    duplicate_groups  INTEGER NOT NULL,
    file_path         TEXT NOT NULL,
    sha256            TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_members (
    version_id       TEXT NOT NULL REFERENCES dataset_versions(version_id),
    complaint_id     TEXT NOT NULL REFERENCES complaints(complaint_id),
    review_id        TEXT NOT NULL REFERENCES reviews(review_id),
    final_category   TEXT NOT NULL,
    text_hash        TEXT NOT NULL,
    duplicate_group  TEXT NOT NULL,
    PRIMARY KEY (version_id, complaint_id)
);
"""
