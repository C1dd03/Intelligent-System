import type { Client } from 'pg';

import { SIGNED_IN_DO_NOT_SUBMIT } from '../../src/complaints/complaints.controller';
import { PREDICTION_FIELDS } from '../../src/ml/prediction-contract';
import { insertUser, ownerClient, resetTestDatabase, runtimeClient } from '../database/support';
import { createTestApp, TestApp } from './app';
import { LOW_CONFIDENCE, MlStub, NO_CATEGORY, predictionBody } from './ml-stub';

const POTHOLE = 'there is a large pothole on the main road near the bus stop';

describe('complaints API', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let reviewer: string;
  let submitter: string;
  let asReviewer: string;
  let asSubmitter: string;

  const counts = async () => {
    const c = await runtime.query('SELECT count(*)::int AS n FROM complaints');
    const a = await runtime.query('SELECT count(*)::int AS n FROM audit_log');
    const p = await runtime.query('SELECT count(*)::int AS n FROM predictions');
    return { complaints: c.rows[0].n as number, audit: a.rows[0].n as number, predictions: p.rows[0].n as number };
  };
  const auditRows = (entityId: string) => runtime.query('SELECT action, actor_user_id, details FROM audit_log WHERE entity_id = $1 ORDER BY occurred_at_utc', [entityId]);

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    reviewer = await insertUser(runtime, 'reviewer');
    submitter = await insertUser(runtime, 'submitter');
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
    asReviewer = t.bearer(reviewer);
    asSubmitter = t.bearer(submitter);
  });

  beforeEach(() => stub.reset());

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('A1 (test_complaint_is_stored_exactly_as_typed)', async () => {
    const text = '  Garbage has NOT been collected from our building for three days!!  ';
    const res = await t.http.post('/api/complaints').send({ text, channel: 'mobile', structured: { location_type: 'Residential Building' } });
    expect(res.status).toBe(201);
    expect(res.body.complaint.raw_text).toBe(text);
    expect(res.body.complaint.channel).toBe('mobile');
    expect(res.body.complaint.structured).toEqual({ location_type: 'Residential Building' });
    expect(res.body.complaint.submitted_at_utc).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(res.body.prediction_error).toBeNull();
    expect(res.body.status).toBe('pending');
    const stored = await runtime.query('SELECT raw_text, pii_flag FROM complaints WHERE complaint_id = $1', [res.body.complaint.complaint_id]);
    expect(stored.rows[0]).toEqual({ raw_text: text, pii_flag: false });
  });

  it('A2 (test_prediction_record_matches_the_router_and_model_identity)', async () => {
    const res = await t.http.post('/api/complaints').send({ text: POTHOLE });            // complainants submit without an account
    expect(res.status).toBe(201);
    const sent = stub.requests.filter((r) => r.path === '/predict');
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ text: POTHOLE });
    const expected = predictionBody(POTHOLE);
    for (const field of PREDICTION_FIELDS) {
      if (field === 'predicted_at_utc') continue; // database default now()
      expect(res.body.prediction[field]).toEqual(expected[field]);
    }
    expect(res.body.prediction.model_input_text).toBe(POTHOLE);
    expect(res.body.predictions).toHaveLength(1);
    // A17: exactly one submitted and one recorded audit row; the submitter is anonymous
    const submitted = await auditRows(res.body.complaint.complaint_id);
    expect(submitted.rows.map((r) => r.action)).toEqual(['complaint.submitted']);
    expect(submitted.rows[0].actor_user_id).toBeNull();
    // a signed-in account monitors complaints and does not submit them
    const before = await counts();
    const bySignedIn = await t.http.post('/api/complaints').set('Authorization', asReviewer).send({ text: POTHOLE });
    expect(bySignedIn.status).toBe(403);
    expect(bySignedIn.body.message).toBe(SIGNED_IN_DO_NOT_SUBMIT);
    expect(await counts()).toEqual(before);
    const recorded = await auditRows(res.body.prediction.prediction_id);
    expect(recorded.rows.map((r) => r.action)).toEqual(['prediction.recorded']);
    expect(recorded.rows[0].details).toMatchObject({ complaint_id: res.body.complaint.complaint_id, predicted_category: 'Road Infrastructure', needs_manual_review: false });
  });

  it('A3 (test_empty_text_is_rejected_before_reaching_the_model)', async () => {
    const before = await counts();
    const cases = [
      { text: '   ' },
      { text: 'ok text', channel: 'carrier-pigeon' },
      { text: 'a'.repeat(5001) },
      { text: 'ok text', threshold: 0.1 },
      { text: 42 },
      {},
    ];
    for (const body of cases) {
      const res = await t.http.post('/api/complaints').send(body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
    }
    expect(await counts()).toEqual(before);
    expect(stub.requests.filter((r) => r.path === '/predict')).toHaveLength(0);
  });

  it('A10: a low-confidence prediction is stored as returned and confirming it routes through the table', async () => {
    stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text, LOW_CONFIDENCE) });
    const res = await t.http.post('/api/complaints').send({ text: 'rats were seen near the trash bins behind the restaurant' });
    expect(res.status).toBe(201);
    expect(res.body.prediction).toMatchObject({ ...LOW_CONFIDENCE });
    const reviewed = await t.http.post(`/api/complaints/${res.body.complaint.complaint_id}/reviews`).set('Authorization', asReviewer).send({ decision: 'confirmed' });
    expect(reviewed.status).toBe(201);
    expect(reviewed.body.latest_review).toMatchObject({
      decision: 'confirmed', final_category: 'Public Health & Pests', final_department: 'Health & Safety Office',
      category_changed: false, department_changed: true, override: true,
    });
  });

  it('A11: a null-category prediction is stored; confirm is refused with the oracle message; refer succeeds', async () => {
    stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text, NO_CATEGORY) });
    const res = await t.http.post('/api/complaints').send({ text: '!!!' });
    expect(res.status).toBe(201);
    expect(res.body.prediction).toMatchObject({ predicted_category: null, confidence: null, confidence_type: 'not_applicable', needs_manual_review: true, predicted_department: 'Needs Manual Review' });
    const id = res.body.complaint.complaint_id;
    const confirm = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', asReviewer).send({ decision: 'confirmed' });
    expect(confirm.status).toBe(400);
    expect(confirm.body.message).toBe('cannot confirm a prediction that has no category; use referred or corrected');
    const refer = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', asReviewer).send({ decision: 'referred' });
    expect(refer.status).toBe(201);
    expect(refer.body.latest_review).toMatchObject({ decision: 'referred', final_category: null, final_department: 'Needs Manual Review', override: false });
  });

  it('A13: ML unavailable -> complaint stored without prediction, review refused, retry works once', async () => {
    const variants: Array<[string, () => void]> = [
      ['500', () => { stub.predict = () => ({ status: 500, body: { detail: 'boom' } }); }],
      ['connection dropped', () => { stub.predict = () => ({ status: 0, body: null, drop: true }); }],
      ['timeout', () => { t.mlClient.predictTimeoutMs = 300; stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text), delayMs: 1200 }); }],
    ];
    const ids: string[] = [];
    for (const [label, arm] of variants) {
      arm();
      const res = await t.http.post('/api/complaints').send({ text: `${POTHOLE} (${label})` });
      t.mlClient.predictTimeoutMs = 10000;
      expect(res.status).toBe(201);
      expect(res.body.prediction).toBeNull();
      expect(res.body.predictions).toEqual([]);
      expect(res.body.prediction_error.reason).toBe('unavailable');
      const id = res.body.complaint.complaint_id as string;
      ids.push(id);
      const audit = await auditRows(id);
      expect(audit.rows.map((r) => r.action)).toEqual(['complaint.submitted', 'prediction.failed']);
      expect(audit.rows[1].details).toMatchObject({ reason: 'unavailable' });
      const review = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', asReviewer).send({ decision: 'confirmed' });
      expect(review.status).toBe(409);
      expect(review.body.message).toBe(`complaint ${id} has no prediction to review`);
    }
    // a genuinely closed port
    const dead = await new MlStub().start();
    const deadUrl = dead.baseUrl;
    await dead.stop();
    const deadApp = await createTestApp(deadUrl);
    try {
      const res = await deadApp.http.post('/api/complaints').send({ text: `${POTHOLE} (closed port)` });
      expect(res.status).toBe(201);
      expect(res.body.prediction_error.reason).toBe('unavailable');
    } finally {
      await deadApp.close();
    }

    stub.reset();
    const [id] = ids;
    const retry = await t.http.post(`/api/complaints/${id}/prediction`).set('Authorization', asReviewer).send();
    expect(retry.status).toBe(201);
    expect(retry.body.prediction.predicted_category).toBe('Road Infrastructure');
    expect(retry.body.prediction.model_input_text).toBe(`${POTHOLE} (500)`);
    const again = await t.http.post(`/api/complaints/${id}/prediction`).set('Authorization', asReviewer).send();
    expect(again.status).toBe(409);
    expect(again.body.message).toBe('complaint already has a prediction');
    const forbidden = await t.http.post(`/api/complaints/${ids[1]}/prediction`).set('Authorization', asSubmitter).send();
    expect(forbidden.status).toBe(403);
    const anonymous = await t.http.post(`/api/complaints/${ids[1]}/prediction`).send();
    expect(anonymous.status).toBe(401);
  });

  it('A14: an ML response that fails the checks is not stored; the retry answers 502', async () => {
    const variants: Array<[string, (text: string) => unknown, 'inconsistent' | 'invalid_response']> = [
      ['department differs from the table', (text) => predictionBody(text, { predicted_department: 'Sanitation Department' }), 'inconsistent'],
      ['model_input_text differs', (text) => predictionBody(`${text} `), 'inconsistent'],
      ['unknown category', (text) => predictionBody(text, { predicted_category: 'Unknown Category', predicted_department: 'Public Works Department' }), 'inconsistent'],
      ['contract failure', (text) => { const { predicted_department, ...rest } = predictionBody(text); void predicted_department; return rest; }, 'invalid_response'],
    ];
    for (const [label, build, reason] of variants) {
      stub.predict = ({ text }) => ({ status: 200, body: build(text) });
      const before = await counts();
      const res = await t.http.post('/api/complaints').send({ text: `${POTHOLE} (${label})` });
      expect(res.status).toBe(201);
      expect(res.body.prediction).toBeNull();
      expect(res.body.prediction_error.reason).toBe(reason);
      expect((await counts()).predictions).toBe(before.predictions);
      const id = res.body.complaint.complaint_id as string;
      const audit = await auditRows(id);
      expect(audit.rows.map((r) => r.action)).toEqual(['complaint.submitted', 'prediction.failed']);
      expect(audit.rows[1].details).toMatchObject({ reason });
      const retry = await t.http.post(`/api/complaints/${id}/prediction`).set('Authorization', asReviewer).send();
      expect(retry.status).toBe(502);
      expect((await counts()).predictions).toBe(before.predictions);
    }
  });

  it('A15: ids, list validation and the three filters (as a reviewer)', async () => {
    expect((await t.http.get('/api/complaints/00000000-0000-0000-0000-000000000000').set('Authorization', asReviewer)).status).toBe(404);
    expect((await t.http.get('/api/complaints/not-a-uuid').set('Authorization', asReviewer)).status).toBe(400);
    for (const query of ['status=bogus', 'limit=0', 'limit=501', 'limit=abc', 'limit=2.5']) {
      const res = await t.http.get(`/api/complaints?${query}`).set('Authorization', asReviewer);
      expect(res.status).toBe(400);
    }
    const a = (await t.http.post('/api/complaints').send({ text: `${POTHOLE} (pending)` })).body.complaint.complaint_id;
    const b = (await t.http.post('/api/complaints').send({ text: `${POTHOLE} (reviewed)` })).body.complaint.complaint_id;
    expect((await t.http.post(`/api/complaints/${b}/reviews`).set('Authorization', asReviewer).send({ decision: 'confirmed' })).status).toBe(201);
    const ids = (res: { body: Array<{ complaint: { complaint_id: string } }> }) => res.body.map((r) => r.complaint.complaint_id);
    const pending = ids(await t.http.get('/api/complaints?status=pending&limit=500').set('Authorization', asReviewer));
    const reviewed = ids(await t.http.get('/api/complaints?status=reviewed&limit=500').set('Authorization', asReviewer));
    const all = ids(await t.http.get('/api/complaints?status=all&limit=500').set('Authorization', asReviewer));
    expect(pending).toContain(a); expect(pending).not.toContain(b);
    expect(reviewed).toContain(b); expect(reviewed).not.toContain(a);
    expect(all).toContain(a); expect(all).toContain(b);
    expect(ids(await t.http.get('/api/complaints').set('Authorization', asReviewer))).toEqual(pending.slice(0, 50));
    const limited = await t.http.get('/api/complaints?status=all&limit=1').set('Authorization', asReviewer);
    expect(limited.body).toHaveLength(1);
    expect(limited.body[0].complaint.complaint_id).toBe(all[0]);
  });

  it('A17: no audit detail contains submitted text; failed validations wrote nothing', async () => {
    const marker = 'ZQXJ-audit-marker-7731';
    await t.http.post('/api/complaints').send({ text: `${POTHOLE} ${marker}` });
    const before = await counts();
    await t.http.post('/api/complaints').send({ text: '   ' });
    expect(await counts()).toEqual(before);
    const { rows } = await runtime.query('SELECT details::text AS d FROM audit_log');
    expect(rows.some((r) => String(r.d).includes(marker))).toBe(false);
    expect(rows.some((r) => String(r.d).includes('pothole'))).toBe(false);
  });

  it('A19: the app pool connects as the runtime role', async () => {
    const { rows } = await t.pool.query('SELECT current_user AS u');
    expect(rows[0].u).toBe('complaints');
    expect(rows[0].u).not.toBe('complaints_owner');
  });
});
