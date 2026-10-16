-- 006_superadmin_role.sql  (Super Administrator)
--
-- Adds the role 'superadmin': system-wide oversight (everything an admin may
-- see and manage), the audit-trail viewer, and management of administrator
-- accounts. A superadmin never records review decisions (only reviewers do),
-- and is created only with the command-line tool (users:create-admin --role
-- superadmin), never through the API. Admins keep managing submitter and
-- reviewer accounts.
--
-- Only the CHECK on users.role changes; users_department_reviewer_only still
-- allows a department on reviewers only.
--
-- The runner wraps this file in one transaction: no BEGIN/COMMIT here.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('submitter', 'reviewer', 'admin', 'superadmin'));
