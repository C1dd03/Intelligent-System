/**
 * Offices (migrations 004, 007 and 008), over HTTP against the test database:
 * office staff (a reviewer or department admin with an office) see the
 * complaints routed or forwarded to the office and decide only those that are
 * with it now; the fallback office gets the low-confidence and the
 * prediction-less ones; the super administrator and unscoped (older) reviewers
 * see everything; the super administrator never decides; forwarding moves a
 * complaint to another office; a rejected complaint is kept and never
 * exported; the user API requires an office for office staff; a department
 * admin manages the reviewers of their own office only; the CLI creates a
 * department admin and a reviewer per office.
 */
import { readFileSync } from 'node:fs';

import type { Client } from 'pg';

import { notYourQueue, OUTSIDE_DEPARTMENT } from '../../src/complaints/complaints.service';
import { forwardSameOffice, otherOfficesCategory, REJECT_NEEDS_REASON } from '../../src/reviews/office-actions';
import {
  ADMIN_ROLE_RETIRED_MESSAGE, DEPARTMENT_ADMIN_SCOPE_MESSAGE, NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE, SUPERADMIN_CLI_ONLY_MESSAGE,
} from '../../src/users/account-rules';
import { createDepartmentAccounts, DEPARTMENT_ACCOUNTS, usernameFor } from '../../src/users/create-department-accounts.cli';
import { OFFICE_REQUIRED_MESSAGE, SELF_CHANGE_MESSAGE } from '../../src/users/users.service';
import { FALLBACK_DEPARTMENT, insertUser, ownerClient, resetTestDatabase, routingSnapshot, runtimeClient } from '../database/support';
import { createLoginUser, createTestApp, TestApp } from './app';
import { LOW_CONFIDENCE, MlStub, NO_CATEGORY, predictionBody } from './ml-stub';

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

  it('S1: the schema allows a department on office staff only, only a seeded one, and requires one for a department admin', async () => {
    const adminId = await insertUser(runtime, 'admin');
    await expect(runtime.query('UPDATE users SET department_name = $2 WHERE user_id = $1', [adminId, ROADS])).rejects.toThrow(/users_department_office_staff_only/);
    await expect(runtime.query('UPDATE users SET department_name = $2 WHERE user_id = $1', [general, 'No Such Department'])).rejects.toThrow(/foreign key/);
    await expect(runtime.query("UPDATE users SET role = 'admin' WHERE user_id = $1", [roads])).rejects.toThrow(/users_department_office_staff_only/);
    // a department admin always has an office
    await expect(insertUser(runtime, 'department_admin')).rejects.toThrow(/users_department_admin_has_office/);
    const head = await insertUser(runtime, 'department_admin', ROADS);
    await expect(runtime.query('UPDATE users SET department_name = NULL WHERE user_id = $1', [head])).rejects.toThrow(/users_department_admin_has_office/);
    await expect(runtime.query("UPDATE users SET role = 'department_admin' WHERE user_id = $1", [general])).rejects.toThrow(/users_department_admin_has_office/);
    await runtime.query("UPDATE users SET is_active = false WHERE user_id = $1", [head]);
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

  it('S4: the super administrator creates reviewers and department admins with an office, validates it, and clears it when the role changes', async () => {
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

    // the administrator role is retired; a new reviewer needs an office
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

    // an old administrator account becomes a reviewer or department admin only together with an office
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

  it('S5: the CLI creates one department admin per department by default and a reviewer each with --with-reviewers (usernames from the contact e-mail), skips existing usernames, and never prints a hash', async () => {
    // a username already used by another kind of account is reported, never changed
    const parks = snapshot.departments.find((d) => d.name === 'Parks & Recreation Department')!;
    const taken = usernameFor(parks.contact_email, 'admin');
    await runtime.query("INSERT INTO users (username, display_name, role) VALUES ($1, 'Someone Else', 'submitter')", [taken]);

    const before = Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n);
    // the default: one account per office, its department admin
    const admins = await createDepartmentAccounts(runtime);
    expect(admins).toHaveLength(snapshot.departments.length);
    expect(admins.every((r) => r.role === 'department_admin')).toBe(true);
    // separate reviewer accounts only on request
    const withReviewers = await createDepartmentAccounts(runtime, { withReviewers: true });
    expect(withReviewers).toHaveLength(snapshot.departments.length * DEPARTMENT_ACCOUNTS.length);
    expect(withReviewers.filter((r) => r.role === 'department_admin').every((r) => r.outcome !== 'created')).toBe(true);
    const results = [...admins, ...withReviewers.filter((r) => r.role === 'reviewer')];
    expect(results.filter((r) => r.outcome === 'username_taken')).toEqual([
      { department: parks.name, role: 'department_admin', username: taken, outcome: 'username_taken' },
    ]);
    const created = results.filter((r) => r.outcome === 'created');
    expect(created).toHaveLength(results.length - 1);
    for (const r of created) {
      const dept = snapshot.departments.find((d) => d.name === r.department)!;
      const suffix = r.role === 'department_admin' ? 'admin' : 'reviewer';
      expect(r.username).toBe(usernameFor(dept.contact_email, suffix));
      expect(r.username).toBe(`${dept.contact_email.split('@')[0]}.${suffix}`);
      expect(r.password).toMatch(/^[A-Za-z0-9]{20}$/);
      const login = await t.http.post('/api/auth/login').send({ username: r.username, password: r.password });
      expect(login.status).toBe(200);
      expect(login.body.user).toMatchObject({ role: r.role, department_name: r.department, display_name: `${r.department} ${suffix}` });
      const audit = await runtime.query("SELECT details::text AS d FROM audit_log WHERE action = 'user.created' AND entity_id = $1", [r.user_id]);
      expect(audit.rows[0].d).not.toContain(r.password);
      expect(JSON.parse(audit.rows[0].d)).toEqual({ role: r.role, department_name: r.department, via: 'cli' });
    }
    expect(new Set(created.filter((r) => r.role === 'department_admin').map((r) => r.department)).size).toBe(snapshot.departments.length - 1);
    expect(new Set(created.filter((r) => r.role === 'reviewer').map((r) => r.department)).size).toBe(snapshot.departments.length);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before + created.length);
    expect((await runtime.query('SELECT role FROM users WHERE username = $1', [taken])).rows[0].role).toBe('submitter');

    // a second run changes nothing
    const again = await createDepartmentAccounts(runtime, { withReviewers: true });
    expect(again.filter((r) => r.outcome === 'exists')).toHaveLength(created.length);
    expect(again.filter((r) => r.outcome === 'created')).toHaveLength(0);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before + created.length);
  });

  it('S8: a department admin works the office\'s complaints as a reviewer does: own office only, never reveal, audit or data tools', async () => {
    const head = await insertUser(runtime, 'department_admin', ROADS);
    const me = await t.http.get('/api/auth/me').set('Authorization', t.bearer(head));
    expect(me.body).toMatchObject({ role: 'department_admin', department_name: ROADS });

    const road = (await submit()).complaint.complaint_id;                                 // -> Public Works
    const bin = (await submit({ predicted_category: 'Waste & Sanitation', predicted_department: BINS })).complaint.complaint_id;
    const queue = await listIds(head);
    expect(queue).toContain(road);
    expect(queue).not.toContain(bin);
    const outside = await t.http.get(`/api/complaints/${bin}`).set('Authorization', t.bearer(head));
    expect(outside.status).toBe(403);
    expect(outside.body.message).toBe(OUTSIDE_DEPARTMENT);
    expect((await review(bin, { decision: 'confirmed' }, head)).status).toBe(403);

    // approve with an own category; another office's category is refused
    expect((await review(road, { decision: 'corrected', final_category: 'Waste & Sanitation' }, head)).body.message).toBe(otherOfficesCategory(BINS));
    const approved = await review(road, { decision: 'confirmed' }, head);
    expect(approved.status).toBe(201);
    expect(approved.body).toMatchObject({ status: 'reviewed', latest_review: { decision: 'confirmed', final_department: ROADS, reviewer_id: head } });

    // forward: the receiving office decides, the forwarding office no longer can
    const other = (await submit()).complaint.complaint_id;
    expect((await review(other, { decision: 'forwarded', forward_to: BINS }, head)).status).toBe(201);
    const late = await review(other, { decision: 'confirmed' }, head);
    expect(late.status).toBe(403);
    expect(late.body.message).toBe(notYourQueue(BINS));

    // reject with a reason
    const joke = (await submit()).complaint.complaint_id;
    expect((await review(joke, { decision: 'rejected' }, head)).body.message).toBe(REJECT_NEEDS_REASON);
    expect((await review(joke, { decision: 'rejected', correction_note: 'not a real road' }, head)).status).toBe(201);
    expect(await listIds(head, 'rejected')).toContain(joke);

    expect((await t.http.get('/api/dashboard/summary').set('Authorization', t.bearer(head))).status).toBe(200);
    expect((await t.http.get(`/api/complaints/${road}?reveal=1`).set('Authorization', t.bearer(head))).status).toBe(403);
    for (const path of ['/api/audit', '/api/datasets']) expect((await t.http.get(path).set('Authorization', t.bearer(head))).status).toBe(403);
    expect((await t.http.post(`/api/complaints/${bin}/blind`).set('Authorization', t.bearer(head))).status).toBe(403);
  });

  it('S9: only the super administrator creates or reactivates accounts; a department admin renames, resets and deactivates the reviewers of their own office only', async () => {
    const asSuper = t.bearer(admin);
    const password = 'a password for the office';
    // the super administrator creates a department admin (office required)
    const noOffice = await t.http.post('/api/users').set('Authorization', asSuper)
      .send({ username: 'roads.head', display_name: 'Roads Head', role: 'department_admin', password });
    expect(noOffice.status).toBe(400);
    expect(noOffice.body.message).toBe(OFFICE_REQUIRED_MESSAGE);
    const head = await t.http.post('/api/users').set('Authorization', asSuper)
      .send({ username: 'roads.head', display_name: 'Roads Head', role: 'department_admin', password, department_name: ROADS });
    expect(head.status).toBe(201);
    expect(head.body).toMatchObject({ role: 'department_admin', department_name: ROADS });
    const asHead = t.bearer(head.body.user_id);

    // the list holds the own office's accounts only
    const list = (await t.http.get('/api/users').set('Authorization', asHead)).body as Array<{ user_id: string; department_name: string | null }>;
    expect(list.length).toBeGreaterThan(1);
    expect(list.every((u) => u.department_name === ROADS)).toBe(true);
    expect(list.map((u) => u.user_id)).toEqual(expect.arrayContaining([head.body.user_id, roads]));
    expect(list.map((u) => u.user_id)).not.toContain(bins);

    // no new accounts from a department admin, for any office or role; nothing is stored
    const before = Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n);
    const refusedCreates: object[] = [
      { username: 'x.zero', display_name: 'X', role: 'reviewer', password },
      { username: 'x.one', display_name: 'X', role: 'reviewer', password, department_name: ROADS },
      { username: 'x.two', display_name: 'X', role: 'reviewer', password, department_name: BINS },
      { username: 'x.three', display_name: 'X', role: 'department_admin', password, department_name: ROADS },
    ];
    // refused by the guard, before the body is read or validated
    for (const body of [...refusedCreates, { username: 'x.four', display_name: 'X', role: 'superadmin', password }, {}]) {
      const res = await t.http.post('/api/users').set('Authorization', asHead).send(body);
      expect(res.status).toBe(403);
      expect(res.body.message).toBe('role department_admin is not allowed here; allowed: superadmin');
    }
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before);

    // the super administrator creates a reviewer for the office
    const created = await t.http.post('/api/users').set('Authorization', asSuper)
      .send({ username: 'roads.helper', display_name: 'Roads Helper', role: 'reviewer', password, department_name: ROADS });
    expect(created.status).toBe(201);
    const audit = await runtime.query("SELECT actor_user_id, details FROM audit_log WHERE action = 'user.created' AND entity_id = $1", [created.body.user_id]);
    expect(audit.rows[0]).toMatchObject({ actor_user_id: admin, details: { role: 'reviewer', department_name: ROADS } });

    // the own office's reviewer: rename, deactivate, reset; reactivating it is the super administrator's; never move or promote
    const helper = created.body.user_id as string;
    expect((await t.http.patch(`/api/users/${helper}`).set('Authorization', asHead).send({ display_name: 'Roads Helper 2', is_active: false })).body)
      .toMatchObject({ display_name: 'Roads Helper 2', is_active: false });
    const reactivate = await t.http.patch(`/api/users/${helper}`).set('Authorization', asHead).send({ is_active: true });
    expect(reactivate.status).toBe(403);
    expect(reactivate.body.message).toBe(NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE);
    expect((await runtime.query('SELECT is_active FROM users WHERE user_id = $1', [helper])).rows[0].is_active).toBe(false);
    expect((await t.http.patch(`/api/users/${helper}`).set('Authorization', asSuper).send({ is_active: true })).body.is_active).toBe(true);
    expect((await t.http.post(`/api/users/${helper}/password`).set('Authorization', asHead).send({ new_password: 'a brand new helper password' })).status).toBe(204);
    expect((await t.http.post('/api/auth/login').send({ username: 'roads.helper', password: 'a brand new helper password' })).status).toBe(200);
    for (const patch of [{ department_name: BINS }, { department_name: null }, { role: 'department_admin' }]) {
      const res = await t.http.patch(`/api/users/${helper}`).set('Authorization', asHead).send(patch);
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(DEPARTMENT_ADMIN_SCOPE_MESSAGE);
    }

    // nothing outside: another office's reviewer, another department admin, an older unscoped reviewer, the super administrator
    const peer = await insertUser(runtime, 'department_admin', ROADS);
    for (const target of [bins, peer, general]) {
      expect((await t.http.patch(`/api/users/${target}`).set('Authorization', asHead).send({ display_name: 'Nope' })).status).toBe(403);
      expect((await t.http.post(`/api/users/${target}/password`).set('Authorization', asHead).send({ new_password: 'a password for nobody' })).status).toBe(403);
    }
    expect((await t.http.patch(`/api/users/${admin}`).set('Authorization', asHead).send({ display_name: 'Nope' })).body.message).toBe(SUPERADMIN_CLI_ONLY_MESSAGE);

    // the own account: display name and password only
    expect((await t.http.patch(`/api/users/${head.body.user_id}`).set('Authorization', asHead).send({ display_name: 'Roads Head 2' })).status).toBe(200);
    expect((await t.http.patch(`/api/users/${head.body.user_id}`).set('Authorization', asHead).send({ is_active: false })).body.message).toBe(SELF_CHANGE_MESSAGE);
    expect((await t.http.patch(`/api/users/${head.body.user_id}`).set('Authorization', asHead).send({ department_name: BINS })).status).toBe(403);

    // the super administrator moves the department admin and turns them into a reviewer and back
    expect((await t.http.patch(`/api/users/${head.body.user_id}`).set('Authorization', asSuper).send({ role: 'reviewer' })).body)
      .toMatchObject({ role: 'reviewer', department_name: ROADS });
    expect((await t.http.patch(`/api/users/${head.body.user_id}`).set('Authorization', asSuper).send({ role: 'department_admin', department_name: BINS })).body)
      .toMatchObject({ role: 'department_admin', department_name: BINS });
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = ANY($1)', [[head.body.user_id, peer, helper]]);
  });

  it('S10: one department admin per office, no reviewer accounts: manual review, corrections to another office, the full record and audit trail; deactivated accounts reach nothing', async () => {
    const triageHead = await insertUser(runtime, 'department_admin', FALLBACK_DEPARTMENT);
    const roadsHead = await insertUser(runtime, 'department_admin', ROADS);
    const binsHead = await insertUser(runtime, 'department_admin', BINS);
    const queue = async (user: string) => listIds(user);
    const get = (id: string, user: string) => t.http.get(`/api/complaints/${id}`).set('Authorization', t.bearer(user));

    // 1. low confidence -> "Needs Manual Review": the triage office forwards it, the receiving office approves with its own category
    const low = await submit(LOW_CONFIDENCE);
    const lowId = low.complaint.complaint_id as string;
    expect(low.prediction).toMatchObject({ predicted_department: FALLBACK_DEPARTMENT, needs_manual_review: true });
    expect(await queue(triageHead)).toContain(lowId);
    expect((await get(lowId, roadsHead)).status).toBe(403);                               // never routed to Public Works
    expect((await review(lowId, { decision: 'forwarded', forward_to: BINS }, admin)).status).toBe(403);   // the super administrator never reviews
    expect((await review(lowId, { decision: 'confirmed' }, triageHead)).status).toBe(400);              // the triage office has no categories of its own
    const forwarded = await review(lowId, { decision: 'forwarded', forward_to: BINS, correction_note: 'pests near the bins' }, triageHead);
    expect(forwarded.status).toBe(201);
    expect(await queue(triageHead)).not.toContain(lowId);
    expect(await queue(binsHead)).toContain(lowId);
    expect((await review(lowId, { decision: 'rejected', correction_note: 'not ours any more' }, triageHead)).status).toBe(403);
    const approved = await review(lowId, { decision: 'corrected', final_category: 'Waste & Sanitation', correction_note: 'overflowing bins' }, binsHead);
    expect(approved.status).toBe(201);

    // the record keeps the original prediction beside both decisions, each with its reviewer and time
    const rec = (await get(lowId, binsHead)).body;
    expect(rec.prediction).toMatchObject({
      prediction_id: low.prediction.prediction_id, predicted_category: LOW_CONFIDENCE.predicted_category,
      predicted_department: FALLBACK_DEPARTMENT, confidence: LOW_CONFIDENCE.confidence, needs_manual_review: true,
    });
    expect(rec.reviews).toHaveLength(2);
    const [first, second] = rec.reviews;
    expect(first).toMatchObject({ decision: 'forwarded', final_category: null, final_department: BINS, reviewer_id: triageHead, prediction_id: low.prediction.prediction_id, correction_note: 'pests near the bins' });
    expect(second).toMatchObject({ decision: 'corrected', final_category: 'Waste & Sanitation', final_department: BINS, reviewer_id: binsHead, category_changed: true, prediction_id: low.prediction.prediction_id });
    expect(Date.parse(second.reviewed_at_utc)).toBeGreaterThanOrEqual(Date.parse(first.reviewed_at_utc));
    expect(rec).toMatchObject({ status: 'reviewed', latest_review: { review_id: second.review_id } });
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM predictions WHERE complaint_id = $1', [lowId])).rows[0].n)).toBe(1);
    const trail = await runtime.query(
      "SELECT actor_user_id, details->>'decision' AS decision, details->>'final_department' AS office FROM audit_log WHERE action = 'review.recorded' AND details->>'complaint_id' = $1 ORDER BY occurred_at_utc", [lowId],
    );
    expect(trail.rows).toEqual([
      { actor_user_id: triageHead, decision: 'forwarded', office: BINS },
      { actor_user_id: binsHead, decision: 'corrected', office: BINS },
    ]);

    // 2. a failed prediction (ML service down) waits with the triage office, which retries it; it then goes to its office
    stub.predict = () => ({ status: 503, body: { detail: 'down' } });
    const failed = (await t.http.post('/api/complaints').send({ text: `scoped complaint ${++counter}` })).body;
    const failedId = failed.complaint.complaint_id as string;
    expect(failed.prediction_error.reason).toBe('unavailable');
    expect(await queue(triageHead)).toContain(failedId);
    expect((await get(failedId, roadsHead)).status).toBe(403);
    expect((await review(failedId, { decision: 'forwarded', forward_to: ROADS }, triageHead)).status).toBe(409);   // nothing to review before a prediction
    expect((await t.http.post(`/api/complaints/${failedId}/prediction`).set('Authorization', t.bearer(roadsHead))).status).toBe(403);
    stub.reset();
    const retried = await t.http.post(`/api/complaints/${failedId}/prediction`).set('Authorization', t.bearer(triageHead));
    expect(retried.status).toBe(201);
    expect(retried.body.prediction.predicted_department).toBe(ROADS);
    expect(await queue(roadsHead)).toContain(failedId);
    expect((await review(failedId, { decision: 'confirmed' }, roadsHead)).status).toBe(201);

    // 3. unclassifiable text: the triage office forwards it; the receiving office chooses the category
    const blank = await submit(NO_CATEGORY);
    const blankId = blank.complaint.complaint_id as string;
    expect(await queue(triageHead)).toContain(blankId);
    expect((await review(blankId, { decision: 'forwarded', forward_to: ROADS }, triageHead)).status).toBe(201);
    expect((await review(blankId, { decision: 'confirmed' }, roadsHead)).status).toBe(400);                  // no category to confirm
    expect((await review(blankId, { decision: 'corrected', final_category: 'Road Infrastructure' }, roadsHead)).status).toBe(201);

    // a deactivated (consolidated) account reaches nothing, its decisions stay on record
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = $1', [binsHead]);
    expect((await get(lowId, binsHead)).status).toBe(401);
    expect((await get(lowId, admin)).body.reviews[1].reviewer_id).toBe(binsHead);
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = ANY($1)', [[triageHead, roadsHead]]);
  });
});
