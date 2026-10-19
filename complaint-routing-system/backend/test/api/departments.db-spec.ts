/**
 * Offices (migrations 004 and 007), over HTTP against the test database: an
 * office admin (a reviewer with an office) sees the complaints routed or
 * forwarded to the office and decides only those that are with it now; the
 * fallback office gets the low-confidence and the prediction-less ones; the
 * super administrator and unscoped (older) reviewers see everything; the super
 * administrator never decides; forwarding moves a complaint to another office;
 * a rejected complaint is kept and never exported; the user API requires an
 * office for an office admin; the CLI creates one account per office.
 */
import { readFileSync } from 'node:fs';

import type { Client } from 'pg';

import { notYourQueue, OUTSIDE_DEPARTMENT } from '../../src/complaints/complaints.service';
import { forwardSameOffice, otherOfficesCategory, REJECT_NEEDS_REASON } from '../../src/reviews/office-actions';
import { ADMIN_ROLE_RETIRED_MESSAGE } from '../../src/users/account-rules';
import { createDepartmentReviewers, usernameFor } from '../../src/users/create-department-reviewers.cli';
import { OFFICE_REQUIRED_MESSAGE } from '../../src/users/users.service';
import { FALLBACK_DEPARTMENT, insertUser, ownerClient, resetTestDatabase, routingSnapshot, runtimeClient } from '../database/support';
import { createLoginUser, createTestApp, TestApp } from './app';
import { LOW_CONFIDENCE, MlStub, predictionBody } from './ml-stub';

const ROADS = 'Public Works Department';
const BINS = 'Sanitation Department';

