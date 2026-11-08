import type { Client } from 'pg';

import { insertUser, ownerClient, resetTestDatabase, routingSnapshot, runtimeClient } from '../database/support';
import { createTestApp, TestApp } from './app';
import { MlStub, predictionBody } from './ml-stub';

const TEXTS = {
  corrected: 'ZQX dashboard fixture one: pothole by the bus stop',
  pending: 'ZQX dashboard fixture two: pothole outside the school',
  referred: 'ZQX dashboard fixture three: nonsense words zxcvb',
};

describe('dashboard summary (G3)', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let reviewer: string;
  let admin: string;
  let submitter: string;
  const snapshot = routingSnapshot();
  const zeroCategories = snapshot.categories.map((category) => ({ category, predicted: 0, final: 0 }));

  const summary = async (as: string) => {
    const res = await t.http.get('/api/dashboard/summary').set('Authorization', t.bearer(as));
    expect(res.status).toBe(200);
    return res.body;
  };
  const submit = async (text: string) => {
    const res = await t.http.post('/api/complaints').send({ text });
    expect(res.status).toBe(201);
    expect(res.body.prediction_error).toBeNull();
    return res.body.complaint.complaint_id as string;
  };
  const review = async (id: string, body: unknown) => {
    const res = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', t.bearer(reviewer)).send(body as object);
    expect(res.status).toBe(201);
    return res.body.latest_review;
  };

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    reviewer = await insertUser(runtime, 'reviewer');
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

  it('D1: an empty database gives zeros, a null override rate and 10 categories at 0/0', async () => {
    expect(await summary(reviewer)).toEqual({
      department: null,                                    // an account without an office (older reviewer): every office
      complaints: 0, reviewed: 0, pending: 0, forwarded: 0, rejected: 0,
      decisions: { confirmed: 0, corrected: 0, referred: 0 },
      blind_labels: { matched: 0, differed: 0, referred: 0 },
      with_suggestion_shown: { confirmed: 0, corrected: 0, referred: 0 },
      override_rate: null, blind_assigned: 0, excluded: 0, dataset_versions: 0,
      model_versions_seen: [], by_category: zeroCategories,
    });
  });

  it('D2: the latest review per complaint wins; pending counts complaints without a review', async () => {
    const corrected = await submit(TEXTS.corrected);
    const first = await review(corrected, { decision: 'confirmed' });
    const second = await review(corrected, { decision: 'corrected', final_category: 'Waste & Sanitation' });
    await submit(TEXTS.pending);

    let s = await summary(reviewer);
    expect(s).toMatchObject({ complaints: 2, reviewed: 1, pending: 1, decisions: { confirmed: 0, corrected: 1, referred: 0 }, override_rate: 1, excluded: 0 });
    expect(s.model_versions_seen).toEqual(['linear_svm@2026-09-20T22:50:32+00:00']);

    // excluding the OLDER review changes nothing; excluding the latest counts
    await runtime.query("UPDATE reviews SET excluded = true, exclusion_reason = 'older' WHERE review_id = $1", [first.review_id]);
    expect((await summary(reviewer)).excluded).toBe(0);
    await runtime.query("UPDATE reviews SET excluded = true, exclusion_reason = 'latest' WHERE review_id = $1", [second.review_id]);
    s = await summary(reviewer);
    expect(s.excluded).toBe(1);
    expect(s.reviewed).toBe(1);
  });

  it('D3: by_category counts latest predictions and latest final categories; a referral has no final category', async () => {
    stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text) });
    const referred = await submit(TEXTS.referred);
    await review(referred, { decision: 'referred', correction_note: 'not a complaint' });
    await runtime.query('INSERT INTO blind_assignments (complaint_id, assigned_by) VALUES ($1, $2)', [referred, admin]);

    const s = await summary(admin);
    expect(s).toMatchObject({
      complaints: 3, reviewed: 2, pending: 1,
      decisions: { confirmed: 0, corrected: 1, referred: 1 }, override_rate: 1, blind_assigned: 1, excluded: 1, dataset_versions: 0,
    });
    const byName = Object.fromEntries(s.by_category.map((c: { category: string; predicted: number; final: number }) => [c.category, c]));
    expect(s.by_category.map((c: { category: string }) => c.category)).toEqual(snapshot.categories);
    expect(byName['Road Infrastructure']).toEqual({ category: 'Road Infrastructure', predicted: 3, final: 0 });
    expect(byName['Waste & Sanitation']).toEqual({ category: 'Waste & Sanitation', predicted: 0, final: 1 });
    const totalFinal = s.by_category.reduce((n: number, c: { final: number }) => n + c.final, 0);
    expect(totalFinal).toBe(1);   // the referral has no final category
  });

  it('D6: blind labels (matched / differed / referred) are counted apart from decisions made with the suggestion visible; the latest review decides', async () => {
    const before = await summary(admin);
    const blindComplaint = async (text: string) => {
      const id = await submit(text);
      const res = await t.http.post(`/api/complaints/${id}/blind`).set('Authorization', t.bearer(admin)).send();
      expect(res.status).toBe(201);
      return id;
    };
    // the stub predicts Road Infrastructure for every text
    await review(await blindComplaint('ZQX d6 blind matched'), { decision: 'blind_label', final_category: 'Road Infrastructure' });
    await review(await blindComplaint('ZQX d6 blind differed'), { decision: 'blind_label', final_category: 'Water & Sewer' });
    await review(await blindComplaint('ZQX d6 blind referred'), { decision: 'referred' });
    await review(await submit('ZQX d6 visible confirmed'), { decision: 'confirmed' });
    await review(await submit('ZQX d6 visible corrected'), { decision: 'corrected', final_category: 'Parks & Grounds' });
    await review(await submit('ZQX d6 visible referred'), { decision: 'referred' });
    // repeated review: a blind label first, then a second review made with the suggestion visible -> counted only as the latter
    const repeated = await blindComplaint('ZQX d6 blind then visible');
    expect((await review(repeated, { decision: 'blind_label', final_category: 'Road Infrastructure' })).suggestion_shown).toBe(false);
    expect((await review(repeated, { decision: 'corrected', final_category: 'Waste & Sanitation' })).suggestion_shown).toBe(true);

    const after = await summary(admin);
    const delta = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] - b[k]]));
    expect(delta(after.blind_labels, before.blind_labels)).toEqual({ matched: 1, differed: 1, referred: 1 });
    expect(delta(after.with_suggestion_shown, before.with_suggestion_shown)).toEqual({ confirmed: 1, corrected: 2, referred: 1 });
    // the existing figures are unchanged in meaning: every latest review by stored decision
    expect(delta(after.decisions, before.decisions)).toEqual({ confirmed: 2, corrected: 3, referred: 2 });
    expect(after.reviewed - before.reviewed).toBe(7);
    for (const s of [before, after]) {
      expect(s.decisions).toEqual({
        confirmed: s.with_suggestion_shown.confirmed + s.blind_labels.matched,
        corrected: s.with_suggestion_shown.corrected + s.blind_labels.differed,
        referred: s.with_suggestion_shown.referred + s.blind_labels.referred,
      });
    }
  });

  it('D4: access is office staff or the super administrator', async () => {
    expect((await t.http.get('/api/dashboard/summary')).status).toBe(401);
    expect((await t.http.get('/api/dashboard/summary').set('Authorization', t.bearer(submitter))).status).toBe(403);
    expect((await t.http.get('/api/dashboard/summary').set('Authorization', t.bearer(reviewer))).status).toBe(200);
    expect((await t.http.get('/api/dashboard/summary').set('Authorization', t.bearer(admin))).status).toBe(200);
  });

  it('D5: the JSON contains no complaint text', async () => {
    const res = await t.http.get('/api/dashboard/summary').set('Authorization', t.bearer(reviewer));
    const json = JSON.stringify(res.body);
    for (const text of Object.values(TEXTS)) expect(json).not.toContain(text);
    expect(json).not.toContain('ZQX');
    expect(json).not.toContain('pothole');
  });

  it('D7: a department account sees only its own office\'s figures (enforced in the backend); the offices add up to the super administrator\'s', async () => {
    const ROADS = 'Public Works Department';
    const BINS = 'Sanitation Department';
    const heads: Record<string, string> = {};
    for (const d of snapshot.departments) heads[d.name] = await insertUser(runtime, 'department_admin', d.name);
    const asOffice = (name: string) => summary(heads[name]);
    const decide = async (id: string, body: object, as: string) => {
      const res = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', t.bearer(as)).send(body);
      expect(res.status).toBe(201);
    };

    const roadsBefore = await asOffice(ROADS);
    const binsBefore = await asOffice(BINS);
    expect(roadsBefore.department).toBe(ROADS);
    expect(roadsBefore.dataset_versions).toBeNull();                       // the system-wide export count is not an office's figure
    const parking = await asOffice('Traffic & Parking Management');       // nothing was ever routed or forwarded there
    expect(parking).toMatchObject({ department: 'Traffic & Parking Management', complaints: 0, pending: 0, reviewed: 0, model_versions_seen: [] });
    expect(parking.by_category.every((c: { predicted: number; final: number }) => c.predicted === 0 && c.final === 0)).toBe(true);

    // a Sanitation complaint counts for Sanitation only
    stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text, { predicted_category: 'Waste & Sanitation', predicted_department: BINS }) });
    await submit('ZQX d7 bins');
    stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text) });
    expect((await asOffice(BINS)).pending - binsBefore.pending).toBe(1);
    expect((await asOffice(ROADS)).complaints).toBe(roadsBefore.complaints);

    // a Public Works complaint forwarded to Sanitation leaves Public Works' figures and waits in Sanitation's, marked forwarded
    const moved = await submit('ZQX d7 forwarded');
    expect((await asOffice(ROADS)).complaints - roadsBefore.complaints).toBe(1);
    await decide(moved, { decision: 'forwarded', forward_to: BINS }, heads[ROADS]);
    let roads = await asOffice(ROADS);
    let bins = await asOffice(BINS);
    expect(roads.complaints).toBe(roadsBefore.complaints);
    expect(bins).toMatchObject({ complaints: binsBefore.complaints + 2, pending: binsBefore.pending + 2, forwarded: binsBefore.forwarded + 1 });
    // Sanitation rejects it: decided there
    await decide(moved, { decision: 'rejected', correction_note: 'a duplicate' }, heads[BINS]);
    bins = await asOffice(BINS);
    expect(bins).toMatchObject({ rejected: binsBefore.rejected + 1, reviewed: binsBefore.reviewed + 1, forwarded: binsBefore.forwarded });
    roads = await asOffice(ROADS);
    expect(roads).toMatchObject({ rejected: roadsBefore.rejected, reviewed: roadsBefore.reviewed });

    // every complaint is with exactly one office: the offices' figures add up to the super administrator's
    const all = await summary(admin);
    expect(all).toMatchObject({ department: null, dataset_versions: 0 });
    const offices = await Promise.all(snapshot.departments.map((d) => asOffice(d.name)));
    const sum = (pick: (s: typeof all) => number) => offices.reduce((n, s) => n + pick(s), 0);
    for (const key of ['complaints', 'reviewed', 'pending', 'forwarded', 'rejected', 'blind_assigned', 'excluded'] as const) {
      expect(sum((s) => s[key])).toBe(all[key]);
    }
    for (const key of ['confirmed', 'corrected', 'referred'] as const) expect(sum((s) => s.decisions[key])).toBe(all.decisions[key]);
    all.by_category.forEach((c: { predicted: number; final: number }, i: number) => {
      expect(sum((s) => s.by_category[i].predicted)).toBe(c.predicted);
      expect(sum((s) => s.by_category[i].final)).toBe(c.final);
    });
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = ANY($1)', [Object.values(heads)]);
  });
});
