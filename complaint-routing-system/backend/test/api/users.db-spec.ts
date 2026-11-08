/**
 * Accounts in the office workflow, over HTTP against the test database:
 * complainants have no account; the super administrator creates reviewers and department admins
 * (role reviewer, with an office) and manages existing accounts; super
 * administrators come from the command line only; the retired administrator
 * role reaches nothing and is never given again; the audit trail is the super
 * administrator's.
 */
import type { Client } from 'pg';

import {
  ADMIN_ROLE_RETIRED_MESSAGE, ADMIN_SCOPE_MESSAGE, PUBLIC_USER_NO_ACCOUNT_MESSAGE, SUPERADMIN_CLI_ONLY_MESSAGE,
} from '../../src/users/account-rules';
import { CLI_ADMIN_RETIRED, createAdmin } from '../../src/users/create-admin.cli';
import { deactivateUsers, planDeactivation, SUPERADMIN_NOT_DEACTIVATED } from '../../src/users/deactivate-users.cli';
import { resetPassword } from '../../src/users/reset-password.cli';
import { OFFICE_REQUIRED_MESSAGE, SELF_CHANGE_MESSAGE } from '../../src/users/users.service';
import { ownerClient, resetTestDatabase, runtimeClient } from '../database/support';
import { createLoginUser, createTestApp, LoginUser, TestApp } from './app';
import { MlStub } from './ml-stub';

const ROADS = 'Public Works Department';

