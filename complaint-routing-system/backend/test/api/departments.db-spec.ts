/**
 * Department-scoped review (migration 004), over HTTP against the test
 * database: a reviewer tied to a department sees and decides that
 * department's complaints only; the fallback department's reviewer gets the
 * low-confidence and the prediction-less ones; admins and unscoped reviewers
 * see everything; admins never decide; the admin user API validates the
 * department; the CLI creates one scoped account per department.
 */
import type { Client } from 'pg';

import { OUTSIDE_DEPARTMENT } from '../../src/complaints/complaints.service';
import { createDepartmentReviewers, usernameFor } from '../../src/users/create-department-reviewers.cli';
import { DEPARTMENT_REVIEWER_ONLY } from '../../src/users/users.service';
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
  let admin: string;
  let superadmin: string;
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
    admin = await insertUser(runtime, 'admin');
    superadmin = await insertUser(runtime, 'superadmin');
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

  it('S3: a department reviewer decides inside the department only; admins never decide; a correction to another department is recorded and moves the complaint there', async () => {
    const road = await submit();
    const id = road.complaint.complaint_id;
    const refused = await review(id, { decision: 'confirmed' }, bins);
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe(OUTSIDE_DEPARTMENT);
    const byAdmin = await review(id, { decision: 'confirmed' }, admin);
    expect(byAdmin.status).toBe(403);
    expect(byAdmin.body.message).toMatch(/role admin is not allowed here; allowed: reviewer/);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM reviews WHERE complaint_id = $1', [id])).rows[0].n)).toBe(0);

    const corrected = await review(id, { decision: 'corrected', final_category: 'Waste & Sanitation', correction_note: 'bins, not a pothole' }, roads);
    expect(corrected.status).toBe(201);
    expect(corrected.body.latest_review).toMatchObject({
      decision: 'corrected', final_category: 'Waste & Sanitation', final_department: snapshot.routing['Waste & Sanitation'], override: true, reviewer_id: roads,
    });
    // history: the complaint belongs to both the department it was routed to and the one it was sent to
    expect(await listIds(roads, 'reviewed')).toContain(id);
    expect(await listIds(bins, 'reviewed')).toContain(id);
    expect(await listIds(triage, 'reviewed')).not.toContain(id);
    expect(await listIds(roads)).not.toContain(id);
    // Sanitation may now add its own review; Public Works still may too
    expect((await review(id, { decision: 'confirmed' }, bins)).status).toBe(201);
    expect((await review(id, { decision: 'confirmed' }, general)).status).toBe(201);

    // the fallback reviewer refers or decides what the model could not route; confirming a low-confidence suggestion routes through the table
    const low = await submit(LOW_CONFIDENCE);
    const decided = await review(low.complaint.complaint_id, { decision: 'confirmed' }, triage);
    expect(decided.status).toBe(201);
    expect(decided.body.latest_review.final_department).toBe(snapshot.routing[LOW_CONFIDENCE.predicted_category]);
  });

  it('S4: the admin user API validates the department and clears it when the role changes', async () => {
    const asAdmin = t.bearer(admin);
    const password = 'a password for sanitation';
    const created = await t.http.post('/api/users').set('Authorization', asAdmin)
      .send({ username: 'sanitation.two', display_name: 'Sanitation Two', role: 'reviewer', password, department_name: BINS });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ role: 'reviewer', department_name: BINS });
    const login = await t.http.post('/api/auth/login').send({ username: 'sanitation.two', password });
    expect(login.body.user.department_name).toBe(BINS);
    const audit = await runtime.query("SELECT details FROM audit_log WHERE action = 'user.created' AND entity_id = $1", [created.body.user_id]);
    expect(audit.rows[0].details).toEqual({ role: 'reviewer', department_name: BINS });

    // an admin account (a superadmin's to create) never carries a department
    const asSuperadmin = t.bearer(superadmin);
    const adminWithDepartment = { username: 'x.admin', display_name: 'X', role: 'admin', password, department_name: BINS };
    const deptOnAdmin = await t.http.post('/api/users').set('Authorization', asSuperadmin).send(adminWithDepartment);
    expect(deptOnAdmin.status).toBe(400);
    expect(deptOnAdmin.body.message).toBe(DEPARTMENT_REVIEWER_ONLY);
    expect((await t.http.post('/api/users').set('Authorization', asAdmin).send(adminWithDepartment)).status).toBe(403);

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
    expect((await t.http.post('/api/users').set('Authorization', asAdmin)
      .send({ username: 'x.unscoped', display_name: 'X', role: 'reviewer', password, department_name: null })).body.department_name).toBeNull();

    const id = created.body.user_id as string;
    const list = await t.http.get('/api/users').set('Authorization', asAdmin);
    expect(list.body.find((u: { user_id: string }) => u.user_id === id).department_name).toBe(BINS);

    const moved = await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: ROADS });
    expect(moved.body.department_name).toBe(ROADS);
    expect((await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: 'Nope' })).status).toBe(400);
    const cleared = await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: null });
    expect(cleared.body.department_name).toBeNull();
    const back = await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ department_name: BINS, display_name: 'Sanitation 2' });
    expect(back.body).toMatchObject({ department_name: BINS, display_name: 'Sanitation 2' });
    // a role change away from reviewer clears the department in the same write (promotion to admin: a superadmin's call)
    expect((await t.http.patch(`/api/users/${id}`).set('Authorization', asAdmin).send({ role: 'admin' })).status).toBe(403);
    const promoted = await t.http.patch(`/api/users/${id}`).set('Authorization', asSuperadmin).send({ role: 'admin' });
    expect(promoted.status).toBe(200);
    expect(promoted.body).toMatchObject({ role: 'admin', department_name: null });
    expect((await t.http.patch(`/api/users/${id}`).set('Authorization', asSuperadmin).send({ role: 'admin', department_name: BINS })).status).toBe(400);
    const demoted = await t.http.patch(`/api/users/${id}`).set('Authorization', asSuperadmin).send({ role: 'reviewer', department_name: BINS });
    expect(demoted.body).toMatchObject({ role: 'reviewer', department_name: BINS });
    const trail = await runtime.query("SELECT details FROM audit_log WHERE action = 'user.updated' AND entity_id = $1 ORDER BY occurred_at_utc", [id]);
    expect(trail.rows.map((r) => r.details)).toEqual([
      { changed: ['department_name'], department_name: ROADS },
      { changed: ['department_name'], department_name: null },
      { changed: ['display_name', 'department_name'], department_name: BINS },
      { changed: ['role', 'department_name'], role: 'admin', department_name: null },
      { changed: ['role', 'department_name'], role: 'reviewer', department_name: BINS },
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
