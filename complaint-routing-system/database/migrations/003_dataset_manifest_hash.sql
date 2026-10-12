-- 003_dataset_manifest_hash.sql  (roadmap step 6 follow-up, manifest integrity)
--
-- The CSV of a dataset version is already checked against dataset_versions.sha256
-- before it is served. The manifest written beside it was served unchecked, so
-- a modified manifest went unnoticed. This column stores the manifest's SHA-256
-- at export time; GET /api/datasets/:versionId/manifest serves it only when the
-- file still matches.
--
--   manifest_sha256  hex SHA-256 of the manifest file bytes; NULL for versions
--                    exported before this migration, whose manifest therefore
--                    cannot be verified and is not served
--
-- PostgreSQL only: the reference implementation (src/feedback) does not hash
-- manifests. The runtime role already has INSERT and SELECT on the table, which
-- cover the new column; it still has no UPDATE or DELETE on dataset_versions.
--
-- The runner wraps this file in one transaction: no BEGIN/COMMIT here.

ALTER TABLE dataset_versions ADD COLUMN manifest_sha256 text NULL
    CHECK (manifest_sha256 IS NULL OR manifest_sha256 ~ '^[0-9a-f]{64}$');
