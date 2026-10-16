import type { Client } from 'pg';

import { ADMIN_SCOPE_MESSAGE, SUPERADMIN_CLI_ONLY_MESSAGE } from '../../src/users/account-rules';
import { createAdmin } from '../../src/users/create-admin.cli';
import { ownerClient, resetTestDatabase, runtimeClient } from '../database/support';
import { createLoginUser, createTestApp, LoginUser, TestApp } from './app';
import { MlStub } from './ml-stub';

describe('user management (admin) and the create-admin CLI', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let admin: LoginUser;
  let superadmin: LoginUser;
  let reviewer: LoginUser;
  let asAdmin: string;
  let asSuperadmin: string;
  let asReviewer: string;

  const login = (username: string, password: string) => t.http.post('/api/auth/login').send({ username, password });
  /** The user.* audit rows of an account (its own logins add auth.* rows, which are not management events). */
  const auditFor = (entityId: string) =>
    runtime.query("SELECT action, actor_user_id, details, details::text AS d FROM audit_log WHERE entity_id = $1 AND action LIKE 'user.%' ORDER BY occurred_at_utc", [entityId]);

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    admin = await createLoginUser(runtime, 'admin');
    superadmin = await createLoginUser(runtime, 'superadmin');
    reviewer = await createLoginUser(runtime, 'reviewer');
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
    asAdmin = `Bearer ${(await login(admin.username, admin.password)).body.access_token}`;
    asSuperadmin = `Bearer ${(await login(superadmin.username, superadmin.password)).body.access_token}`;
    asReviewer = `Bearer ${(await login(reviewer.username, reviewer.password)).body.access_token}`;
  });

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('B10: create, validate, list, update, self-protection, reset, non-admin 403, audit', async () => {
    const password = 'initial password for bob';
    const created = await t.http.post('/api/users').set('Authorization', asAdmin)
      .send({ username: 'bob.reviewer', display_name: 'Bob Reviewer', role: 'reviewer', password });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ username: 'bob.reviewer', display_name: 'Bob Reviewer', role: 'reviewer', is_active: true, has_password: true });
    expect(JSON.stringify(created.body)).not.toMatch(/scrypt|password_hash/);
    const bob = created.body.user_id as string;
    const stored = await runtime.query('SELECT password_hash FROM users WHERE user_id = $1', [bob]);
    expect(String(stored.rows[0].password_hash)).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect((await login('bob.reviewer', password)).status).toBe(200);

    const duplicate = await t.http.post('/api/users').set('Authorization', asAdmin)
      .send({ username: 'bob.reviewer', display_name: 'Bob Again', role: 'reviewer', password });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe('username already exists');

    const bad = [
      { username: 'Bad Name', display_name: 'X', role: 'reviewer', password },
      { username: 'ok.name', display_name: '   ', role: 'reviewer', password },
      { username: 'ok.name', display_name: 'X', role: 'superuser', password },
      { username: 'ok.name', display_name: 'X', role: 'reviewer', password: 'short' },
      { username: 'ok.name', display_name: 'X', role: 'reviewer', password: 'ok.name' },
      { username: 'ok.name', display_name: 'X', role: 'reviewer', password, extra: 1 },
    ];
    for (const body of bad) expect((await t.http.post('/api/users').set('Authorization', asAdmin).send(body)).status).toBe(400);

    const list = await t.http.get('/api/users').set('Authorization', asAdmin);
    expect(list.status).toBe(200);
    const usernames = list.body.map((u: { username: string }) => u.username);
    expect(usernames).toEqual([...usernames].sort());
    expect(list.body.find((u: { user_id: string }) => u.user_id === bob)).toMatchObject({ has_password: true, is_active: true });
    expect(JSON.stringify(list.body)).not.toMatch(/scrypt|password_hash/);

    const renamed = await t.http.patch(`/api/users/${bob}`).set('Authorization', asAdmin).send({ display_name: 'Robert Reviewer' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.display_name).toBe('Robert Reviewer');
    const notAdminsCall = await t.http.patch(`/api/users/${bob}`).set('Authorization', asAdmin).send({ role: 'admin' });
    expect(notAdminsCall.status).toBe(403);
    expect(notAdminsCall.body.message).toBe(ADMIN_SCOPE_MESSAGE);
    const promoted = await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuperadmin).send({ role: 'admin' });
    expect(promoted.body.role).toBe('admin');
    // bob is an administrator now: an admin can no longer change or reset him
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asAdmin).send({ is_active: false })).status).toBe(403);
    expect((await t.http.post(`/api/users/${bob}/password`).set('Authorization', asAdmin).send({ new_password: 'an admin reset attempt' })).status).toBe(403);
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuperadmin).send({ role: 'reviewer' })).body.role).toBe('reviewer');
    const deactivated = await t.http.patch(`/api/users/${bob}`).set('Authorization', asAdmin).send({ is_active: false });
    expect(deactivated.body.is_active).toBe(false);
    expect((await login('bob.reviewer', password)).status).toBe(401);
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asAdmin).send({ is_active: true })).body.is_active).toBe(true);
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asAdmin).send({})).status).toBe(400);
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asAdmin).send({ role: 'superuser' })).status).toBe(400);
    expect((await t.http.patch('/api/users/00000000-0000-0000-0000-000000000000').set('Authorization', asAdmin).send({ display_name: 'X' })).status).toBe(404);

    for (const body of [{ role: 'submitter' }, { is_active: false }]) {
      const self = await t.http.patch(`/api/users/${admin.user_id}`).set('Authorization', asAdmin).send(body);
      expect(self.status).toBe(400);
      expect(self.body.message).toBe('admins cannot change their own role or deactivate themselves');
    }
    expect((await t.http.patch(`/api/users/${admin.user_id}`).set('Authorization', asAdmin).send({ display_name: 'Still Admin' })).status).toBe(200);

    const reset = await t.http.post(`/api/users/${bob}/password`).set('Authorization', asAdmin).send({ new_password: 'a reset password for bob' });
    expect(reset.status).toBe(204);
    expect((await login('bob.reviewer', password)).status).toBe(401);
    expect((await login('bob.reviewer', 'a reset password for bob')).status).toBe(200);
    expect((await t.http.post(`/api/users/${bob}/password`).set('Authorization', asAdmin).send({ new_password: 'short' })).status).toBe(400);

    for (const [method, path, body] of [
      ['get', '/api/users', undefined], ['post', '/api/users', { username: 'x.y.z', display_name: 'X', role: 'reviewer', password }],
      ['patch', `/api/users/${bob}`, { display_name: 'X' }], ['post', `/api/users/${bob}/password`, { new_password: 'another reset password' }],
    ] as Array<['get' | 'post' | 'patch', string, unknown]>) {
      const res = body === undefined ? await t.http[method](path).set('Authorization', asReviewer).send() : await t.http[method](path).set('Authorization', asReviewer).send(body as object);
      expect(res.status).toBe(403);
    }

    // refused attempts (403) leave no trace; the two role changes are the superadmin's
    const audit = await auditFor(bob);
    expect(audit.rows.map((r) => r.action)).toEqual([
      'user.created', 'user.updated', 'user.updated', 'user.updated', 'user.updated', 'user.updated', 'user.password_reset',
    ]);
    expect(audit.rows[0]).toMatchObject({ actor_user_id: admin.user_id, details: { role: 'reviewer' } });
    expect(audit.rows[1].details).toEqual({ changed: ['display_name'] });
    expect(audit.rows[2]).toMatchObject({ actor_user_id: superadmin.user_id, details: { changed: ['role'], role: 'admin' } });
    expect(audit.rows[3]).toMatchObject({ actor_user_id: superadmin.user_id, details: { changed: ['role'], role: 'reviewer' } });
    expect(audit.rows[4].details).toEqual({ changed: ['is_active'], is_active: false });
    expect(audit.rows[6]).toMatchObject({ actor_user_id: admin.user_id, details: {} });
    for (const row of audit.rows) {
      expect(String(row.d)).not.toContain(password);
      expect(String(row.d)).not.toContain('a reset password for bob');
      expect(String(row.d)).not.toContain('scrypt');
    }
  });

  it('B12: createAdmin creates an active admin whose generated password logs in; duplicates change nothing', async () => {
    const before = Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n);
    const result = await createAdmin(runtime, 'first.admin', 'First Admin');
    expect(result.password).toMatch(/^[A-Za-z0-9]{20}$/);
    const row = await runtime.query('SELECT role, is_active, password_hash FROM users WHERE user_id = $1', [result.user_id]);
    expect(row.rows[0]).toMatchObject({ role: 'admin', is_active: true });
    expect(String(row.rows[0].password_hash)).toMatch(/^scrypt\$/);
    const res = await login('first.admin', result.password);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('admin');
    expect((await t.http.get('/api/users').set('Authorization', `Bearer ${res.body.access_token}`)).status).toBe(200);

    await expect(createAdmin(runtime, 'first.admin', 'Again')).rejects.toThrow(/already exists/);
    await expect(createAdmin(runtime, 'Bad Admin', 'X')).rejects.toThrow(/username/);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before + 1);

    const audit = await auditFor(result.user_id);
    expect(audit.rows.filter((r) => r.action === 'user.created')).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ action: 'user.created', actor_user_id: null, details: { role: 'admin', via: 'cli' } });
    expect(String(audit.rows[0].d)).not.toContain(result.password);
  });

  it('B13: superadmins come from the CLI only; admins manage submitters and reviewers; superadmins also manage admins', async () => {
    const password = 'a password for the role tests';
    // the CLI is the only way to a superadmin
    const cli = await createAdmin(runtime, 'chief.super', 'Chief Super', 'superadmin');
    const chiefLogin = await login('chief.super', cli.password);
    expect(chiefLogin.body.user.role).toBe('superadmin');
    const asChief = `Bearer ${chiefLogin.body.access_token}`;
    const cliAudit = await auditFor(cli.user_id);
    expect(cliAudit.rows[0]).toMatchObject({ action: 'user.created', actor_user_id: null, details: { role: 'superadmin', via: 'cli' } });
    await expect(createAdmin(runtime, 'not.allowed', 'X', 'reviewer' as never)).rejects.toThrow(/--role must be one of admin, superadmin/);

    for (const actor of [asAdmin, asChief]) {
      const res = await t.http.post('/api/users').set('Authorization', actor).send({ username: 'api.super', display_name: 'X', role: 'superadmin', password });
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(SUPERADMIN_CLI_ONLY_MESSAGE);
    }
    const byAdmin = await t.http.post('/api/users').set('Authorization', asAdmin).send({ username: 'api.admin', display_name: 'X', role: 'admin', password });
    expect(byAdmin.status).toBe(403);
    expect(byAdmin.body.message).toBe(ADMIN_SCOPE_MESSAGE);
    expect((await runtime.query("SELECT 1 FROM users WHERE username IN ('api.super', 'api.admin')")).rows).toHaveLength(0);

    // a superadmin creates, renames, resets and deactivates an admin
    const second = await t.http.post('/api/users').set('Authorization', asChief).send({ username: 'second.admin', display_name: 'Second Admin', role: 'admin', password });
    expect(second.status).toBe(201);
    const secondId = second.body.user_id as string;
    expect((await t.http.patch(`/api/users/${secondId}`).set('Authorization', asAdmin).send({ display_name: 'Renamed by a peer' })).status).toBe(403);
    expect((await t.http.patch(`/api/users/${secondId}`).set('Authorization', asChief).send({ display_name: 'Second Administrator' })).status).toBe(200);
    expect((await t.http.post(`/api/users/${secondId}/password`).set('Authorization', asChief).send({ new_password: 'a reset by the superadmin' })).status).toBe(204);
    expect((await t.http.patch(`/api/users/${secondId}`).set('Authorization', asChief).send({ is_active: false })).body.is_active).toBe(false);
    expect((await login('second.admin', 'a reset by the superadmin')).status).toBe(401);

    // superadmin accounts: not changeable through the API, not even by a superadmin; own role is fixed
    const otherSuper = await createAdmin(runtime, 'other.super', 'Other Super', 'superadmin');
    for (const [actor, body] of [[asChief, { display_name: 'X' }], [asChief, { is_active: false }], [asAdmin, { role: 'reviewer' }]] as const) {
      const res = await t.http.patch(`/api/users/${otherSuper.user_id}`).set('Authorization', actor).send(body);
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(SUPERADMIN_CLI_ONLY_MESSAGE);
    }
    expect((await t.http.post(`/api/users/${otherSuper.user_id}/password`).set('Authorization', asChief).send({ new_password: 'a takeover attempt here' })).status).toBe(403);
    expect((await t.http.patch(`/api/users/${cli.user_id}`).set('Authorization', asChief).send({ role: 'admin' })).status).toBe(400);
    expect((await t.http.patch(`/api/users/${cli.user_id}`).set('Authorization', asChief).send({ display_name: 'Chief Superadmin' })).status).toBe(200);
    expect((await t.http.post(`/api/users/${cli.user_id}/password`).set('Authorization', asChief).send({ new_password: 'my own new password' })).status).toBe(204);
    expect((await runtime.query('SELECT role, is_active FROM users WHERE user_id = $1', [otherSuper.user_id])).rows[0]).toEqual({ role: 'superadmin', is_active: true });

    // an admin keeps full control of submitter and reviewer accounts
    const sub = await t.http.post('/api/users').set('Authorization', asAdmin).send({ username: 'sub.one', display_name: 'Sub One', role: 'submitter', password });
    expect(sub.status).toBe(201);
    expect((await t.http.patch(`/api/users/${sub.body.user_id}`).set('Authorization', asAdmin).send({ role: 'reviewer' })).body.role).toBe('reviewer');
    expect((await t.http.get('/api/users').set('Authorization', asChief)).status).toBe(200);
  });

  it('B14: GET /api/audit is the superadmin\'s: newest first, filterable, paged, read-only, no secrets', async () => {
    const chief = await createAdmin(runtime, 'audit.super', 'Audit Super', 'superadmin');
    const asChief = `Bearer ${(await login('audit.super', chief.password)).body.access_token}`;

    expect((await t.http.get('/api/audit')).status).toBe(401);
    for (const actor of [asAdmin, asReviewer]) expect((await t.http.get('/api/audit').set('Authorization', actor)).status).toBe(403);

    const all = await t.http.get('/api/audit?limit=500').set('Authorization', asChief);
    expect(all.status).toBe(200);
    expect(all.body.length).toBeGreaterThan(10);
    const times = all.body.map((e: { occurred_at_utc: string }) => e.occurred_at_utc);
    expect(times).toEqual([...times].sort().reverse());
    const created = all.body.find((e: { action: string; actor_username: string | null }) => e.action === 'user.created' && e.actor_username === admin.username);
    expect(created).toMatchObject({ actor_user_id: admin.user_id, entity_type: 'user' });
    const text = JSON.stringify(all.body);
    expect(text).not.toMatch(/scrypt|password_hash|initial password for bob|a reset password for bob/);
    expect(text).not.toContain(chief.password);

    const filtered = await t.http.get('/api/audit?action=user.password_reset').set('Authorization', asChief);
    expect(filtered.body.length).toBeGreaterThan(0);
    expect(filtered.body.every((e: { action: string }) => e.action === 'user.password_reset')).toBe(true);
    const forOne = await t.http.get(`/api/audit?entity_id=${chief.user_id}`).set('Authorization', asChief);
    expect(forOne.body.map((e: { action: string }) => e.action)).toContain('user.created');
    expect(forOne.body.every((e: { entity_id: string }) => e.entity_id === chief.user_id)).toBe(true);

    // pages of 3 by audit_id cover the trail exactly once, in order
    const ids: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await t.http.get(`/api/audit?limit=3${cursor ? `&before_id=${cursor}` : ''}`).set('Authorization', asChief);
      expect(page.status).toBe(200);
      if (!page.body.length) break;
      ids.push(...page.body.map((e: { audit_id: string }) => e.audit_id));
      cursor = ids[ids.length - 1];
    }
    expect(ids).toEqual(all.body.map((e: { audit_id: string }) => e.audit_id));

    for (const query of ['limit=0', 'limit=501', 'limit=abc', 'before=yesterday', 'action=DROP%20TABLE', 'before_id=not-a-uuid', 'extra=1']) {
      expect((await t.http.get(`/api/audit?${query}`).set('Authorization', asChief)).status).toBe(400);
    }
    for (const method of ['post', 'patch', 'delete'] as const) {
      expect((await t.http[method]('/api/audit').set('Authorization', asChief).send({})).status).toBe(404);
    }
  });
});
