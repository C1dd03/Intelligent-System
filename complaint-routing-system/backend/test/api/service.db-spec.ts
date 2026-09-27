import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Client } from 'pg';

import { DATABASE_DIR, insertUser, ownerClient, resetTestDatabase, routingSnapshot, runtimeClient } from '../database/support';
import { createTestApp, TestApp } from './app';
import { healthBody, MlStub } from './ml-stub';

describe('reference data, readiness and the full flow', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let reviewer: string;
  let asReviewer: string;
  const snapshot = routingSnapshot();
  const manifest = JSON.parse(readFileSync(join(DATABASE_DIR, '..', 'ml', 'model', 'MODEL_MANIFEST.json'), 'utf8')) as { artifact: { sha256: string } };

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    reviewer = await insertUser(runtime, 'reviewer');
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
    asReviewer = t.bearer(reviewer);
  });

  beforeEach(() => stub.reset());

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('A16 (test_every_category_still_routes_to_the_table_entry)', async () => {
    const categories = await t.http.get('/api/categories');
    expect(categories.status).toBe(200);
    expect(categories.body).toHaveLength(10);
    expect(Object.fromEntries(categories.body.map((e: { category: string; department: string }) => [e.category, e.department]))).toEqual(snapshot.routing);
    expect(categories.body.map((e: { category: string }) => e.category)).toEqual(snapshot.categories);
    const departments = await t.http.get('/api/departments');
    expect(departments.status).toBe(200);
    expect(departments.body).toEqual(snapshot.departments);
  });

  it('A18: health and readiness', async () => {
    const health = await t.http.get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', service: 'backend' });

    const ready = await t.http.get('/api/ready');
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({
      status: 'ready', database: { ok: true },
      ml_service: { ok: true, matches_manifest: true, model_artifact_sha256: manifest.artifact.sha256, threshold_used: 0.65 },
    });

    stub.health = () => ({ status: 200, body: healthBody({ model_artifact_sha256: 'a'.repeat(64) }) });
    const mismatch = await t.http.get('/api/ready');
    expect(mismatch.status).toBe(503);
    expect(mismatch.body.status).toBe('not_ready');
    expect(mismatch.body.ml_service).toMatchObject({ ok: false, matches_manifest: false });
    expect(mismatch.body.database.ok).toBe(true);

    stub.health = () => ({ status: 0, body: null, drop: true });
    const down = await t.http.get('/api/ready');
    expect(down.status).toBe(503);
    expect(down.body.ml_service.ok).toBe(false);
    expect(typeof down.body.ml_service.error).toBe('string');
  });

  it('A20 (test_full_flow_over_http)', async () => {
    expect((await t.http.get('/api/health')).status).toBe(200);
    const cats = await t.http.get('/api/categories');
    expect(cats.body).toHaveLength(10);

    const rec = await t.http.post('/api/complaints').send({ text: 'water leak pipe burst', channel: 'web' });
    expect(rec.status).toBe(201);
    expect(rec.body.prediction.predicted_category).toBeTruthy();
    expect(rec.body.status).toBe('pending');
    const id = rec.body.complaint.complaint_id;

    const queue = await t.http.get('/api/complaints?status=pending').set('Authorization', asReviewer);
    expect(queue.status).toBe(200);
    expect(queue.body.some((r: { complaint: { complaint_id: string } }) => r.complaint.complaint_id === id)).toBe(true);

    const other = cats.body.find((c: { category: string }) => c.category !== rec.body.prediction.predicted_category).category;
    const reviewed = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', asReviewer)
      .send({ decision: 'corrected', final_category: other, correction_note: 'http' });
    expect(reviewed.status).toBe(201);
    expect(reviewed.body.latest_review.final_category).toBe(other);
    expect(reviewed.body.latest_review.final_department).toBe(snapshot.routing[other]);
    expect(reviewed.body.prediction.predicted_category).toBe(rec.body.prediction.predicted_category);

    const invalid = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', asReviewer).send({ decision: 'nope' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.message).toContain('decision');

    expect((await t.http.get('/api/complaints/00000000-0000-0000-0000-000000000000').set('Authorization', asReviewer)).status).toBe(404);
  });
});
