/**
 * T18 roles in the interface: the role rules mirrored from the backend
 * (utils/policy.ts), page access for the superadmin, the navigation, the
 * admin page offering only what the signed-in role may do, the referred
 * queue, and the superadmin's audit trail. The backend enforces all of it;
 * these tests check the interface does not offer what would be refused.
 */
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DefaultLayout from '~/layouts/default.vue';
import authMiddleware from '~/middleware/auth.global';
import AdminPage from '~/pages/admin/index.vue';
import AuditPage from '~/pages/audit/index.vue';
import QueuePage from '~/pages/review/index.vue';
import ReviewPage from '~/pages/review/[id].vue';
import { canCreateAccounts, grantableRoles, manageProblem, ROLE_LABELS, roleSatisfies, ROLES } from '~/utils/policy';
import { CATEGORIES, DEPARTMENTS, FetchStub, flush, record, signIn, signOut, USERS } from './helpers';
import { created } from './leaflet-fake';

const { navigateToMock, abortNavigationMock } = vi.hoisted(() => ({
  navigateToMock: vi.fn((target: unknown) => target),
  abortNavigationMock: vi.fn((err: unknown) => err),
}));
mockNuxtImport('navigateTo', () => navigateToMock);
mockNuxtImport('abortNavigation', () => abortNavigationMock);
vi.mock('leaflet', async () => (await import('./leaflet-fake')).leafletModule());

const view = (u: (typeof USERS)[string]) => ({ ...u, is_active: true, has_password: true, created_at_utc: '2026-09-27T10:00:00.000Z' });

describe('role rules (mirrors src/users/account-rules.ts)', () => {
  it('roles are exact: reviewers, department admins and the super administrator; the retired admin role reaches nothing', () => {
    expect(ROLES).toEqual(['submitter', 'reviewer', 'admin', 'superadmin', 'department_admin']);
    expect(roleSatisfies('superadmin', ['reviewer', 'superadmin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer'])).toBe(false);
    expect(roleSatisfies('admin', ['reviewer', 'superadmin'])).toBe(false);
    expect(roleSatisfies('admin', ['superadmin'])).toBe(false);
    expect(roleSatisfies('reviewer', ['superadmin'])).toBe(false);
    expect(roleSatisfies('department_admin', ['reviewer', 'superadmin'])).toBe(false);
    expect(ROLE_LABELS.reviewer).toBe('Reviewer');
    expect(ROLE_LABELS.department_admin).toBe('Department admin');
  });

  it('the super administrator manages office staff and older accounts; a department admin the reviewers of their own office', () => {
    const ROADS = 'Public Works Department';
    expect(grantableRoles('superadmin')).toEqual(['department_admin', 'reviewer']);
    for (const role of ['department_admin', 'admin', 'reviewer', 'submitter'] as const) expect(grantableRoles(role)).toEqual([]);
    expect(canCreateAccounts('superadmin')).toBe(true);
    for (const role of ['department_admin', 'admin', 'reviewer', 'submitter']) expect(canCreateAccounts(role)).toBe(false);
    const superadmin = { role: 'superadmin' };
    for (const role of ['reviewer', 'department_admin', 'admin', 'submitter']) expect(manageProblem(superadmin, { role })).toBeNull();
    expect(manageProblem(superadmin, { role: 'superadmin' })).toBe('Super administrator accounts are managed with the command-line tool only.');
    expect(manageProblem({ role: 'admin' }, { role: 'reviewer' })).toBe('Accounts are managed by the super administrator.');
    expect(manageProblem({ role: 'reviewer', department_name: ROADS }, { role: 'reviewer', department_name: ROADS })).toBe('Accounts are managed by the super administrator.');

    const head = { role: 'department_admin', department_name: ROADS };
    expect(manageProblem(head, { role: 'reviewer', department_name: ROADS })).toBeNull();
    expect(manageProblem(head, { role: 'reviewer', department_name: 'Sanitation Department' })).toBe('Another office: managed by the super administrator.');
    expect(manageProblem(head, { role: 'reviewer', department_name: null })).toBe('Another office: managed by the super administrator.');
    expect(manageProblem(head, { role: 'department_admin', department_name: ROADS })).toBe('Managed by the super administrator.');
    expect(manageProblem(head, { role: 'superadmin' })).toBe('Super administrator accounts are managed with the command-line tool only.');
  });
});

