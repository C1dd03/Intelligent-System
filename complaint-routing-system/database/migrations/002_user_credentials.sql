-- 002_user_credentials.sql  (roadmap step 4, authentication)
--
-- 001 created `users` without credentials because identity was a development
-- placeholder. Real login needs a password hash and a way to deactivate an
-- account without deleting it (reviews, blind_assignments and audit_log
-- reference users, so rows are never deleted).
--
--   password_hash  scrypt string `scrypt$32768$8$1$<salt b64>$<hash b64>`
--                  produced by backend/src/auth/password.ts; NULL means the
--                  account cannot log in (all rows existing before this
--                  migration, until an admin resets the password)
--   is_active      false deactivates the account; tokens stop working at once
--                  because the guard re-reads the user on every request
--
-- The runtime role may now update the account columns an admin manages and
-- the hash; it still cannot DELETE or TRUNCATE users or change user_id,
-- username or created_at_utc.
--
-- The runner wraps this file in one transaction: no BEGIN/COMMIT here.

ALTER TABLE users ADD COLUMN password_hash text NULL
    CHECK (password_hash IS NULL OR password_hash ~ '^scrypt\$');
ALTER TABLE users ADD COLUMN is_active boolean NOT NULL DEFAULT true;

GRANT UPDATE (display_name, role, password_hash, is_active) ON users TO complaints;
