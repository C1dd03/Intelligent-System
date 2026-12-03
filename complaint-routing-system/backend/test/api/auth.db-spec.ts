import { JwtService } from '@nestjs/jwt';
import type { Client } from 'pg';

import { TokenService } from '../../src/auth/token.service';
import { REVEAL_SUPERADMIN_ONLY, SIGNED_IN_DO_NOT_SUBMIT } from '../../src/complaints/complaints.controller';
import configuration from '../../src/config/configuration';
import { insertUser, ownerClient, resetTestDatabase, runtimeClient } from '../database/support';
import { createLoginUser, createTestApp, LoginUser, TestApp } from './app';
import { MlStub } from './ml-stub';

const POTHOLE = 'there is a large pothole on the main road near the bus stop';

describe('authentication and access (roadmap step 4)', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let submitter: LoginUser;
  let reviewer: LoginUser;
  let admin: LoginUser;
  let superadmin: LoginUser;
  let deptAdmin: LoginUser;     // department admin of Public Works, where the pothole is routed
  let inactive: LoginUser;
  let noPassword: string;

  const login = (username: string, password: string) => t.http.post('/api/auth/login').send({ username, password });
  const tokenOf = async (u: LoginUser): Promise<string> => {
    const res = await login(u.username, u.password);
    expect(res.status).toBe(200);
    return `Bearer ${res.body.access_token}`;
  };
  const loginFailures = (username: string) =>
    runtime.query("SELECT details FROM audit_log WHERE action = 'auth.login_failed' AND details->>'username' = $1 ORDER BY occurred_at_utc", [username]);
  const submitPothole = async () => {
    const res = await t.http.post('/api/complaints').send({ text: POTHOLE });
    expect(res.status).toBe(201);
    return res.body.complaint.complaint_id as string;
  };

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    submitter = await createLoginUser(runtime, 'submitter');
    reviewer = await createLoginUser(runtime, 'reviewer');
    admin = await createLoginUser(runtime, 'admin');
    superadmin = await createLoginUser(runtime, 'superadmin');
    deptAdmin = await createLoginUser(runtime, 'department_admin', undefined, 'Public Works Department');
    inactive = await createLoginUser(runtime, 'reviewer');
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = $1', [inactive.user_id]);
    noPassword = await insertUser(runtime, 'reviewer');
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

  it('B1: login returns a bearer token, the user without any hash, and the token works on /api/auth/me', async () => {
    const res = await login(reviewer.username, reviewer.password);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ token_type: 'Bearer', expires_in: 28800 });
    expect(res.body.user).toEqual({ user_id: reviewer.user_id, username: reviewer.username, display_name: 'Test reviewer', role: 'reviewer', department_name: null });
    expect(JSON.stringify(res.body)).not.toMatch(/scrypt|password/);
    const me = await t.http.get('/api/auth/me').set('Authorization', `Bearer ${res.body.access_token}`);
    expect(me.status).toBe(200);
    expect(me.body).toEqual(res.body.user);
    const audit = await runtime.query("SELECT actor_user_id, entity_id FROM audit_log WHERE action = 'auth.login_succeeded' AND entity_id = $1", [reviewer.user_id]);
    expect(audit.rows.length).toBeGreaterThanOrEqual(1);
    expect(audit.rows[0]).toEqual({ actor_user_id: reviewer.user_id, entity_id: reviewer.user_id });
  });

  it('B2: every login failure answers the identical 401; the reason goes only to the audit log', async () => {
    const wrong = 'definitely-not-the-password';
    const cases: Array<[string, string, string]> = [
      ['no_such_user_zz', wrong, 'unknown_user'],
      [reviewer.username, wrong, 'wrong_password'],
      [inactive.username, inactive.password, 'inactive'],
      [(await runtime.query('SELECT username FROM users WHERE user_id = $1', [noPassword])).rows[0].username as string, wrong, 'no_password'],
    ];
    const bodies: string[] = [];
    for (const [username, password, reason] of cases) {
      const res = await login(username, password);
      expect(res.status).toBe(401);
      bodies.push(JSON.stringify(res.body));
      expect(res.body.message).toBe('invalid username or password');
      const failures = await loginFailures(username);
      expect(failures.rows[failures.rows.length - 1]?.details).toEqual({ username, reason });
    }
    expect(new Set(bodies).size).toBe(1);
    const all = await runtime.query('SELECT details::text AS d FROM audit_log');
    for (const row of all.rows) {
      expect(String(row.d)).not.toContain(wrong);
      expect(String(row.d)).not.toContain(reviewer.password);
      expect(String(row.d)).not.toContain('scrypt$');
    }
  });

  it('B3: five wrong passwords, then the sixth attempt is 429 with audit reason rate_limited', async () => {
    const victim = await createLoginUser(runtime, 'submitter');
    for (let i = 0; i < 5; i++) expect((await login(victim.username, 'wrong-password-attempt')).status).toBe(401);
    const sixth = await login(victim.username, victim.password);   // even the right password is refused while blocked
    expect(sixth.status).toBe(429);
    expect(sixth.body).toMatchObject({ statusCode: 429, message: 'too many failed logins; try again later', error: 'Too Many Requests' });
    const failures = await loginFailures(victim.username);
    expect(failures.rows.map((r) => (r.details as { reason: string }).reason)).toEqual([
      'wrong_password', 'wrong_password', 'wrong_password', 'wrong_password', 'wrong_password', 'rate_limited',
    ]);
    // other usernames are unaffected
    expect((await login(reviewer.username, reviewer.password)).status).toBe(200);
  });

  it('B4: X-Actor-Id grants nothing any more', async () => {
    const id = await submitPothole();
    const header = { 'X-Actor-Id': reviewer.user_id };
    expect((await t.http.get('/api/complaints').set(header)).status).toBe(401);
    expect((await t.http.get(`/api/complaints/${id}`).set(header)).status).toBe(401);
    expect((await t.http.post(`/api/complaints/${id}/prediction`).set(header).send()).status).toBe(401);
    expect((await t.http.post(`/api/complaints/${id}/reviews`).set(header).send({ decision: 'confirmed' })).status).toBe(401);
    expect((await t.http.get('/api/auth/me').set(header)).status).toBe(401);
    expect((await t.http.get('/api/users').set({ 'X-Actor-Id': admin.user_id })).status).toBe(401);
  });

  it('B5: expired, tampered and foreign tokens are 401; deactivation and demotion apply at once', async () => {
    const id = await submitPothole();
    const expired = t.bearer(reviewer.user_id, -10);
    expect((await t.http.get('/api/auth/me').set('Authorization', expired)).status).toBe(401);

    const good = t.tokens.sign(reviewer.user_id).access_token;
    const [h, , s] = good.split('.');
    const tampered = `${h}.${Buffer.from(JSON.stringify({ sub: admin.user_id, iss: 'complaint-routing-backend', iat: 1, exp: 4102444800 })).toString('base64url')}.${s}`;
    expect((await t.http.get('/api/auth/me').set('Authorization', `Bearer ${tampered}`)).status).toBe(401);

    const foreign = new TokenService(new JwtService({}), 'a-different-secret-that-is-long-enough-0123456789').sign(reviewer.user_id).access_token;
    expect((await t.http.get('/api/auth/me').set('Authorization', `Bearer ${foreign}`)).status).toBe(401);

    const victim = await createLoginUser(runtime, 'reviewer');
    const token = await tokenOf(victim);
    expect((await t.http.get(`/api/complaints/${id}`).set('Authorization', token)).status).toBe(200);
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = $1', [victim.user_id]);
    expect((await t.http.get(`/api/complaints/${id}`).set('Authorization', token)).status).toBe(401);
    expect((await login(victim.username, victim.password)).status).toBe(401);

    const demoted = await createLoginUser(runtime, 'reviewer');
    const demotedToken = await tokenOf(demoted);
    await runtime.query("UPDATE users SET role = 'submitter' WHERE user_id = $1", [demoted.user_id]);
    const refused = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', demotedToken).send({ decision: 'confirmed' });
    expect(refused.status).toBe(403);
  });

  it('B6: the access matrix (F4, office workflow) for anonymous, an old submitter account, reviewer, the retired admin role, superadmin and department admin', async () => {
    const id = await submitPothole();
    const callers: Array<[string, string | null]> = [
      ['anonymous', null], ['submitter', await tokenOf(submitter)], ['reviewer', await tokenOf(reviewer)], ['admin', await tokenOf(admin)],
      ['superadmin', await tokenOf(superadmin)], ['department_admin', await tokenOf(deptAdmin)],
    ];
    const rows: Array<[string, string, unknown, number[]]> = [
      ['GET', '/api/health', undefined, [200, 200, 200, 200, 200, 200]],
      ['GET', '/api/ready', undefined, [200, 200, 200, 200, 200, 200]],
      ['GET', '/api/categories', undefined, [200, 200, 200, 200, 200, 200]],
      ['GET', '/api/departments', undefined, [200, 200, 200, 200, 200, 200]],
      ['GET', '/api/geocode/reverse?lat=14.5&lng=121', undefined, [503, 503, 503, 503, 503, 503]],   // public; lookups are off in tests
      ['POST', '/api/auth/login', { username: submitter.username, password: submitter.password }, [200, 200, 200, 200, 200, 200]],
      ['POST', '/api/complaints', { text: POTHOLE }, [201, 403, 403, 403, 403, 403]],   // complaints come from the public; signed-in accounts monitor
      ['GET', '/api/auth/me', undefined, [401, 200, 200, 200, 200, 200]],
      ['POST', '/api/auth/password', { current_password: 'wrong-current-password', new_password: 'another valid password' }, [401, 400, 400, 400, 400, 400]],
      // office staff (reviewers, department admins) work complaints, the super administrator views them; the retired admin role reaches nothing
      ['GET', '/api/complaints', undefined, [401, 403, 200, 403, 200, 200]],
      ['GET', `/api/complaints/${id}`, undefined, [401, 403, 200, 403, 200, 200]],
      ['GET', `/api/complaints/${id}?reveal=1`, undefined, [401, 403, 403, 403, 200, 403]],
      ['POST', `/api/complaints/${id}/prediction`, undefined, [401, 403, 409, 403, 409, 409]],
      // only office staff decide (the department admin's is a second decision, appended)
      ['POST', `/api/complaints/${id}/reviews`, { decision: 'confirmed' }, [401, 403, 201, 403, 403, 201]],
      ['GET', '/api/dashboard/summary', undefined, [401, 403, 200, 403, 200, 200]],
      ['GET', '/api/datasets', undefined, [401, 403, 403, 403, 200, 403]],
      ['GET', '/api/audit', undefined, [401, 403, 403, 403, 200, 403]],
      // the super administrator manages and alone creates accounts; a department admin the existing reviewers of their own office (not this submitter)
      ['GET', '/api/users', undefined, [401, 403, 403, 403, 200, 200]],
      ['POST', '/api/users', {}, [401, 403, 403, 403, 400, 403]],
      ['PATCH', `/api/users/${submitter.user_id}`, { display_name: 'Renamed Submitter' }, [401, 403, 403, 403, 200, 403]],
      ['POST', `/api/users/${submitter.user_id}/password`, { new_password: 'a brand new password' }, [401, 403, 403, 403, 204, 403]],
    ];
    const observed: string[] = [];
    const expected: string[] = [];
    for (const [method, path, body, statuses] of rows) {
      for (const [i, [name, auth]] of callers.entries()) {
        let req = t.http[method.toLowerCase() as 'get' | 'post' | 'patch'](path);
        if (auth) req = req.set('Authorization', auth);
        const res = body === undefined ? await req.send() : await req.send(body as object);
        observed.push(`${method} ${path} as ${name}: ${res.status}`);
        expected.push(`${method} ${path} as ${name}: ${statuses[i]}`);
      }
    }
    expect(observed).toEqual(expected);
    // the password reset above changed the submitter's password; keep the fixture usable
    submitter.password = 'a brand new password';
  });

  it('B7: complaints are submitted anonymously (actor null); any signed-in account is refused (403); an invalid token stores nothing', async () => {
    const anonymous = await t.http.post('/api/complaints').send({ text: POTHOLE });
    expect(anonymous.status).toBe(201);
    const a1 = await runtime.query("SELECT actor_user_id FROM audit_log WHERE action = 'complaint.submitted' AND entity_id = $1", [anonymous.body.complaint.complaint_id]);
    expect(a1.rows[0].actor_user_id).toBeNull();

    const before = Number((await runtime.query('SELECT count(*)::int AS n FROM complaints')).rows[0].n);
    // tokens resolved before the requests are created: supertest reuses one ephemeral server per request
    const tokens = [await tokenOf(submitter), await tokenOf(reviewer), await tokenOf(admin), await tokenOf(superadmin), await tokenOf(deptAdmin)];
    for (const token of tokens) {
      const signedIn = await t.http.post('/api/complaints').set('Authorization', token).send({ text: POTHOLE });
      expect(signedIn.status).toBe(403);
      expect(signedIn.body.message).toBe(SIGNED_IN_DO_NOT_SUBMIT);
    }
    const invalid = await t.http.post('/api/complaints').set('Authorization', 'Bearer not-a-token').send({ text: POTHOLE });
    expect(invalid.status).toBe(401);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM complaints')).rows[0].n)).toBe(before);
    expect(stub.requests.filter((r) => r.path === '/predict')).toHaveLength(1);
  });

  it('B8: reveal=1 on a blind, undecided complaint is 403 for a reviewer and 200 with the prediction for the super administrator', async () => {
    const id = await submitPothole();
    await runtime.query('INSERT INTO blind_assignments (complaint_id, assigned_by) VALUES ($1, $2)', [id, superadmin.user_id]);
    const asReviewer = await tokenOf(reviewer);
    const asAdmin = await tokenOf(superadmin);
    const plain = await t.http.get(`/api/complaints/${id}`).set('Authorization', asReviewer);
    expect(plain.status).toBe(200);
    expect(plain.body.prediction_withheld).toBe(true);
    const reviewerReveal = await t.http.get(`/api/complaints/${id}?reveal=1`).set('Authorization', asReviewer);
    expect(reviewerReveal.status).toBe(403);
    expect(reviewerReveal.body.message).toBe(REVEAL_SUPERADMIN_ONLY);
    const adminReveal = await t.http.get(`/api/complaints/${id}?reveal=1`).set('Authorization', asAdmin);
    expect(adminReveal.status).toBe(200);
    expect(adminReveal.body.prediction_withheld).toBe(false);
    expect(adminReveal.body.prediction.predicted_category).toBe('Road Infrastructure');
  });

  it('B9: reviewer_id is the token user and cannot be supplied in the body', async () => {
    const id = await submitPothole();
    const asReviewer = await tokenOf(reviewer);
    const overridden = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', asReviewer)
      .send({ decision: 'confirmed', reviewer_id: admin.user_id });
    expect(overridden.status).toBe(400);
    const res = await t.http.post(`/api/complaints/${id}/reviews`).set('Authorization', asReviewer).send({ decision: 'confirmed' });
    expect(res.status).toBe(201);
    expect(res.body.latest_review.reviewer_id).toBe(reviewer.user_id);
    const stored = await runtime.query('SELECT reviewer_id FROM reviews WHERE complaint_id = $1', [id]);
    expect(stored.rows).toEqual([{ reviewer_id: reviewer.user_id }]);
  });

  it('B11: password change requires the current password; then only the new one logs in', async () => {
    const user = await createLoginUser(runtime, 'reviewer');
    const token = await tokenOf(user);
    const wrong = await t.http.post('/api/auth/password').set('Authorization', token).send({ current_password: 'not-the-current-one', new_password: 'a completely new password' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.message).toBe('current password is incorrect');
    const weak = await t.http.post('/api/auth/password').set('Authorization', token).send({ current_password: user.password, new_password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.message).toBe('password must be 12 to 128 characters');
    const ok = await t.http.post('/api/auth/password').set('Authorization', token).send({ current_password: user.password, new_password: 'a completely new password' });
    expect(ok.status).toBe(204);
    expect((await login(user.username, user.password)).status).toBe(401);
    expect((await login(user.username, 'a completely new password')).status).toBe(200);
    const audit = await runtime.query("SELECT actor_user_id, details FROM audit_log WHERE action = 'user.password_changed' AND entity_id = $1", [user.user_id]);
    expect(audit.rows).toEqual([{ actor_user_id: user.user_id, details: {} }]);
  });

  it('B14: CORS preflight from the frontend origin allows the Authorization header', async () => {
    const origin = configuration().frontendOrigin;
    const res = await t.http.options('/api/auth/me')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(origin);
    expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('authorization');
  });
});