describe('page access and navigation', () => {
  const to = (path: string, access: unknown) => ({ path, fullPath: path, meta: { access }, query: {}, params: {}, hash: '', name: undefined, matched: [], redirectedFrom: undefined }) as never;
  const from = to('/', 'public');
  beforeEach(() => {
    navigateToMock.mockClear();
    abortNavigationMock.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the super administrator opens staff, admin and audit pages; a department admin the admin page only; a reviewer and the retired admin role are refused admin pages', async () => {
    signIn('superadmin');
    for (const access of [['reviewer', 'superadmin'], ['superadmin']]) expect(await authMiddleware(to('/x', access), from)).toBeUndefined();
    signIn('roadsAdmin');
    for (const access of [['reviewer', 'department_admin', 'superadmin'], ['superadmin', 'department_admin']]) expect(await authMiddleware(to('/x', access), from)).toBeUndefined();
    expect(abortNavigationMock).not.toHaveBeenCalled();
    await authMiddleware(to('/audit', ['superadmin']), from);
    signIn('admin');
    await authMiddleware(to('/audit', ['superadmin']), from);
    await authMiddleware(to('/review', ['reviewer', 'department_admin', 'superadmin']), from);
    signIn('reviewer');
    await authMiddleware(to('/admin', ['superadmin', 'department_admin']), from);
    expect(abortNavigationMock).toHaveBeenCalledTimes(4);
  });

  // signed-in accounts monitor complaints; only the public (signed out) gets Submit
  it.each([
    ['submitter', []],
    ['admin', []],
    ['reviewer', ['Review', 'History', 'Dashboard']],
    ['roadsAdmin', ['Review', 'History', 'Dashboard']],
    ['superadmin', ['Complaints', 'History', 'Dashboard', 'Admin', 'Audit']],
  ])('the %s sees %j in the navigation', async (role, labels) => {
    signIn(role);
    const w = await mountSuspended(DefaultLayout, { slots: { default: () => 'page' } });
    const nav = w.find('nav[aria-label="Main"]');
    expect(nav.findAll('a').map((a) => a.text().trim())).toEqual(labels);
  });

  it('anonymous visitors (complainants) see only Submit', async () => {
    signOut();
    const w = await mountSuspended(DefaultLayout, { slots: { default: () => 'page' } });
    expect(w.find('nav[aria-label="Main"]').findAll('a').map((a) => a.text().trim())).toEqual(['Submit']);
  });
});

