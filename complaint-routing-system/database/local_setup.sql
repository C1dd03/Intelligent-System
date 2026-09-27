-- One-time local setup for a PostgreSQL server running on this machine.
-- Creates the two roles and two databases the application uses:
--
--   complaints_owner  owns both databases and every table; used ONLY by the
--                     migration/seed runner (npm run db:migrate / db:seed /
--                     db:status) and by the database tests (npm run test:db)
--   complaints        the runtime role the backend connects with; least
--                     privilege, granted by the migration (SELECT/INSERT on the
--                     application tables, UPDATE of the three data-quality
--                     columns of reviews, SELECT on the reference tables)
--   complaints        the development database (DATABASE_NAME in backend/.env)
--   complaints_test   the database that npm run test:db WIPES and rebuilds
--
-- Tables, triggers and privileges come from database/migrations/, applied by
-- the runner; seeds from database/seeds/. No extension is needed:
-- gen_random_uuid() is built into PostgreSQL 13 and later.
--
-- Run ONCE as a PostgreSQL superuser, e.g. on Windows:
--   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h localhost -U postgres -f complaint-routing-system\database\local_setup.sql
--
-- Change BOTH placeholder passwords here and in backend/.env
-- (DATABASE_MIGRATION_PASSWORD, DATABASE_PASSWORD) before any real use.

CREATE ROLE complaints_owner WITH LOGIN PASSWORD 'change-me-owner';
CREATE ROLE complaints       WITH LOGIN PASSWORD 'change-me';
CREATE DATABASE complaints      OWNER complaints_owner;
CREATE DATABASE complaints_test OWNER complaints_owner;