describe('department-scoped review', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let roads: string;       // reviewer scoped to Public Works
  let bins: string;        // reviewer scoped to Sanitation
  let triage: string;      // reviewer scoped to the fallback department
  let general: string;     // unscoped reviewer
  let admin: string;                // the super administrator
  const snapshot = routingSnapshot();
  let counter = 0;

  const scopedReviewer = async (department: string): Promise<string> => {
    const id = await insertUser(runtime, 'reviewer');
    await runtime.query('UPDATE users SET department_name = $2 WHERE user_id = $1', [id, department]);
    return id;
  };
  const submit = async (overrides: Record<string, unknown> = {}) => {
    stub.predict = ({ text }) => ({ status: 200, body: predictionBody(text, overrides) });
    const res = await t.http.post('/api/complaints').send({ text: `scoped complaint ${++counter}` });
    expect(res.status).toBe(201);
    return res.body;
  };
  const listIds = async (user: string, status = 'pending'): Promise<string[]> => {
    const res = await t.http.get(`/api/complaints?status=${status}&limit=500`).set('Authorization', t.bearer(user));
    expect(res.status).toBe(200);
    return res.body.map((r: { complaint: { complaint_id: string } }) => r.complaint.complaint_id);
  };
  const review = (id: string, body: object, user: string) => t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', t.bearer(user)).send(body);

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    roads = await scopedReviewer(ROADS);
    bins = await scopedReviewer(BINS);
    triage = await scopedReviewer(FALLBACK_DEPARTMENT);
    general = await insertUser(runtime, 'reviewer');
    admin = await insertUser(runtime, 'superadmin');   // supervises: the administrator role is retired
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
  });

  beforeEach(() => stub.reset());

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('S1: the schema allows a department on reviewers only, and only a seeded one', async () => {
    const adminId = await insertUser(runtime, 'admin');
    await expect(runtime.query('UPDATE users SET department_name = $2 WHERE user_id = $1', [adminId, ROADS])).rejects.toThrow(/users_department_reviewer_only/);
    await expect(runtime.query('UPDATE users SET department_name = $2 WHERE user_id = $1', [general, 'No Such Department'])).rejects.toThrow(/foreign key/);
    await expect(runtime.query("UPDATE users SET role = 'admin' WHERE user_id = $1", [roads])).rejects.toThrow(/users_department_reviewer_only/);
  });

  it('S2: the token carries the department; the queue is filtered by the latest prediction\'s department', async () => {
    const me = await t.http.get('/api/auth/me').set('Authorization', t.bearer(roads));
    expect(me.body.department_name).toBe(ROADS);
    expect((await t.http.get('/api/auth/me').set('Authorization', t.bearer(general))).body.department_name).toBeNull();
    expect((await t.http.get('/api/auth/me').set('Authorization', t.bearer(admin))).body.department_name).toBeNull();

    const road = await submit();                                                   // Road Infrastructure -> Public Works
    const bin = await submit({ predicted_category: 'Waste & Sanitation', predicted_department: BINS });
    const low = await submit(LOW_CONFIDENCE);                                      // below 0.65 -> fallback department
    stub.predict = () => ({ status: 503, body: { detail: 'down' } });
    const none = (await t.http.post('/api/complaints').send({ text: `scoped complaint ${++counter}` })).body;
    expect(none.prediction_error.reason).toBe('unavailable');
    const ids = { road: road.complaint.complaint_id, bin: bin.complaint.complaint_id, low: low.complaint.complaint_id, none: none.complaint.complaint_id };

    expect(await listIds(roads)).toEqual([ids.road]);
    expect(await listIds(bins)).toEqual([ids.bin]);
    expect(await listIds(triage)).toEqual([ids.none, ids.low]);
    for (const user of [general, admin]) {
      const all = await listIds(user);
      for (const id of Object.values(ids)) expect(all).toContain(id);
    }

    // one record: 403 outside the department with the same message, 200 inside, admins and unscoped reviewers everywhere
    const outside = await t.http.get(`/api/complaints/${ids.bin}`).set('Authorization', t.bearer(roads));
    expect(outside.status).toBe(403);
    expect(outside.body.message).toBe(OUTSIDE_DEPARTMENT);
    expect((await t.http.get(`/api/complaints/${ids.road}`).set('Authorization', t.bearer(roads))).status).toBe(200);
    expect((await t.http.get(`/api/complaints/${ids.none}`).set('Authorization', t.bearer(triage))).status).toBe(200);
    expect((await t.http.get(`/api/complaints/${ids.none}`).set('Authorization', t.bearer(roads))).status).toBe(403);
    for (const user of [general, admin]) expect((await t.http.get(`/api/complaints/${ids.bin}`).set('Authorization', t.bearer(user))).status).toBe(200);
    expect((await t.http.get('/api/complaints/00000000-0000-0000-0000-000000000000').set('Authorization', t.bearer(roads))).status).toBe(404);

    // the retry belongs to the fallback department; once predicted, the complaint moves to its department
    expect((await t.http.post(`/api/complaints/${ids.none}/prediction`).set('Authorization', t.bearer(roads))).status).toBe(403);
    stub.reset();
    const retried = await t.http.post(`/api/complaints/${ids.none}/prediction`).set('Authorization', t.bearer(triage));
    expect(retried.status).toBe(201);
    expect(retried.body.prediction.predicted_department).toBe(ROADS);
    expect(await listIds(triage)).toEqual([ids.low]);
    expect(await listIds(roads)).toEqual([ids.none, ids.road]);
  });

  it('S3: an office decides only its own complaints and approves with its own categories; the super administrator never decides', async () => {
    const id = (await submit()).complaint.complaint_id;                                   // routed to Public Works
    const refused = await review(id, { decision: 'confirmed' }, bins);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe(OUTSIDE_DEPARTMENT);
    const bySuper = await review(id, { decision: 'confirmed' }, admin);
    expect(bySuper.status).toBe(403);
    expect(bySuper.body.message).toMatch(/role superadmin is not allowed here; allowed: reviewer/);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM reviews WHERE complaint_id = $1', [id])).rows[0].n)).toBe(0);

    // approving with another office's category is refused: the complaint should be forwarded there instead
    const wrong = await review(id, { decision: 'corrected', final_category: 'Waste & Sanitation' }, roads);
    expect(wrong.status).toBe(400);
    expect(wrong.body.message).toBe(otherOfficesCategory(BINS));
    const approved = await review(id, { decision: 'confirmed' }, roads);
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({ status: 'reviewed', latest_review: { decision: 'confirmed', final_department: ROADS, reviewer_id: roads } });
    expect(await listIds(roads, 'reviewed')).toContain(id);
    expect(await listIds(roads)).not.toContain(id);
    expect(await listIds(triage, 'reviewed')).not.toContain(id);

    // the triage office approves nothing itself (no category belongs to it): a low-confidence complaint is forwarded
    const low = (await submit(LOW_CONFIDENCE)).complaint.complaint_id;
    const notTriage = await review(low, { decision: 'confirmed' }, triage);
    expect(notTriage.status).toBe(400);
    expect(notTriage.body.message).toBe(otherOfficesCategory(snapshot.routing[LOW_CONFIDENCE.predicted_category]));
    // an account from before offices were required (no office) is not limited
    expect((await review(low, { decision: 'confirmed' }, general)).status).toBe(201);
  });

  it('S6: forwarding moves a complaint to the receiving office, which approves or rejects it; a rejected complaint is kept and never exported', async () => {
    const id = (await submit()).complaint.complaint_id;                                   // the model sent it to Public Works
    expect(await listIds(roads)).toContain(id);

    const forwarded = await review(id, { decision: 'forwarded', forward_to: BINS, correction_note: 'overflowing bins, not the road' }, roads);
    expect(forwarded.status).toBe(201);
    expect(forwarded.body).toMatchObject({
      status: 'pending', latest_review: { decision: 'forwarded', final_category: null, final_department: BINS, correction_note: 'overflowing bins, not the road' },
    });
    // it leaves Public Works' queue and waits in Sanitation's; both still see it
    expect(await listIds(roads)).not.toContain(id);
    expect(await listIds(bins)).toContain(id);
    expect(await listIds(roads, 'all')).toContain(id);
    expect((await t.http.get(`/api/complaints/${id}`).set('Authorization', t.bearer(roads))).status).toBe(200);
    const audit = await runtime.query("SELECT details FROM audit_log WHERE action = 'review.recorded' AND details->>'complaint_id' = $1", [id]);
    expect(audit.rows[0].details).toMatchObject({ decision: 'forwarded', final_department: BINS, final_category: null });

    // only the office it is with now decides it
    const late = await review(id, { decision: 'confirmed' }, roads);
    expect(late.status).toBe(403);
    expect(late.body.message).toBe(notYourQueue(BINS));
    const toItself = await review(id, { decision: 'forwarded', forward_to: BINS }, bins);
    expect(toItself.status).toBe(400);
    expect(toItself.body.message).toBe(forwardSameOffice(BINS));
    const withCategory = await review(id, { decision: 'forwarded', forward_to: ROADS, final_category: 'Road Infrastructure' }, bins);
    expect(withCategory.status).toBe(400);
    expect((await review(id, { decision: 'confirmed', forward_to: ROADS }, bins)).status).toBe(400);

    // Sanitation approves it with its own category
    const approved = await review(id, { decision: 'corrected', final_category: 'Waste & Sanitation' }, bins);
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({ status: 'reviewed', latest_review: { decision: 'corrected', final_department: BINS } });
    expect(await listIds(bins)).not.toContain(id);
    expect(await listIds(bins, 'reviewed')).toContain(id);

    // a joke complaint: rejected with a required reason, kept, listed under rejected for the office and the super administrator
    const joke = (await submit()).complaint.complaint_id;
    const noReason = await review(joke, { decision: 'rejected' }, roads);
    expect(noReason.status).toBe(400);
    expect(noReason.body.message).toBe(REJECT_NEEDS_REASON);
    const rejected = await review(joke, { decision: 'rejected', correction_note: 'a joke: no such road exists' }, roads);
    expect(rejected.status).toBe(201);
    expect(rejected.body).toMatchObject({ status: 'reviewed', latest_review: { decision: 'rejected', final_category: null, final_department: ROADS } });
    expect(await listIds(roads)).not.toContain(joke);
    expect(await listIds(roads, 'rejected')).toContain(joke);
    expect(await listIds(admin, 'rejected')).toContain(joke);
    expect(await listIds(bins, 'rejected')).not.toContain(joke);
    expect((await runtime.query('SELECT count(*)::int AS n FROM complaints WHERE complaint_id = $1', [joke])).rows[0].n).toBe(1);
    expect((await runtime.query('UPDATE reviews SET correction_note = NULL WHERE complaint_id = $1', [joke]).catch((e: Error) => e))).toBeInstanceOf(Error);

    // the dashboard counts it; exports keep the approved complaint and never the rejected or forwarded ones
    const summary = (await t.http.get('/api/dashboard/summary').set('Authorization', t.bearer(admin))).body;
    expect(summary.rejected).toBeGreaterThanOrEqual(1);
    const exported = await t.http.post('/api/datasets').set('Authorization', t.bearer(admin)).send({ description: 'office workflow' });
    expect(exported.status).toBe(201);
    const csv = readFileSync(exported.body.file, 'utf8');
    expect(csv).toContain(id);
    expect(csv).not.toContain(joke);
  });

  it('S7: a forward does not end blind labelling: the receiving office still labels without seeing the suggestion', async () => {
    const id = (await submit()).complaint.complaint_id;                                   // Road Infrastructure -> Public Works
    expect((await t.http.post(`/api/complaints/${id}/blind`).set('Authorization', t.bearer(admin))).status).toBe(201);
    const forwarded = await review(id, { decision: 'forwarded', forward_to: BINS }, roads);
    expect(forwarded.status).toBe(201);
    expect(forwarded.body.latest_review).toMatchObject({ decision: 'forwarded', suggestion_shown: false });
    const seenByBins = await t.http.get(`/api/complaints/${id}`).set('Authorization', t.bearer(bins));
    expect(seenByBins.body).toMatchObject({ blind: true, prediction_withheld: true, prediction: null, status: 'pending' });
    const labelled = await review(id, { decision: 'blind_label', final_category: 'Waste & Sanitation' }, bins);
    expect(labelled.status).toBe(201);
    expect(labelled.body.latest_review).toMatchObject({ decision: 'corrected', final_category: 'Waste & Sanitation', final_department: BINS, suggestion_shown: false });
    // now decided: the suggestion is visible and blind_label is no longer accepted
    expect((await t.http.get(`/api/complaints/${id}`).set('Authorization', t.bearer(bins))).body.prediction_withheld).toBe(false);
    expect((await review(id, { decision: 'blind_label', final_category: 'Waste & Sanitation' }, bins)).status).toBe(400);
  });

  it('S4: the super administrator creates office admins with an office, validates it, and clears it when the role changes', async () => {
    const asAdmin = t.bearer(admin);                                                      // the super administrator
    const password = 'a password for sanitation';
    const created = await t.http.post('/api/users').set('Authorization', asAdmin)
      .send({ username: 'sanitation.two', display_name: 'Sanitation Two', role: 'reviewer', password, department_name: BINS });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ role: 'reviewer', department_name: BINS });
    const login = await t.http.post('/api/auth/login').send({ username: 'sanitation.two', password });
    expect(login.body.user.department_name).toBe(BINS);
    const audit = await runtime.query("SELECT details FROM audit_log WHERE action = 'user.created' AND entity_id = $1", [created.body.user_id]);
    expect(audit.rows[0].details).toEqual({ role: 'reviewer', department_name: BINS });

    // the administrator role is retired; a new office admin needs an office
    const retired = await t.http.post('/api/users').set('Authorization', asAdmin).send({ username: 'x.admin', display_name: 'X', role: 'admin', password, department_name: BINS });
    expect(retired.status).toBe(400);
    expect(retired.body.message).toBe(ADMIN_ROLE_RETIRED_MESSAGE);
    for (const department of [null, undefined]) {
      const noOffice = await t.http.post('/api/users').set('Authorization', asAdmin).send({ username: 'x.nooffice', display_name: 'X', role: 'reviewer', password, department_name: department });
      expect(noOffice.status).toBe(400);
      expect(noOffice.body.message).toBe(OFFICE_REQUIRED_MESSAGE);
    }

    const bad: Array<[object, RegExp]> = [
      [{ username: 'x.rev', display_name: 'X', role: 'reviewer', password, department_name: 'No Such Department' }, /unknown department 'No Such Department'; known: /],
      [{ username: 'x.rev', display_name: 'X', role: 'reviewer', password, department_name: '   ' }, /department_name must be/],
      [{ username: 'x.rev', display_name: 'X', role: 'reviewer', password, department_name: 7 }, /department_name/],
    ];
    for (const [body, message] of bad) {
      const res = await t.http.post('/api/users').set('Authorization', asAdmin).send(body);
      expect(res.status).toBe(400);
      expect(String(res.body.message)).toMatch(message);
    }
    const id = created.body.user_id as string;
    const list = await t.http.get('/api/users').set('Authorization', asAdmin);
    expect(list.body.find((u: { user_id: string }) => u.user_id === id).department_name).toBe(BINS);

    const moved = await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: ROADS });
    expect(moved.body.department_name).toBe(ROADS);
    expect((await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: 'Nope' })).status).toBe(400);
    const cleared = await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: null });
    expect(cleared.status).toBe(400);
    expect(cleared.body.message).toBe(OFFICE_REQUIRED_MESSAGE);
    const back = await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: BINS, display_name: 'Sanitation 2' });
    expect(back.body).toMatchObject({ department_name: BINS, display_name: 'Sanitation 2' });
    expect((await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ role: 'admin' })).body.message).toBe(ADMIN_ROLE_RETIRED_MESSAGE);

    // an old administrator account becomes an office admin only together with an office
    const old = await insertUser(runtime, 'admin');
    const noOffice = await t.http.patch(`/api/users/${old}`).set('Authorization', asAdmin).send({ role: 'reviewer' });
    expect(noOffice.body.message).toBe(OFFICE_REQUIRED_MESSAGE);
    const converted = await t.http.patch(`/api/users/${old}`).set('Authorization', asAdmin).send({ role: 'reviewer', department_name: ROADS });
    expect(converted.body).toMatchObject({ role: 'reviewer', department_name: ROADS });

    const trail = await runtime.query("SELECT details FROM audit_log WHERE action = 'user.updated' AND entity_id = $1 ORDER BY occurred_at_utc", [id]);
    expect(trail.rows.map((r) => r.details)).toEqual([
      { changed: ['department_name'], department_name: ROADS },
      { changed: ['display_name', 'department_name'], department_name: BINS },
    ]);
  });

  it('S5: the CLI creates one scoped reviewer per department (username from the contact e-mail), skips departments that have one, and never prints a hash', async () => {
    const before = Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n);
    const results = await createDepartmentReviewers(runtime);
    expect(results).toHaveLength(snapshot.departments.length);
    const created = results.filter((r) => r.outcome === 'created');
    const skipped = results.filter((r) => r.outcome === 'department_has_reviewer').map((r) => r.department).sort();
    expect(skipped).toEqual([BINS, ROADS, FALLBACK_DEPARTMENT].sort());         // scoped in beforeAll
    expect(created).toHaveLength(snapshot.departments.length - 3);
    for (const r of created) {
      const dept = snapshot.departments.find((d) => d.name === r.department)!;
      expect(r.username).toBe(usernameFor(dept.contact_email));
      expect(r.password).toMatch(/^[A-Za-z0-9]{20}$/);
      const login = await t.http.post('/api/auth/login').send({ username: r.username, password: r.password });
      expect(login.status).toBe(200);
      expect(login.body.user).toMatchObject({ role: 'reviewer', department_name: r.department, display_name: r.department });
      const audit = await runtime.query("SELECT details::text AS d FROM audit_log WHERE action = 'user.created' AND entity_id = $1", [r.user_id]);
      expect(audit.rows[0].d).not.toContain(r.password);
      expect(JSON.parse(audit.rows[0].d)).toEqual({ role: 'reviewer', department_name: r.department, via: 'cli' });
    }
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before + created.length);

    // a second run changes nothing
    const again = await createDepartmentReviewers(runtime);
    expect(again.every((r) => r.outcome === 'department_has_reviewer')).toBe(true);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before + created.length);
  });
});
