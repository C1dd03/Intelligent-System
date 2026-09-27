import type { Client } from 'pg';

import {
  CORRECTED_TO_WASTE, expectRejected, insertReview, insertUser, ownerClient, PERMISSION_DENIED, REFERRED, resetTestDatabase,
  runtimeClient, seedCase,
} from './support';

describe('runtime role privileges (as complaints)', () => {
  let owner: Client;
  let runtime: Client;

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
  });

  afterAll(async () => {
    await runtime.end();
    await owner.end();
  });

  it('P1: reference tables are read-only for the runtime role', async () => {
    await expectRejected(runtime, "INSERT INTO categories (name) VALUES ('New Category')", [], PERMISSION_DENIED);
    await expectRejected(runtime, "UPDATE categories SET name = 'x' WHERE name = 'Road Infrastructure'", [], PERMISSION_DENIED);
    await expectRejected(runtime, "DELETE FROM categories WHERE name = 'Road Infrastructure'", [], PERMISSION_DENIED);
    await expectRejected(runtime, "INSERT INTO departments (name, contact_email) VALUES ('New Dept', 'x@example.org')", [], PERMISSION_DENIED);
    await expectRejected(runtime, "UPDATE departments SET contact_email = 'x' WHERE name = 'Public Works Department'", [], PERMISSION_DENIED);
    await expectRejected(runtime, "DELETE FROM departments WHERE name = 'Public Works Department'", [], PERMISSION_DENIED);
    await expectRejected(runtime, "INSERT INTO category_routing (category_name, department_name) VALUES ('Road Infrastructure', 'Sanitation Department')", [], PERMISSION_DENIED);
    await expectRejected(runtime, "UPDATE category_routing SET department_name = 'Sanitation Department' WHERE category_name = 'Road Infrastructure'", [], PERMISSION_DENIED);
    await expectRejected(runtime, "DELETE FROM category_routing WHERE category_name = 'Road Infrastructure'", [], PERMISSION_DENIED);
    const { rows } = await runtime.query('SELECT count(*)::int AS n FROM category_routing');
    expect(rows[0].n).toBe(10);
  });

  it('P2: no UPDATE/DELETE on predictions, no DELETE on reviews, no UPDATE of reviews.decision', async () => {
    const { complaintId, predictionId, reviewerId } = await seedCase(runtime);
    const reviewId = await insertReview(runtime, complaintId, predictionId, reviewerId);
    await expectRejected(runtime, 'UPDATE predictions SET latency_ms = 1 WHERE prediction_id = $1', [predictionId], PERMISSION_DENIED);
    await expectRejected(runtime, 'DELETE FROM predictions WHERE prediction_id = $1', [predictionId], PERMISSION_DENIED);
    await expectRejected(runtime, 'DELETE FROM reviews WHERE review_id = $1', [reviewId], PERMISSION_DENIED);
    await expectRejected(runtime, "UPDATE reviews SET decision = 'referred' WHERE review_id = $1", [reviewId], PERMISSION_DENIED);
  });

  it('P3: no TRUNCATE, no trigger disabling, no DROP, no CREATE', async () => {
    for (const table of ['users', 'complaints', 'predictions', 'reviews', 'audit_log', 'categories', 'dataset_versions']) {
      await expectRejected(runtime, `TRUNCATE ${table} CASCADE`, [], PERMISSION_DENIED);
    }
    await expectRejected(runtime, 'ALTER TABLE predictions DISABLE TRIGGER ALL', [], /must be owner of table predictions/);
    await expectRejected(runtime, 'DROP TABLE predictions', [], /must be owner of table predictions/);
    await expectRejected(runtime, 'CREATE TABLE public.x (id int)', [], /permission denied for schema public/);
  });

  it('P4: schema_migrations is invisible to the runtime role', async () => {
    await expectRejected(runtime, 'SELECT * FROM schema_migrations', [], PERMISSION_DENIED);
    await expectRejected(runtime, "INSERT INTO schema_migrations (filename, sha256) VALUES ('999_x.sql', 'abc')", [], PERMISSION_DENIED);
    await expectRejected(runtime, 'DELETE FROM schema_migrations', [], PERMISSION_DENIED);
  });

  it('P5: the happy path succeeds for every application table', async () => {
    const { complaintId, predictionId, reviewerId } = await seedCase(runtime);
    const confirmed = await insertReview(runtime, complaintId, predictionId, reviewerId);
    const corrected = await insertReview(runtime, complaintId, predictionId, reviewerId, CORRECTED_TO_WASTE);
    const referred = await insertReview(runtime, complaintId, predictionId, reviewerId, REFERRED);
    const reviews = await runtime.query('SELECT review_id, decision, final_department FROM reviews WHERE complaint_id = $1 ORDER BY created_at_utc, review_id', [complaintId]);
    expect(reviews.rows).toHaveLength(3);
    expect(reviews.rows.find((r) => r.review_id === referred)?.final_department).toBe('Needs Manual Review');
    expect(reviews.rows.map((r) => r.review_id).sort()).toEqual([confirmed, corrected, referred].sort());

    const admin = await insertUser(runtime, 'admin');
    await runtime.query('INSERT INTO blind_assignments (complaint_id, assigned_by) VALUES ($1, $2)', [complaintId, admin]);
    await runtime.query(
      `INSERT INTO dataset_versions (version_id, version_number, description, criteria_json, record_count, duplicate_groups, file_path, sha256)
       VALUES ('v001', 1, 'unit test', '{"min_label_quality":"single_review"}', 1, 1, 'exports/labelled_complaints_v001.csv', repeat('a', 64))`,
    );
    await runtime.query(
      `INSERT INTO dataset_members (version_id, complaint_id, review_id, final_category, text_hash, duplicate_group)
       VALUES ('v001', $1, $2, 'Waste & Sanitation', repeat('b', 64), 'g1')`,
      [complaintId, corrected],
    );
    await runtime.query("INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id) VALUES ($1, 'dataset.exported', 'dataset_version', 'v001')", [admin]);

    const counts = await Promise.all(
      ['users', 'complaints', 'predictions', 'reviews', 'blind_assignments', 'dataset_versions', 'dataset_members', 'audit_log'].map(
        async (table) => Number((await runtime.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n),
      ),
    );
    for (const n of counts) expect(n).toBeGreaterThan(0);
  });
});
