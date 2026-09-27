-- Runs once when the postgres volume is first created (docker-entrypoint-initdb.d).
-- STRUCTURE PHASE: extensions only. Tables come from database/migrations/ in the
-- backend phase; seeds from database/seeds/.
CREATE EXTENSION IF NOT EXISTS "pgcrypto";   -- gen_random_uuid() for record ids
