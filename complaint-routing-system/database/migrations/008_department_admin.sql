-- 008_department_admin.sql  (department admins)
--
-- Each office (department) has two kinds of staff accounts:
--   reviewer          works the office's queue: approves a complaint with one of
--                     the office's categories, forwards it to another office, or
--                     rejects it with a reason
--   department_admin  everything a reviewer does in that office, and manages the
--                     office's reviewer accounts (create, rename, deactivate,
--                     reset password); never another office's accounts
-- Both carry users.department_name, their office. A department admin always has
-- one (CHECK); a reviewer from before offices were required may still have none.
-- The super administrator creates department admins and reviewers.
--
-- Only CHECKs on users change; no row changes.
--
-- The runner wraps this file in one transaction: no BEGIN/COMMIT here.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('submitter', 'reviewer', 'admin', 'superadmin', 'department_admin'));

ALTER TABLE users DROP CONSTRAINT users_department_reviewer_only;
ALTER TABLE users ADD CONSTRAINT users_department_office_staff_only
    CHECK (department_name IS NULL OR role IN ('reviewer', 'department_admin'));

ALTER TABLE users ADD CONSTRAINT users_department_admin_has_office
    CHECK (role <> 'department_admin' OR department_name IS NOT NULL);
