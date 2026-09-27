-- 001_initial_schema.sql
--
-- Mirrors src/feedback/schema.py (the SQLite reference implementation) in
-- PostgreSQL. Column names are identical to the oracle. Three facts per
-- complaint, each in its own table and never merged:
--
--   complaints    what was submitted, exactly as submitted
--   predictions   what the deployed model said, with model identity  -- IMMUTABLE
--   reviews       what the human decided                             -- APPEND-ONLY;
--                 decision columns immutable, only label_quality,
--                 excluded and exclusion_reason may change
--
-- plus categories / departments / category_routing (rows come only from
-- database/seeds/, generated from src/routing.py), blind_assignments,
-- dataset_versions / dataset_members and two project-defined tables, users
-- (credentials arrive in roadmap step 4) and audit_log.
--
-- Cross-table rules (confirmed = predicted category, corrected = a different
-- known category, final_department = routing(final_category), referred = the
-- fallback department) stay in application code exactly as in
-- src/feedback/store.py add_review; they are NOT triggers here.
--
-- The runner wraps this file in one transaction: no BEGIN/COMMIT here.

-- ---------------------------------------------------------------- users
CREATE TABLE users (
    user_id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    username        text        NOT NULL UNIQUE CHECK (username ~ '\S'),
    display_name    text        NOT NULL,
    role            text        NOT NULL CHECK (role IN ('submitter', 'reviewer', 'admin')),
    created_at_utc  timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------ reference tables
CREATE TABLE categories (
    name            text        PRIMARY KEY
);

CREATE TABLE departments (
    name            text        PRIMARY KEY,
    contact_email   text        NOT NULL,
    is_fallback     boolean     NOT NULL DEFAULT false
);
-- exactly one fallback department
CREATE UNIQUE INDEX departments_single_fallback ON departments (is_fallback) WHERE is_fallback;

CREATE TABLE category_routing (
    category_name   text        PRIMARY KEY REFERENCES categories(name),
    department_name text        NOT NULL REFERENCES departments(name)
);

-- ----------------------------------------------------------- complaints
CREATE TABLE complaints (
    complaint_id      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    submitted_at_utc  timestamptz NOT NULL DEFAULT now(),
    channel           text        NOT NULL CHECK (channel IN ('web', 'mobile', 'api', 'test')),
    raw_text          text        NOT NULL CHECK (raw_text ~ '\S'),
    structured_json   jsonb       NULL,
    pii_flag          boolean     NOT NULL DEFAULT false,
    created_at_utc    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------- predictions
CREATE TABLE predictions (
    prediction_id          uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
    complaint_id           uuid             NOT NULL REFERENCES complaints(complaint_id),
    model_version          text             NOT NULL,
    model_artifact_sha256  text             NOT NULL CHECK (model_artifact_sha256 ~ '^[0-9a-f]{64}$'),
    model_name             text             NOT NULL,
    threshold_used         double precision NULL CHECK (threshold_used BETWEEN 0 AND 1),
    model_input_text       text             NOT NULL,
    normalized_text        text             NOT NULL,
    predicted_category     text             NULL REFERENCES categories(name),
    confidence             double precision NULL CHECK (confidence BETWEEN 0 AND 1),
    confidence_type        text             NOT NULL CHECK (confidence_type IN (
                                                'calibrated_probability', 'probability', 'decision_margin',
                                                'not_applicable', 'unavailable', 'unknown')),
    needs_manual_review    boolean          NOT NULL,
    review_reason          text             NULL,
    predicted_department   text             NOT NULL REFERENCES departments(name),
    latency_ms             double precision NULL,
    predicted_at_utc       timestamptz      NOT NULL DEFAULT now(),
    UNIQUE (prediction_id, complaint_id)
);
CREATE INDEX predictions_by_complaint ON predictions (complaint_id, predicted_at_utc);

-- -------------------------------------------------------------- reviews
CREATE TABLE reviews (
    review_id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    complaint_id        uuid        NOT NULL REFERENCES complaints(complaint_id),
    prediction_id       uuid        NOT NULL REFERENCES predictions(prediction_id),
    decision            text        NOT NULL CHECK (decision IN ('confirmed', 'corrected', 'referred')),
    final_category      text        NULL REFERENCES categories(name),
    final_department    text        NOT NULL REFERENCES departments(name),
    category_changed    boolean     NOT NULL,
    department_changed  boolean     NOT NULL,
    override            boolean     NOT NULL,
    reviewer_id         uuid        NOT NULL REFERENCES users(user_id),
    reviewed_at_utc     timestamptz NOT NULL DEFAULT now(),
    correction_note     text        NULL,
    suggestion_shown    boolean     NOT NULL DEFAULT true,
    label_quality       text        NOT NULL DEFAULT 'single_review'
                                    CHECK (label_quality IN ('single_review', 'double_review', 'adjudicated')),
    excluded            boolean     NOT NULL DEFAULT false,
    exclusion_reason    text        NULL,
    created_at_utc      timestamptz NOT NULL DEFAULT now(),
    -- the reviewed prediction belongs to the same complaint
    FOREIGN KEY (prediction_id, complaint_id) REFERENCES predictions(prediction_id, complaint_id),
    CHECK (override = (category_changed OR department_changed)),
    CHECK ((decision = 'referred') = (final_category IS NULL)),
    CHECK (decision <> 'confirmed' OR NOT category_changed),
    CHECK (decision <> 'corrected' OR category_changed),
    -- store.exclude_review requires a reason; IS NOT NULL is explicit because a
    -- CHECK that evaluates to NULL would otherwise pass
    CHECK (NOT excluded OR (exclusion_reason IS NOT NULL AND exclusion_reason ~ '\S'))
);
CREATE INDEX reviews_by_complaint ON reviews (complaint_id, reviewed_at_utc);

-- ---------------------------------------------------- blind_assignments
CREATE TABLE blind_assignments (
    complaint_id     uuid        PRIMARY KEY REFERENCES complaints(complaint_id),
    assigned_at_utc  timestamptz NOT NULL DEFAULT now(),
    assigned_by      uuid        NOT NULL REFERENCES users(user_id)
);

-- ----------------------------------------------------- dataset exports
CREATE TABLE dataset_versions (
    version_id        text        PRIMARY KEY,           -- oracle format 'v001'
    version_number    integer     NOT NULL UNIQUE CHECK (version_number > 0),
    created_at_utc    timestamptz NOT NULL DEFAULT now(),
    description       text        NULL,
    criteria_json     jsonb       NOT NULL,
    record_count      integer     NOT NULL CHECK (record_count >= 0),
    duplicate_groups  integer     NOT NULL CHECK (duplicate_groups >= 0),
    file_path         text        NOT NULL,
    sha256            text        NOT NULL
);

CREATE TABLE dataset_members (
    version_id       text  NOT NULL REFERENCES dataset_versions(version_id),
    complaint_id     uuid  NOT NULL REFERENCES complaints(complaint_id),
    review_id        uuid  NOT NULL REFERENCES reviews(review_id),
    final_category   text  NOT NULL REFERENCES categories(name),
    text_hash        text  NOT NULL,
    duplicate_group  text  NOT NULL,
    PRIMARY KEY (version_id, complaint_id)
);

-- ------------------------------------------------------------ audit_log
-- project-defined; APPEND-ONLY; roadmap step 3 decides what is written
CREATE TABLE audit_log (
    audit_id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    occurred_at_utc  timestamptz NOT NULL DEFAULT now(),
    actor_user_id    uuid        NULL REFERENCES users(user_id),
    action           text        NOT NULL CHECK (action ~ '\S'),
    entity_type      text        NOT NULL,
    entity_id        text        NULL,
    details          jsonb       NULL
);

-- ------------------------------------------------ immutability triggers
-- One function; the message is the trigger's argument. The first three
-- messages are the oracle's exact strings. TRUNCATE triggers exist because
-- row-level triggers do not fire on TRUNCATE (SQLite has no TRUNCATE).
CREATE FUNCTION reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '%', TG_ARGV[0];
END;
$$;

-- The ML prediction is historical evidence: it can be added to, never changed.
CREATE TRIGGER predictions_no_update   BEFORE UPDATE   ON predictions FOR EACH ROW       EXECUTE FUNCTION reject_change('predictions are immutable');
CREATE TRIGGER predictions_no_delete   BEFORE DELETE   ON predictions FOR EACH ROW       EXECUTE FUNCTION reject_change('predictions are immutable');
CREATE TRIGGER predictions_no_truncate BEFORE TRUNCATE ON predictions FOR EACH STATEMENT EXECUTE FUNCTION reject_change('predictions are immutable');

-- A decision, once made, is part of the record. A change of mind is a new row.
-- Fires whenever a listed column is in the SET list; label_quality, excluded
-- and exclusion_reason are deliberately absent and stay updatable.
CREATE TRIGGER reviews_decision_immutable BEFORE UPDATE OF
    review_id, complaint_id, prediction_id, decision, final_category, final_department,
    category_changed, department_changed, override, reviewer_id, reviewed_at_utc,
    correction_note, suggestion_shown, created_at_utc
    ON reviews FOR EACH ROW EXECUTE FUNCTION reject_change('review decisions are immutable; add a new review');
CREATE TRIGGER reviews_no_delete   BEFORE DELETE   ON reviews FOR EACH ROW       EXECUTE FUNCTION reject_change('reviews are append-only');
CREATE TRIGGER reviews_no_truncate BEFORE TRUNCATE ON reviews FOR EACH STATEMENT EXECUTE FUNCTION reject_change('reviews are append-only');

CREATE TRIGGER audit_log_no_update   BEFORE UPDATE   ON audit_log FOR EACH ROW       EXECUTE FUNCTION reject_change('audit log is append-only');
CREATE TRIGGER audit_log_no_delete   BEFORE DELETE   ON audit_log FOR EACH ROW       EXECUTE FUNCTION reject_change('audit log is append-only');
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION reject_change('audit log is append-only');

-- -------------------------------------------- runtime role: least privilege
-- complaints_owner owns everything and is used only by the runner and the
-- database tests. The backend connects as complaints, which gets no DELETE,
-- no TRUNCATE, no other UPDATE, nothing on schema_migrations, and, because it
-- owns nothing, cannot disable triggers or alter or drop tables.
GRANT USAGE ON SCHEMA public TO complaints;
GRANT SELECT ON categories, departments, category_routing TO complaints;
GRANT SELECT, INSERT ON users, complaints, predictions, reviews, blind_assignments,
                        dataset_versions, dataset_members, audit_log TO complaints;
GRANT UPDATE (label_quality, excluded, exclusion_reason) ON reviews TO complaints;
