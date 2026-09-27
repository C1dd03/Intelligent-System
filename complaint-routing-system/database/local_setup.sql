-- One-time local setup for a PostgreSQL server running on this machine.
-- Creates the development role and database that backend/.env points at
-- (DATABASE_USER / DATABASE_NAME) and the pgcrypto extension used for
-- gen_random_uuid() record ids. Tables come from database/migrations/ in the
-- database step; seeds from database/seeds/.
--
-- Run ONCE as a PostgreSQL superuser, e.g. on Windows:
--   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h localhost -U postgres -f complaint-routing-system\database\local_setup.sql
--
-- Change the password here and in backend/.env before any real use.

CREATE ROLE complaints WITH LOGIN PASSWORD 'change-me';
CREATE DATABASE complaints OWNER complaints;

\connect complaints
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