describe('admin page (super administrator)', () => {
  let fetch: FetchStub;
  const superView = view(USERS.superadmin);
  beforeEach(() => {
    fetch = new FetchStub().install()
      .on('GET', '/categories', CATEGORIES)
      .on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  const roleOptions = async (w: VueWrapper, id: string): Promise<unknown[]> => {
    const select = w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === id)!;
    return (select.props('items') as Array<{ value: unknown }>).map((i) => i.value);
  };

  it('creates department admins and reviewers; older administrator and public-user accounts stay editable; other superadmin accounts are not', async () => {
    signIn('superadmin');
    fetch.on('GET', '/users', [
      view(USERS.admin), view(USERS.reviewer), view(USERS.submitter), view(USERS.roadsAdmin), superView,
      view({ ...USERS.superadmin, user_id: '66666666-6666-4666-8666-666666666666', username: 'super2' }),
    ]);
    const w = await mountSuspended(AdminPage);
    await flush(20);
    expect(w.find('h1').text()).toBe('Administration');
    expect(w.find('[data-testid="tab-datasets"]').exists()).toBe(true);
    expect(w.find('[data-testid="role-rev1"]').text()).toBe('Reviewer');
    expect(w.find('[data-testid="role-publicworks.admin"]').text()).toBe('Department admin');
    expect(w.find('[data-testid="department-publicworks.admin"]').text()).toBe('Public Works Department');
    expect(w.find('[data-testid="role-adm1"]').text()).toBe('Administrator (retired role)');
    expect(w.find('[data-testid="role-sub1"]').text()).toBe('Public user (old account)');
    for (const name of ['adm1', 'rev1', 'sub1', 'super1', 'publicworks.admin']) expect(w.find(`[data-testid="edit-${name}"]`).exists()).toBe(true);
    expect(w.find('[data-testid="edit-super2"]').exists()).toBe(false);
    expect(w.find('[data-testid="not-manageable-super2"]').text()).toContain('command-line tool');
    expect(w.find('[data-testid="users-note"]').text()).toContain('Public users need no account');
    await w.find('[data-testid="open-create"]').trigger('click');
    await flush(20);
    expect(await roleOptions(w, 'create-role')).toEqual(['department_admin', 'reviewer']);
  });
});

describe('admin page (department admin): the reviewers of their own office', () => {
  let fetch: FetchStub;
  const ROADS = 'Public Works Department';
  beforeEach(() => {
    fetch = new FetchStub().install()
      .on('GET', '/categories', CATEGORIES)
      .on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('lists the office\'s accounts and manages its existing reviewers only: no creating, no reactivating', async () => {
    signIn('roadsAdmin');
    const ownReviewer = view({ ...USERS.reviewer, user_id: '88888888-8888-4888-8888-888888888888', username: 'publicworks.reviewer', department_name: ROADS });
    const retired = { ...view({ ...USERS.reviewer, user_id: 'aaaaaaaa-0000-4000-8000-000000000001', username: 'dept.reviewer', department_name: ROADS }), is_active: false };
    const peer = view({ ...USERS.roadsAdmin, user_id: '99999999-9999-4999-8999-999999999999', username: 'roads.head2' });
    fetch.on('GET', '/users', [view(USERS.roadsAdmin), ownReviewer, retired, peer]);
    fetch.on('PATCH', '/users/:id', (call: { body?: unknown }) => ({ ...ownReviewer, ...(call.body as object) }));
    const w = await mountSuspended(AdminPage);
    await flush(20);
    expect(w.find('h1').text()).toBe('Reviewers');
    expect(w.find('[data-testid="office-line"]').text()).toBe(ROADS);
    expect(w.find('[data-testid="tab-datasets"]').exists()).toBe(false);          // the data tools stay with the super administrator
    expect(w.find('[data-testid="open-create"]').exists()).toBe(false);           // only the super administrator creates accounts, for now
    expect(w.find('[data-testid="edit-publicworks.reviewer"]').exists()).toBe(true);
    expect(w.find('[data-testid="edit-publicworks.admin"]').exists()).toBe(true);   // the own account: display name and password
    expect(w.find('[data-testid="not-manageable-roads.head2"]').text()).toBe('Managed by the super administrator.');
    expect(w.find('[data-testid="users-note"]').text()).toContain('Accounts are created and reactivated by the super administrator');

    const activeSwitch = () => w.findAllComponents({ name: 'VSwitch' }).find((s) => s.attributes('data-testid') === 'edit-active')!;
    // a deactivated reviewer cannot be switched back on here
    await w.find('[data-testid="edit-dept.reviewer"]').trigger('click');
    await flush(20);
    expect(activeSwitch().props('disabled')).toBe(true);
    expect(document.body.querySelector('[data-testid="reactivate-note"]')?.textContent).toContain('Only the super administrator can reactivate an account.');
    // an active one can be deactivated
    await w.find('[data-testid="edit-publicworks.reviewer"]').trigger('click');
    await flush(20);
    expect(activeSwitch().props('disabled')).toBe(false);
    await activeSwitch().vm.$emit('update:modelValue', false);
    await flush();
    (document.body.querySelector('[data-testid="edit-save"]') as HTMLButtonElement).click();
    await flush(20);
    expect(fetch.requests('PATCH', `/users/${ownReviewer.user_id}`)[0].body).toEqual({ is_active: false });
  });
});

describe('office queue and super administrator supervision', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    created.reset();
    fetch = new FetchStub().install().on('GET', '/categories', CATEGORIES).on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the queue shows reference, location and the office the complaint is with; forwarded ones are marked; rejected ones have their own tab', async () => {
    signIn('reviewer');
    const located = record({ complaint: { ...record().complaint, location: { latitude: 40.7, longitude: -74, source: 'map_pin', accuracy_m: null, label: 'Broadway, Manhattan' } } });
    const forwardedIn = record({
      complaint: { ...record().complaint, complaint_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
      latest_review: { decision: 'forwarded', final_department: 'Sanitation Department' }, status: 'pending',
    });
    fetch.on('GET', '/complaints', (call: { query?: Record<string, unknown> }) => (call.query?.status === 'rejected'
      ? [record({ latest_review: { decision: 'rejected', final_department: 'Public Works Department' }, status: 'reviewed' })]
      : [located, forwardedIn]));
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const row = w.find('[data-testid="queue-row-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]');
    expect(row.text()).toContain('bbbbbbbb');
    expect(row.text()).toContain('Public Works Department');
    expect(row.text()).toContain('Awaiting decision');
    expect(w.find('[data-testid="queue-location-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]').text()).toBe('Broadway, Manhattan');
    const fwd = w.find('[data-testid="queue-row-dddddddd-dddd-4ddd-8ddd-dddddddddddd"]');
    expect(fwd.text()).toContain('Sanitation Department');
    expect(fwd.text()).toContain('Forwarded here');

    await w.find('[data-testid="tab-rejected"]').trigger('click');
    await flush(20);
    expect(fetch.requests('GET', '/complaints').map((c) => c.query)).toEqual([{ status: 'pending', limit: 100 }, { status: 'rejected', limit: 100 }]);
    expect(w.text()).toContain('Rejected');
  });

  it('the super administrator opens a complaint read-only with its location on a map: no decision form', async () => {
    signIn('superadmin');
    fetch.on('GET', '/complaints/:id', record({ complaint: { ...record().complaint, location: { latitude: 40.7, longitude: -74, source: 'gps', accuracy_m: 9, label: null } } }));
    const w = await mountSuspended(ReviewPage, { route: '/review/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    await flush(30);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(true);
    expect(w.find('input[value="approve"]').exists()).toBe(false);
    expect(w.find('[data-testid="location-source"]').text()).toBe("Your device's location (GPS)");
    expect(created.markers.at(-1)!.latlng).toEqual({ lat: 40.7, lng: -74 });
  });
});
describe('audit trail page', () => {
  let fetch: FetchStub;
  const entry = (i: number) => ({
    audit_id: `0000000${i}-0000-4000-8000-000000000000`.slice(0, 36), occurred_at_utc: `2026-10-0${i}T10:00:00.000Z`, actor_user_id: USERS.admin.user_id,
    actor_username: 'adm1', action: 'user.updated', entity_type: 'user', entity_id: USERS.reviewer.user_id, details: { changed: ['role'], role: 'reviewer' },
  });
  beforeEach(() => {
    signIn('superadmin');
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists entries newest first, filters by exact action, and pages back by the last id', async () => {
    fetch.on('GET', '/audit', (call: { query?: Record<string, unknown> }) => (call.query?.before_id ? [entry(1)] : Array.from({ length: 100 }, () => entry(2))));
    const w = await mountSuspended(AuditPage);
    await flush(20);
    expect(fetch.requests('GET', '/audit')[0].query).toEqual({ limit: 100 });
    expect(w.text()).toContain('user.updated');
    expect(w.text()).toContain('changed=["role"] · role=reviewer');
    await w.find('[data-testid="audit-older"]').trigger('click');
    await flush(20);
    expect(fetch.requests('GET', '/audit')[1].query).toEqual({ limit: 100, before_id: entry(2).audit_id });
    expect(w.find('[data-testid="audit-older"]').exists()).toBe(false);

    const combo = w.findAllComponents({ name: 'VCombobox' }).find((c) => c.attributes('data-testid') === 'audit-action')!;
    await combo.vm.$emit('update:modelValue', 'DROP TABLE');
    await flush();
    expect(w.find('[data-testid="audit-filter-problem"]').exists()).toBe(true);
    await combo.vm.$emit('update:modelValue', 'user.created');
    await flush();
    await w.find('form[aria-label="Filter the audit trail"]').trigger('submit');
    await flush(20);
    expect(fetch.requests('GET', '/audit')[2].query).toEqual({ limit: 100, action: 'user.created' });
  });
});
