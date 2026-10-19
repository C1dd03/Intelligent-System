import type { Client } from 'pg';

import { insertUser, ownerClient, resetTestDatabase, routingSnapshot, runtimeClient } from '../database/support';
import { createTestApp, TestApp } from './app';
import { MlStub, predictionBody } from './ml-stub';

const WATER = 'water is leaking from a burst pipe in the hallway of our apartment building';

describe('reviews API', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let reviewer: string;
  let reviewer2: string;
  let admin: string;
  let submitter: string;
  const snapshot = routingSnapshot();

  const submit = async (text = WATER, overrides: Record<string, unknown> = {}) => {
    stub.predict = ({ text: sent }) => ({ status: 200, body: predictionBody(sent, overrides) });
    const res = await t.http.post('/api/complaints').send({ text });
    expect(res.status).toBe(201);
    expect(res.body.prediction_error).toBeNull();
    return res.body;
  };
  /** `actor` is a user id (signed into a token), a raw Authorization header value when it starts with "Bearer ", or null for no header. */
  const review = (id: string, body: unknown, actor: string | null = reviewer) => {
    const req = t.http.post(`/api/complaints/${id}/reviews`);
    if (!actor) return req.send(body as object);
    return req.set('Authorization', actor.startsWith('Bearer ') ? actor : t.bearer(actor)).send(body as object);
  };
  const reviewCount = async (id: string) => Number((await runtime.query('SELECT count(*)::int AS n FROM reviews WHERE complaint_id = $1', [id])).rows[0].n);

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    reviewer = await insertUser(runtime, 'reviewer');
    reviewer2 = await insertUser(runtime, 'reviewer');
    admin = await insertUser(runtime, 'superadmin');   // supervises: the administrator role is retired
    submitter = await insertUser(runtime, 'submitter');
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
  });

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('A4 (test_confirmed_stores_the_predicted_category_and_department)', async () => {
    const rec = await submit();
    const res = await review(rec.complaint.complaint_id, { decision: 'confirmed' });
    expect(res.status).toBe(201);
    const rv = res.body.latest_review;
    expect(rv.decision).toBe('confirmed');
    expect(rv.final_category).toBe(rec.prediction.predicted_category);
    expect(rv.final_department).toBe(rec.prediction.predicted_department);
    expect(rv.final_department).toBe(snapshot.routing[rv.final_category]);
    expect(rv.override).toBe(false);
    expect(rv.category_changed).toBe(false);
    expect(rv.reviewer_id).toBe(reviewer);
    expect(rv.label_quality).toBe('single_review');
    expect(rv.suggestion_shown).toBe(true);
    expect(res.body.status).toBe('reviewed');
  });

  it('A5 (test_corrected_category_routes_through_the_existing_table)', async () => {
    const rec = await submit();
    const other = snapshot.categories.find((c) => c !== rec.prediction.predicted_category)!;
    const res = await review(rec.complaint.complaint_id, { decision: 'corrected', final_category: other, correction_note: 'wrong' }, reviewer2);
    expect(res.status).toBe(201);
    const rv = res.body.latest_review;
    expect(rv).toMatchObject({ decision: 'corrected', final_category: other, final_department: snapshot.routing[other], category_changed: true, override: true, correction_note: 'wrong', reviewer_id: reviewer2 });
    const audit = await runtime.query('SELECT action, actor_user_id, details FROM audit_log WHERE entity_id = $1', [rv.review_id]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ action: 'review.recorded', actor_user_id: reviewer2 });
    expect(audit.rows[0].details).toMatchObject({ complaint_id: rec.complaint.complaint_id, prediction_id: rec.prediction.prediction_id, decision: 'corrected', final_category: other, override: true });
  });

  it('A6 (test_prediction_is_preserved_after_correction)', async () => {
    const rec = await submit('trash overflowing bins waste');
    const before = rec.prediction;
    const other = snapshot.categories.find((c) => c !== before.predicted_category)!;
    const res = await review(rec.complaint.complaint_id, { decision: 'corrected', final_category: other });
    expect(res.status).toBe(201);
    expect(res.body.prediction).toEqual(before);
    expect(res.body.predictions).toEqual([before]);
    expect(res.body.latest_review.final_category).not.toBe(before.predicted_category);
  });

  it('A7 (test_referred_stores_no_category_and_the_fallback_department)', async () => {
    const rec = await submit('asdfgh qwerty zxcvb');
    const res = await review(rec.complaint.complaint_id, { decision: 'referred', correction_note: 'not a complaint' });
    expect(res.status).toBe(201);
    expect(res.body.latest_review).toMatchObject({ decision: 'referred', final_category: null, final_department: 'Needs Manual Review', override: true, correction_note: 'not a complaint' });
    expect(snapshot.fallback_department).toBe('Needs Manual Review');
  });

  it('A8 (test_invalid_decisions_are_rejected)', async () => {
    const rec = await submit('street light out dark lamp');
    const id = rec.complaint.complaint_id;
    const predicted = rec.prediction.predicted_category;
    const known = snapshot.categories.map((c) => `'${c}'`).join(', ');
    const bad: Array<[unknown, string]> = [
      [{ decision: 'corrected', final_category: predicted }, 'corrected category equals the prediction; use confirmed'],
      [{ decision: 'corrected', final_category: 'Not A Category' }, `unknown category 'Not A Category'; known: (${known})`],
      [{ decision: 'corrected' }, 'corrected requires final_category'],
      [{ decision: 'referred', final_category: 'Road Infrastructure' }, 'referred must not carry a category'],
      [{ decision: 'confirmed', final_category: 'Water & Sewer' }, 'confirmed must not carry a different category; use corrected'],
      [{ decision: 'approved' }, "decision must be one of ('confirmed', 'corrected', 'referred')"],
    ];
    for (const [body, message] of bad) {
      const res = await review(id, body);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(message);
    }
    expect((await review(id, { decision: 'confirmed', label_quality: 'adjudicated' })).status).toBe(400); // step 6 field
    // identity: no token, invalid token, expired token, submitter
    expect((await review(id, { decision: 'confirmed' }, null)).status).toBe(401);
    expect((await review(id, { decision: 'confirmed' }, 'Bearer not-a-token')).status).toBe(401);
    expect((await review(id, { decision: 'confirmed' }, t.bearer(reviewer, -10))).status).toBe(401);
    for (const other of [submitter, admin]) {                                   // admins supervise; they do not decide
      const forbidden = await review(id, { decision: 'confirmed' }, other);
      expect(forbidden.status).toBe(403);
      expect(forbidden.body).toMatchObject({ statusCode: 403, error: 'Forbidden' });
    }
    expect(await reviewCount(id)).toBe(0);
  });

  it('A9 (test_second_review_is_appended_and_decisions_are_immutable)', async () => {
    const rec = await submit('sewer backup drain blocked water');
    const id = rec.complaint.complaint_id;
    expect((await review(id, { decision: 'confirmed' })).status).toBe(201);
    const other = snapshot.categories.find((c) => c !== rec.prediction.predicted_category)!;
    const res = await review(id, { decision: 'corrected', final_category: other }, reviewer2);
    expect(res.status).toBe(201);
    expect(res.body.reviews.map((r: { decision: string }) => r.decision)).toEqual(['confirmed', 'corrected']);
    expect(res.body.latest_review.decision).toBe('corrected');
    expect(res.body.latest_review.reviewer_id).toBe(reviewer2);
    const reviewId = res.body.reviews[0].review_id;
    const asAdmin = t.bearer(admin);
    for (const path of [`/api/complaints/${id}/reviews`, `/api/complaints/${id}/reviews/${reviewId}`]) {
      expect((await t.http.put(path).set('Authorization', asAdmin).send({ decision: 'referred' })).status).toBe(404);
      expect((await t.http.patch(path).set('Authorization', asAdmin).send({ decision: 'referred' })).status).toBe(404);
      expect((await t.http.delete(path).set('Authorization', asAdmin)).status).toBe(404);
    }
    const stored = await runtime.query('SELECT decision FROM reviews WHERE complaint_id = $1 ORDER BY reviewed_at_utc, review_id', [id]);
    expect(stored.rows.map((r) => r.decision)).toEqual(['confirmed', 'corrected']);
  });

  it('A12 (test_blind_assignment_withholds_the_suggestion_and_records_it)', async () => {
    const rec = await submit('garbage not collected bins waste');
    const id = rec.complaint.complaint_id;
    await runtime.query('INSERT INTO blind_assignments (complaint_id, assigned_by) VALUES ($1, $2)', [id, admin]);
    const asReviewer = t.bearer(reviewer);
    const asAdmin = t.bearer(admin);

    const hidden = await t.http.get(`/api/complaints/${id}`).set('Authorization', asReviewer);
    expect(hidden.status).toBe(200);
    expect(hidden.body).toMatchObject({ blind: true, prediction_withheld: true, prediction: null, predictions: [] });
    const listed = (await t.http.get('/api/complaints?status=pending&limit=500').set('Authorization', asReviewer)).body
      .find((r: { complaint: { complaint_id: string } }) => r.complaint.complaint_id === id);
    expect(listed.prediction_withheld).toBe(true);
    const shown = await t.http.get(`/api/complaints/${id}?reveal=1`).set('Authorization', asAdmin);   // reveal is admin-only (F4)
    expect(shown.status).toBe(200);
    expect(shown.body.prediction_withheld).toBe(false);
    expect(shown.body.prediction.prediction_id).toBe(rec.prediction.prediction_id);

    // step 6 (H2): on a blind complaint without a review the reviewer labels blind; the admin's reveal does not count for this reviewer
    const first = await review(id, { decision: 'blind_label', final_category: rec.prediction.predicted_category });
    expect(first.status).toBe(201);
    expect(first.body.latest_review.decision).toBe('confirmed');
    expect(first.body.latest_review.suggestion_shown).toBe(false);
    expect(first.body.prediction).not.toBeNull();
    expect(first.body.prediction_withheld).toBe(false);
    expect((await t.http.get(`/api/complaints/${id}`).set('Authorization', asReviewer)).body.prediction_withheld).toBe(false);

    const second = await review(id, { decision: 'referred' }, reviewer2);      // already reviewed: the suggestion counts as shown
    expect(second.status).toBe(201);
    expect(second.body.latest_review.suggestion_shown).toBe(true);
  });
});
