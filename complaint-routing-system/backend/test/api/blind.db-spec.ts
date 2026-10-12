/**
 * Step 6: blind-labelling assignment (H1), blind review (H2) and whether the
 * reviewer saw the suggestion (Issue B), over HTTP against the test database.
 */
import type { Client } from 'pg';

import { ASSIGN_AFTER_REVIEW, ASSIGN_WITHOUT_PREDICTION } from '../../src/datasets/blind-assignments.service';
import {
  BLIND_LABEL_AFTER_REVEAL, BLIND_LABEL_NEEDS_CATEGORY, BLIND_LABEL_NOT_BLIND, BLIND_USE_BLIND_LABEL,
} from '../../src/reviews/resolve-blind-decision';
import { insertUser, ownerClient, resetTestDatabase, routingSnapshot, runtimeClient } from '../database/support';
import { createTestApp, TestApp } from './app';
import { MlStub } from './ml-stub';

describe('blind labelling API', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let reviewer: string;
  let reviewer2: string;
  let admin: string;
  const snapshot = routingSnapshot();
  let counter = 0;

  /** A complaint with a Road Infrastructure prediction (the stub default); unique text each time. */
  const submit = async (text = `garbage not collected bins waste ${++counter}`) => {
    stub.reset();
    const res = await t.http.post('/api/complaints').send({ text });
    expect(res.status).toBe(201);
    expect(res.body.prediction_error).toBeNull();
    return res.body;
  };
  const as = (user: string) => t.bearer(user);
  const assign = (id: string, actor: string | null = admin) => {
    const req = t.http.post(`/api/complaints/${id}/blind`);
    return actor ? req.set('Authorization', as(actor)).send() : req.send();
  };
  const review = (id: string, body: object, actor = reviewer) => t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', as(actor)).send(body);
  const audits = async (action: string, entityId: string) =>
    (await runtime.query('SELECT actor_user_id, entity_type, details FROM audit_log WHERE action = $1 AND entity_id = $2', [action, entityId])).rows;

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    reviewer = await insertUser(runtime, 'reviewer');
    reviewer2 = await insertUser(runtime, 'reviewer');
    admin = await insertUser(runtime, 'admin');
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
  });

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('E3 (test_blind_assignment_withholds_..., test_blind_flow_over_http): assign, blind_label -> confirmed / corrected, refer, then normal review', async () => {
    const a = await submit();
    const id = a.complaint.complaint_id;
    const assigned = await assign(id);
    expect(assigned.status).toBe(201);
    expect(assigned.body).toMatchObject({ blind: true, prediction_withheld: true, prediction: null, predictions: [] });
    expect((await t.http.get(`/api/complaints/${id}`).set('Authorization', as(reviewer))).body.prediction_withheld).toBe(true);

    // confirmed / corrected presuppose seeing the suggestion
    for (const body of [{ decision: 'confirmed' }, { decision: 'corrected', final_category: 'Water & Sewer' }]) {
      const res = await review(id, body);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(BLIND_USE_BLIND_LABEL);
    }
    expect((await review(id, { decision: 'blind_label' })).body.message).toBe(BLIND_LABEL_NEEDS_CATEGORY);

    const matched = await review(id, { decision: 'blind_label', final_category: 'Road Infrastructure' });
    expect(matched.status).toBe(201);
    expect(matched.body.latest_review).toMatchObject({ decision: 'confirmed', final_category: 'Road Infrastructure', suggestion_shown: false, override: false });
    expect(matched.body.prediction_withheld).toBe(false);                 // revealed once decided
    const [audit] = await audits('review.recorded', matched.body.latest_review.review_id);
    expect(audit.details).toMatchObject({ decision: 'confirmed', requested_decision: 'blind_label', suggestion_shown: false });

    // after the first review the complaint is reviewed normally and the suggestion counts as shown
    const second = await review(id, { decision: 'referred' }, reviewer2);
    expect(second.status).toBe(201);
    expect(second.body.latest_review.suggestion_shown).toBe(true);
    expect((await review(id, { decision: 'blind_label', final_category: 'Road Infrastructure' })).body.message).toBe(BLIND_LABEL_NOT_BLIND);

    const b = await submit();
    await assign(b.complaint.complaint_id);
    const differed = await review(b.complaint.complaint_id, { decision: 'blind_label', final_category: 'Waste & Sanitation', correction_note: 'bins' });
    expect(differed.status).toBe(201);
    expect(differed.body.latest_review).toMatchObject({
      decision: 'corrected', final_category: 'Waste & Sanitation', final_department: snapshot.routing['Waste & Sanitation'],
      category_changed: true, override: true, suggestion_shown: false, correction_note: 'bins',
    });

    const c = await submit();
    await assign(c.complaint.complaint_id);
    const referred = await review(c.complaint.complaint_id, { decision: 'referred' });
    expect(referred.status).toBe(201);
    expect(referred.body.latest_review).toMatchObject({ decision: 'referred', final_category: null, suggestion_shown: false });

    const normal = await submit();
    const notBlind = await review(normal.complaint.complaint_id, { decision: 'blind_label', final_category: 'Road Infrastructure' });
    expect(notBlind.status).toBe(400);
    expect(notBlind.body.message).toBe(BLIND_LABEL_NOT_BLIND);
  });

  it('Issue B: a reviewer who never saw the suggestion is recorded with suggestion_shown = false, even after an admin revealed it', async () => {
    const rec = await submit();
    const id = rec.complaint.complaint_id;
    await assign(id);
    const shown = await t.http.get(`/api/complaints/${id}?reveal=1`).set('Authorization', as(admin));
    expect(shown.body.prediction.prediction_id).toBe(rec.prediction.prediction_id);
    const res = await review(id, { decision: 'blind_label', final_category: 'Road Infrastructure' }, reviewer);
    expect(res.status).toBe(201);
    expect(res.body.latest_review.suggestion_shown).toBe(false);
  });

  it('Issue B: an admin who revealed the suggestion before deciding is recorded with suggestion_shown = true and cannot blind-label', async () => {
    const rec = await submit();
    const id = rec.complaint.complaint_id;
    await assign(id);
    const shown = await t.http.get(`/api/complaints/${id}?reveal=1`).set('Authorization', as(admin));
    expect(shown.status).toBe(200);
    expect(shown.body.prediction_withheld).toBe(false);
    const [reveal] = await audits('prediction.revealed', id);
    expect(reveal).toMatchObject({ actor_user_id: admin, entity_type: 'complaint', details: { prediction_id: rec.prediction.prediction_id } });

    const refused = await review(id, { decision: 'blind_label', final_category: 'Road Infrastructure' }, admin);
    expect(refused.status).toBe(400);
    expect(refused.body.message).toBe(BLIND_LABEL_AFTER_REVEAL);
    const res = await review(id, { decision: 'confirmed' }, admin);
    expect(res.status).toBe(201);
    expect(res.body.latest_review).toMatchObject({ decision: 'confirmed', reviewer_id: admin, suggestion_shown: true });
    const [audit] = await audits('review.recorded', res.body.latest_review.review_id);
    expect(audit.details).toMatchObject({ requested_decision: 'confirmed', suggestion_shown: true });
  });

  it('Issue B: a reveal is audited only when something was withheld', async () => {
    const plain = await submit();
    await t.http.get(`/api/complaints/${plain.complaint.complaint_id}?reveal=1`).set('Authorization', as(admin));
    expect(await audits('prediction.revealed', plain.complaint.complaint_id)).toHaveLength(0);
    const blindReviewed = await submit();
    await assign(blindReviewed.complaint.complaint_id);
    await review(blindReviewed.complaint.complaint_id, { decision: 'referred' });
    await t.http.get(`/api/complaints/${blindReviewed.complaint.complaint_id}?reveal=1`).set('Authorization', as(admin));
    expect(await audits('prediction.revealed', blindReviewed.complaint.complaint_id)).toHaveLength(0);
    expect((await t.http.get(`/api/complaints/${plain.complaint.complaint_id}?reveal=1`).set('Authorization', as(reviewer))).status).toBe(403);
  });

  it('E4: assignment rules, idempotence and access', async () => {
    expect((await assign('00000000-0000-4000-8000-000000000000')).status).toBe(404);

    const reviewed = await submit();
    await review(reviewed.complaint.complaint_id, { decision: 'confirmed' });
    const afterReview = await assign(reviewed.complaint.complaint_id);
    expect(afterReview.status).toBe(409);
    expect(afterReview.body.message).toBe(ASSIGN_AFTER_REVIEW);

    stub.predict = () => ({ status: 503, body: { detail: 'down' } });
    const noPrediction = await t.http.post('/api/complaints').send({ text: 'street light out dark lamp' });
    expect(noPrediction.body.prediction).toBeNull();
    const refused = await assign(noPrediction.body.complaint.complaint_id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(ASSIGN_WITHOUT_PREDICTION);

    const rec = await submit();
    const id = rec.complaint.complaint_id;
    expect((await assign(id, reviewer)).status).toBe(403);
    expect((await assign(id, null)).status).toBe(401);
    expect((await assign(id)).status).toBe(201);
    const again = await assign(id);
    expect(again.status).toBe(200);
    expect(again.body.blind).toBe(true);
    const rows = await audits('blind.assigned', id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_user_id: admin, entity_type: 'complaint', details: { via: 'manual' } });
  });

  it('E5: a random sample takes only eligible complaints, at most the count, with one audit row each', async () => {
    const sample = (count: unknown, actor: string | null = admin) => {
      const req = t.http.post('/api/blind-assignments/sample');
      return actor ? req.set('Authorization', as(actor)).send({ count }) : req.send({ count });
    };
    for (const bad of [0, 501, 1.5, 'x', null]) expect((await sample(bad)).status).toBe(400);
    expect((await sample(1, reviewer)).status).toBe(403);
    expect((await sample(1, null)).status).toBe(401);

    await sample(500);                                                     // drain whatever is eligible so far
    const eligible = [await submit(), await submit(), await submit()].map((r) => r.complaint.complaint_id);
    const reviewedOne = await submit();
    await review(reviewedOne.complaint.complaint_id, { decision: 'referred' });
    const assignedOne = await submit();
    await assign(assignedOne.complaint.complaint_id);
    stub.predict = () => ({ status: 503, body: { detail: 'down' } });
    await t.http.post('/api/complaints').send({ text: 'pothole street surface broken' });

    const res = await sample(5);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ requested: 5, assigned: 3 });
    expect([...res.body.complaint_ids].sort()).toEqual([...eligible].sort());
    for (const id of eligible) {
      const rows = await audits('blind.assigned', id);
      expect(rows).toHaveLength(1);
      expect(rows[0].details).toEqual({ via: 'sample' });
    }
    expect((await sample(5)).body).toMatchObject({ assigned: 0, complaint_ids: [] });
  });

  it('assignment and blind review never call the ML service', async () => {
    const rec = await submit();
    const before = stub.requests.length;
    await assign(rec.complaint.complaint_id);
    const res = await review(rec.complaint.complaint_id, { decision: 'blind_label', final_category: 'Parks & Grounds' });
    expect(res.status).toBe(201);
    expect(res.body.prediction).toEqual(rec.prediction);                    // the stored prediction is untouched
    expect(stub.requests.length).toBe(before);
  });
});
