-- 004_reviewer_departments.sql  (department-scoped review)
--
-- A reviewer may belong to one department. Such a reviewer sees and decides
-- only the complaints the model routed to that department (the latest
-- prediction's predicted_department), plus those a review finally sent there.
-- Complaints without a prediction (ML service down at submission) belong to
-- the fallback department "Needs Manual Review" until a retry succeeds.
--
--   department_name  NULL for admins and submitters, and for a reviewer who
--                    is not scoped to a department (sees every department).
--                    Only reviewers may carry a department (CHECK).
--
-- The routing table itself is unchanged: who SEES a complaint follows the
-- department the existing table already named; nothing is dispatched.
-- The runtime role may update the column (admin user management); it still
-- cannot DELETE or TRUNCATE users.
--
-- The runner wraps this file in one transaction: no BEGIN/COMMIT here.

ALTER TABLE users ADD COLUMN department_name text NULL REFERENCES departments(name);
ALTER TABLE users ADD CONSTRAINT users_department_reviewer_only
    CHECK (department_name IS NULL OR role = 'reviewer');

GRANT UPDATE (department_name) ON users TO complaints;