describe('accounts (super administrator, reviewers and department admins) and the command-line tools', () => {
  let owner: Client;
  let runtime: Client;
  let stub: MlStub;
  let t: TestApp;
  let superadmin: LoginUser;
  let legacyAdmin: LoginUser;
  let reviewer: LoginUser;
  let asSuper: string;
  let asLegacyAdmin: string;
  let asReviewer: string;

  const login = (username: string, password: string) => t.http.post('/api/auth/login').send({ username, password });
  /** The user.* audit rows of an account (its own logins add auth.* rows, which are not management events). */
  const auditFor = (entityId: string) =>
    runtime.query("SELECT action, actor_user_id, details, details::text AS d FROM audit_log WHERE entity_id = $1 AND action LIKE 'user.%' ORDER BY occurred_at_utc", [entityId]);

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
    runtime = await runtimeClient();
    superadmin = await createLoginUser(runtime, 'superadmin');
    legacyAdmin = await createLoginUser(runtime, 'admin');          // an account from before the administrator role was retired
    reviewer = await createLoginUser(runtime, 'reviewer');
    stub = await new MlStub().start();
    t = await createTestApp(stub.baseUrl);
    asSuper = `Bearer ${(await login(superadmin.username, superadmin.password)).body.access_token}`;
    asLegacyAdmin = `Bearer ${(await login(legacyAdmin.username, legacyAdmin.password)).body.access_token}`;
    asReviewer = `Bearer ${(await login(reviewer.username, reviewer.password)).body.access_token}`;
  });

  afterAll(async () => {
    await t.close();
    await stub.stop();
    await runtime.end();
    await owner.end();
  });

  it('B10: the super administrator creates, validates, lists, updates and resets reviewers and department admins; reviewers and the retired admin role do not reach the user API (department admins: departments S9); audited without secrets', async () => {
    const password = 'initial password for bob';
    const created = await t.http.post('/api/users').set('Authorization', asSuper)
      .send({ username: 'bob.publicworks', display_name: 'Bob Reviewer', role: 'reviewer', password, department_name: ROADS });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ username: 'bob.publicworks', role: 'reviewer', department_name: ROADS, is_active: true, has_password: true });
    expect(JSON.stringify(created.body)).not.toMatch(/scrypt|password_hash/);
    const bob = created.body.user_id as string;
    const stored = await runtime.query('SELECT password_hash FROM users WHERE user_id = $1', [bob]);
    expect(String(stored.rows[0].password_hash)).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect((await login('bob.publicworks', password)).status).toBe(200);

    const duplicate = await t.http.post('/api/users').set('Authorization', asSuper)
      .send({ username: 'bob.publicworks', display_name: 'Bob Again', role: 'reviewer', password, department_name: ROADS });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe('username already exists');

    const ok = { display_name: 'X', role: 'reviewer', password, department_name: ROADS };
    const bad: Array<[object, string | RegExp]> = [
      [{ ...ok, username: 'Bad Name' }, /username/i],
      [{ ...ok, username: 'ok.name', display_name: '   ' }, /display/i],
      [{ ...ok, username: 'ok.name', role: 'superuser' }, /role must be one of/],
      [{ ...ok, username: 'ok.name', password: 'short' }, /password/i],
      [{ ...ok, username: 'ok.name', password: 'ok.name' }, /password/i],
      [{ ...ok, username: 'ok.name', extra: 1 }, /extra/],
      [{ ...ok, username: 'ok.name', department_name: undefined }, OFFICE_REQUIRED_MESSAGE],
      [{ ...ok, username: 'ok.name', role: 'admin', department_name: undefined }, ADMIN_ROLE_RETIRED_MESSAGE],
    ];
    for (const [body, message] of bad) {
      const res = await t.http.post('/api/users').set('Authorization', asSuper).send(body);
      expect(res.status).toBe(400);
      expect(String(res.body.message)).toMatch(message);
    }

    const list = await t.http.get('/api/users').set('Authorization', asSuper);
    expect(list.status).toBe(200);
    const usernames = list.body.map((u: { username: string }) => u.username);
    expect(usernames).toEqual([...usernames].sort());
    expect(list.body.find((u: { user_id: string }) => u.user_id === bob)).toMatchObject({ has_password: true, is_active: true, department_name: ROADS });
    expect(JSON.stringify(list.body)).not.toMatch(/scrypt|password_hash/);

    const renamed = await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuper).send({ display_name: 'Robert Reviewer' });
    expect(renamed.body.display_name).toBe('Robert Reviewer');
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuper).send({ role: 'admin' })).body.message).toBe(ADMIN_ROLE_RETIRED_MESSAGE);
    const deactivated = await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuper).send({ is_active: false });
    expect(deactivated.body.is_active).toBe(false);
    expect((await login('bob.publicworks', password)).status).toBe(401);
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuper).send({ is_active: true })).body.is_active).toBe(true);
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuper).send({})).status).toBe(400);
    expect((await t.http.patch(`/api/users/${bob}`).set('Authorization', asSuper).send({ role: 'superuser' })).status).toBe(400);
    expect((await t.http.patch('/api/users/00000000-0000-0000-0000-000000000000').set('Authorization', asSuper).send({ display_name: 'X' })).status).toBe(404);

    for (const body of [{ role: 'reviewer' }, { is_active: false }]) {
      const self = await t.http.patch(`/api/users/${superadmin.user_id}`).set('Authorization', asSuper).send(body);
      expect(self.status).toBe(400);
      expect(self.body.message).toBe(SELF_CHANGE_MESSAGE);
    }
    expect((await t.http.patch(`/api/users/${superadmin.user_id}`).set('Authorization', asSuper).send({ display_name: 'Still Super' })).status).toBe(200);

    const reset = await t.http.post(`/api/users/${bob}/password`).set('Authorization', asSuper).send({ new_password: 'a reset password for bob' });
    expect(reset.status).toBe(204);
    expect((await login('bob.publicworks', password)).status).toBe(401);
    expect((await login('bob.publicworks', 'a reset password for bob')).status).toBe(200);
    expect((await t.http.post(`/api/users/${bob}/password`).set('Authorization', asSuper).send({ new_password: 'short' })).status).toBe(400);

    // reviewers and the retired administrator role cannot reach the user API at all
    for (const actor of [asReviewer, asLegacyAdmin]) {
      for (const [method, path, body] of [
        ['get', '/api/users', undefined], ['post', '/api/users', { ...ok, username: 'x.y.z' }],
        ['patch', `/api/users/${bob}`, { display_name: 'X' }], ['post', `/api/users/${bob}/password`, { new_password: 'another reset password' }],
      ] as Array<['get' | 'post' | 'patch', string, unknown]>) {
        const res = body === undefined ? await t.http[method](path).set('Authorization', actor).send() : await t.http[method](path).set('Authorization', actor).send(body as object);
        expect(res.status).toBe(403);
      }
    }

    // refused attempts leave no trace
    const audit = await auditFor(bob);
    expect(audit.rows.map((r) => r.action)).toEqual(['user.created', 'user.updated', 'user.updated', 'user.updated', 'user.password_reset']);
    expect(audit.rows[0]).toMatchObject({ actor_user_id: superadmin.user_id, details: { role: 'reviewer', department_name: ROADS } });
    expect(audit.rows[1].details).toEqual({ changed: ['display_name'] });
    expect(audit.rows[2].details).toEqual({ changed: ['is_active'], is_active: false });
    expect(audit.rows[4]).toMatchObject({ actor_user_id: superadmin.user_id, details: {} });
    for (const row of audit.rows) {
      expect(String(row.d)).not.toContain(password);
      expect(String(row.d)).not.toContain('a reset password for bob');
      expect(String(row.d)).not.toContain('scrypt');
    }
  });

  it('B12: createAdmin (CLI) creates an active super administrator whose generated password logs in; no administrator; duplicates change nothing', async () => {
    const before = Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n);
    const result = await createAdmin(runtime, 'first.super', 'First Super');
    expect(result.password).toMatch(/^[A-Za-z0-9]{20}$/);
    const row = await runtime.query('SELECT role, is_active, password_hash FROM users WHERE user_id = $1', [result.user_id]);
    expect(row.rows[0]).toMatchObject({ role: 'superadmin', is_active: true });
    expect(String(row.rows[0].password_hash)).toMatch(/^scrypt\$/);
    const res = await login('first.super', result.password);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('superadmin');
    expect((await t.http.get('/api/users').set('Authorization', `Bearer ${res.body.access_token}`)).status).toBe(200);

    await expect(createAdmin(runtime, 'an.admin', 'An Admin', 'admin' as never)).rejects.toThrow(CLI_ADMIN_RETIRED);
    await expect(createAdmin(runtime, 'not.allowed', 'X', 'reviewer' as never)).rejects.toThrow(/--role must be one of superadmin/);
    await expect(createAdmin(runtime, 'first.super', 'Again')).rejects.toThrow(/already exists/);
    await expect(createAdmin(runtime, 'Bad Admin', 'X')).rejects.toThrow(/username/);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before + 1);

    const audit = await auditFor(result.user_id);
    expect(audit.rows.filter((r) => r.action === 'user.created')).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ action: 'user.created', actor_user_id: null, details: { role: 'superadmin', via: 'cli' } });
    expect(String(audit.rows[0].d)).not.toContain(result.password);
  });

  it('B13: superadmin accounts are changed with the command line only; old administrator accounts reach nothing but can be turned into reviewers and department admins', async () => {
    const password = 'a password for the role tests';
    const res = await t.http.post('/api/users').set('Authorization', asSuper).send({ username: 'api.super', display_name: 'X', role: 'superadmin', password });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe(SUPERADMIN_CLI_ONLY_MESSAGE);
    expect((await runtime.query("SELECT 1 FROM users WHERE username = 'api.super'")).rows).toHaveLength(0);

    // another superadmin account: not changeable through the API, not even by a super administrator
    const otherSuper = await createAdmin(runtime, 'other.super', 'Other Super', 'superadmin');
    for (const body of [{ display_name: 'X' }, { is_active: false }, { role: 'reviewer' }]) {
      const r = await t.http.patch(`/api/users/${otherSuper.user_id}`).set('Authorization', asSuper).send(body);
      expect(r.status).toBe(403);
      expect(r.body.message).toBe(SUPERADMIN_CLI_ONLY_MESSAGE);
    }
    expect((await t.http.post(`/api/users/${otherSuper.user_id}/password`).set('Authorization', asSuper).send({ new_password: 'a takeover attempt here' })).status).toBe(403);
    expect((await t.http.post(`/api/users/${superadmin.user_id}/password`).set('Authorization', asSuper).send({ new_password: 'my own new password' })).status).toBe(204);
    expect((await runtime.query('SELECT role, is_active FROM users WHERE user_id = $1', [otherSuper.user_id])).rows[0]).toEqual({ role: 'superadmin', is_active: true });

    // the retired administrator role: signs in, reaches nothing; the super administrator manages the account
    for (const path of ['/api/complaints', '/api/dashboard/summary', '/api/datasets', '/api/users', '/api/audit']) {
      expect((await t.http.get(path).set('Authorization', asLegacyAdmin)).status).toBe(403);
    }
    const old = (await createLoginUser(runtime, 'admin')).user_id;
    expect((await t.http.patch(`/api/users/${old}`).set('Authorization', asSuper).send({ display_name: 'Old Administrator' })).status).toBe(200);
    expect((await t.http.patch(`/api/users/${old}`).set('Authorization', asSuper).send({ role: 'reviewer' })).body.message).toBe(OFFICE_REQUIRED_MESSAGE);
    const converted = await t.http.patch(`/api/users/${old}`).set('Authorization', asSuper).send({ role: 'reviewer', department_name: ROADS });
    expect(converted.body).toMatchObject({ role: 'reviewer', department_name: ROADS });
    expect((await t.http.post('/api/users').set('Authorization', asLegacyAdmin).send({ username: 'x.q', display_name: 'X', role: 'reviewer', password, department_name: ROADS })).status).toBe(403);
    expect(ADMIN_SCOPE_MESSAGE).toBe('accounts are managed by the super administrator');
  });

  it('B15: complainants need no account: nobody creates or assigns the submitter role; existing submitter accounts stay manageable', async () => {
    const password = 'a password for the public-user tests';
    const before = Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n);
    const res = await t.http.post('/api/users').set('Authorization', asSuper).send({ username: `public.${before}`, display_name: 'Public', role: 'submitter', password });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(PUBLIC_USER_NO_ACCOUNT_MESSAGE);
    expect(Number((await runtime.query('SELECT count(*)::int AS n FROM users')).rows[0].n)).toBe(before);

    const rev = await t.http.post('/api/users').set('Authorization', asSuper).send({ username: 'rev.to.public', display_name: 'Rev', role: 'reviewer', password, department_name: ROADS });
    const toPublic = await t.http.patch(`/api/users/${rev.body.user_id}`).set('Authorization', asSuper).send({ role: 'submitter' });
    expect(toPublic.status).toBe(400);
    expect(toPublic.body.message).toBe(PUBLIC_USER_NO_ACCOUNT_MESSAGE);

    // an account created as a submitter earlier: rename, reset, deactivate or turn into a reviewer or department admin
    const legacy = await createLoginUser(runtime, 'submitter');
    expect((await t.http.patch(`/api/users/${legacy.user_id}`).set('Authorization', asSuper).send({ display_name: 'Old public account' })).status).toBe(200);
    expect((await t.http.post(`/api/users/${legacy.user_id}/password`).set('Authorization', asSuper).send({ new_password: 'a reset for the old account' })).status).toBe(204);
    const off = await t.http.patch(`/api/users/${legacy.user_id}`).set('Authorization', asSuper).send({ is_active: false });
    expect(off.body).toMatchObject({ role: 'submitter', is_active: false });
    expect((await login(legacy.username, 'a reset for the old account')).status).toBe(401);
    expect((await t.http.patch(`/api/users/${legacy.user_id}`).set('Authorization', asSuper).send({ role: 'reviewer', department_name: ROADS, is_active: true })).body.role).toBe('reviewer');

    // and complaints need no account at all
    expect((await t.http.post('/api/complaints').send({ text: 'there is a large pothole on the main road near the bus stop' })).status).toBe(201);
  });

  it('B16: resetPassword (CLI) gives any account, a superadmin included, a new password; the old one stops working; audited without secrets', async () => {
    const lost = await createAdmin(runtime, 'lost.super', 'Lost Super', 'superadmin');
    const reset = await resetPassword(runtime, 'lost.super');
    expect(reset).toMatchObject({ user_id: lost.user_id, role: 'superadmin', is_active: true });
    expect(reset.password).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(reset.password).not.toBe(lost.password);
    expect((await login('lost.super', lost.password)).status).toBe(401);
    const res = await login('lost.super', reset.password);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('superadmin');

    const audit = await auditFor(lost.user_id);
    const row = audit.rows.find((r) => r.action === 'user.password_reset');
    expect(row).toMatchObject({ actor_user_id: null, details: { via: 'cli' } });
    for (const r of audit.rows) {
      expect(String(r.d)).not.toContain(reset.password);
      expect(String(r.d)).not.toContain('scrypt');
    }
    const before = (await runtime.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n;
    await expect(resetPassword(runtime, 'no.such.account')).rejects.toThrow(/no account with username "no.such.account"/);
    expect((await runtime.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n).toBe(before);

    // a deactivated account gets the password but still cannot sign in
    const off = await createLoginUser(runtime, 'reviewer');
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = $1', [off.user_id]);
    const offReset = await resetPassword(runtime, off.username);
    expect(offReset.is_active).toBe(false);
    expect((await login(off.username, offReset.password)).status).toBe(401);
  });

  it('B17: deactivateUsers (CLI) deactivates exactly the named accounts in one audited transaction; a dry run or a bad list changes nothing; nothing is deleted', async () => {
    const keep = await createLoginUser(runtime, 'department_admin', undefined, ROADS);   // like publicworks.admin: not named, stays active
    const r1 = await createLoginUser(runtime, 'reviewer', undefined, ROADS);
    const r2 = await createLoginUser(runtime, 'reviewer', undefined, 'Sanitation Department');
    const old = await createLoginUser(runtime, 'admin');
    const gone = await createLoginUser(runtime, 'reviewer', undefined, ROADS);
    await runtime.query('UPDATE users SET is_active = false WHERE user_id = $1', [gone.user_id]);
    const names = [r1.username, r2.username, old.username, gone.username];
    const session = `Bearer ${(await login(r1.username, r1.password)).body.access_token}`;   // signed in before the deactivation
    expect((await t.http.get('/api/auth/me').set('Authorization', session)).status).toBe(200);

    const users = async () => (await runtime.query('SELECT user_id, username, role, department_name, is_active, password_hash FROM users ORDER BY user_id')).rows;
    const auditRows = async () => Number((await runtime.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n);
    const usersBefore = await users();
    const auditBefore = await auditRows();

    // the dry run reports the plan and changes nothing
    const plan = await planDeactivation(runtime, names);
    expect(plan.map((p) => [p.username, p.outcome])).toEqual([
      [r1.username, 'deactivate'], [r2.username, 'deactivate'], [old.username, 'deactivate'], [gone.username, 'already_inactive'],
    ]);
    expect(await users()).toEqual(usersBefore);
    expect(await auditRows()).toBe(auditBefore);

    // a bad list stops before anything changes
    const badLists: Array<[string[], string | RegExp]> = [
      [[...names, 'no.such.account'], /no account with username "no.such.account"; nothing changed/],
      [[...names, superadmin.username], SUPERADMIN_NOT_DEACTIVATED],
      [[r1.username, r1.username], /listed twice/],
      [[], /at least one account/],
      [['Not A Name'], /username/i],
    ];
    for (const [list, message] of badLists) {
      await expect(deactivateUsers(runtime, list)).rejects.toThrow(message);
      expect(await users()).toEqual(usersBefore);
      expect(await auditRows()).toBe(auditBefore);
    }

    // applied: only the named accounts' active flag changes; ids, roles, offices and password hashes stay; nothing is deleted
    const done = await deactivateUsers(runtime, names);
    expect(done.filter((d) => d.outcome === 'deactivate').map((d) => d.username)).toEqual([r1.username, r2.username, old.username]);
    const after = await users();
    expect(after).toHaveLength(usersBefore.length);
    const named = new Set([r1.user_id, r2.user_id, old.user_id]);
    for (const u of after) {
      const was = usersBefore.find((b) => b.user_id === u.user_id)!;
      expect(u).toEqual({ ...was, is_active: named.has(String(u.user_id)) ? false : was.is_active });
    }
    expect(after.find((u) => u.user_id === keep.user_id)!.is_active).toBe(true);
    expect(after.find((u) => u.user_id === superadmin.user_id)!.is_active).toBe(true);
    expect(await auditRows()).toBe(auditBefore + 3);                                  // one per deactivated account, none for the inactive one
    for (const u of [r1, r2, old]) {
      expect((await auditFor(u.user_id)).rows.filter((r) => r.action === 'user.updated')).toEqual([
        expect.objectContaining({ actor_user_id: null, details: { changed: ['is_active'], is_active: false, via: 'cli' } }),
      ]);
    }
    expect((await auditFor(gone.user_id)).rows.filter((r) => r.action === 'user.updated')).toEqual([]);

    // the sessions stop at once and the accounts cannot sign in; the kept account still can
    expect((await t.http.get('/api/auth/me').set('Authorization', session)).status).toBe(401);
    expect((await login(r1.username, r1.password)).status).toBe(401);
    expect((await login(keep.username, keep.password)).status).toBe(200);

    // a second run changes nothing
    const auditApplied = await auditRows();
    expect((await deactivateUsers(runtime, names)).every((d) => d.outcome === 'already_inactive')).toBe(true);
    expect(await auditRows()).toBe(auditApplied);
  });

  it('B14: GET /api/audit is the super administrator\'s: newest first, filterable, paged, read-only, no secrets', async () => {
    const chief = await createAdmin(runtime, 'audit.super', 'Audit Super', 'superadmin');
    const asChief = `Bearer ${(await login('audit.super', chief.password)).body.access_token}`;

    expect((await t.http.get('/api/audit')).status).toBe(401);
    for (const actor of [asLegacyAdmin, asReviewer]) expect((await t.http.get('/api/audit').set('Authorization', actor)).status).toBe(403);

    const all = await t.http.get('/api/audit?limit=500').set('Authorization', asChief);
    expect(all.status).toBe(200);
    expect(all.body.length).toBeGreaterThan(10);
    const times = all.body.map((e: { occurred_at_utc: string }) => e.occurred_at_utc);
    expect(times).toEqual([...times].sort().reverse());
    const created = all.body.find((e: { action: string; actor_username: string | null }) => e.action === 'user.created' && e.actor_username === superadmin.username);
    expect(created).toMatchObject({ actor_user_id: superadmin.user_id, entity_type: 'user' });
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
