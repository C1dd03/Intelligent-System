-- Office workflow: complainants submit without an account; an office admin
-- (role `reviewer`, linked to an office through users.department_name) works
-- the complaints routed to that office; the super administrator views
-- everything and decides nothing.
--
-- Besides confirming or correcting (approving for the office), an office admin
-- can now record two decisions:
--   forwarded  the complaint belongs to another office: it moves to that
--              office's queue; no category (the receiving office chooses it
--              when it approves); final_department = the receiving office
--   rejected   not a valid complaint (false, a joke, spam): kept, never
--              deleted; a reason is required in correction_note;
--              final_department = the office that rejected it
-- Neither is a category label, so neither is ever exported for training.
-- Existing rows (confirmed / corrected / referred) satisfy every new rule.

ALTER TABLE reviews DROP CONSTRAINT reviews_decision_check;
ALTER TABLE reviews ADD CONSTRAINT reviews_decision_check
    CHECK (decision IN ('confirmed', 'corrected', 'referred', 'forwarded', 'rejected'));

-- was: "no category exactly for referred"; now: "a category exactly for confirmed and corrected"
DO $$
DECLARE
    old_check text;
BEGIN
    SELECT conname INTO old_check
      FROM pg_constraint
     WHERE conrelid = 'reviews'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%referred%'
       AND pg_get_constraintdef(oid) LIKE '%final_category IS NULL%';
    IF old_check IS NULL THEN
        RAISE EXCEPTION 'migration 007: the referred/final_category CHECK of reviews was not found';
    END IF;
    EXECUTE format('ALTER TABLE reviews DROP CONSTRAINT %I', old_check);
END $$;
ALTER TABLE reviews ADD CONSTRAINT reviews_category_by_decision
    CHECK ((decision IN ('confirmed', 'corrected')) = (final_category IS NOT NULL));

ALTER TABLE reviews ADD CONSTRAINT reviews_rejected_reason
    CHECK (decision <> 'rejected' OR (correction_note IS NOT NULL AND correction_note ~ '\S'));
