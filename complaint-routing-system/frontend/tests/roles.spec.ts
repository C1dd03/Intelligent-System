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
import { manageableRoles, manageProblem, roleSatisfies, ROLES } from '~/utils/policy';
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
  it('a superadmin passes admin pages, never reviewer-only ones; no other role is lifted', () => {
    expect(ROLES).toEqual(['submitter', 'reviewer', 'admin', 'superadmin']);
    expect(roleSatisfies('superadmin', ['admin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer', 'admin'])).toBe(true);
    expect(roleSatisfies('superadmin', ['reviewer'])).toBe(false);
    expect(roleSatisfies('admin', ['superadmin'])).toBe(false);
    expect(roleSatisfies('reviewer', ['admin'])).toBe(false);
  });

  it('admins manage submitters and reviewers, superadmins also admins, nobody superadmins', () => {
    expect(manageableRoles('admin')).toEqual(['submitter', 'reviewer']);
    expect(manageableRoles('superadmin')).toEqual(['submitter', 'reviewer', 'admin']);
    expect(manageableRoles('reviewer')).toEqual([]);
    expect(manageProblem('admin', 'reviewer')).toBeNull();
    expect(manageProblem('admin', 'admin')).toBe('Administrator accounts are managed by a super administrator.');
    expect(manageProblem('superadmin', 'admin')).toBeNull();
    expect(manageProblem('superadmin', 'superadmin')).toBe('Super administrator accounts are managed with the command-line tool only.');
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

  it('the superadmin opens admin, staff and audit pages; an admin is refused the audit page', async () => {
    signIn('superadmin');
    for (const access of [['admin'], ['reviewer', 'admin'], ['superadmin']]) expect(await authMiddleware(to('/x', access), from)).toBeUndefined();
    expect(abortNavigationMock).not.toHaveBeenCalled();
    signIn('admin');
    await authMiddleware(to('/audit', ['superadmin']), from);
    expect(abortNavigationMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['submitter', ['Submit']],
    ['reviewer', ['Submit', 'Review', 'History', 'Dashboard']],
    ['admin', ['Submit', 'Review', 'History', 'Dashboard', 'Admin']],
    ['superadmin', ['Submit', 'Review', 'History', 'Dashboard', 'Admin', 'Audit']],
  ])('the %s sees %j in the navigation', async (role, labels) => {
    signIn(role);
    const w = await mountSuspended(DefaultLayout, { slots: { default: () => 'page' } });
    const nav = w.find('nav[aria-label="Main"]');
    expect(nav.findAll('a').map((a) => a.text().trim())).toEqual(labels);
  });

  it('anonymous visitors see only Submit', async () => {
    signOut();
    const w = await mountSuspended(DefaultLayout, { slots: { default: () => 'page' } });
    expect(w.find('nav[aria-label="Main"]').findAll('a').map((a) => a.text().trim())).toEqual(['Submit']);
  });
});

describe('admin page by role', () => {
  let fetch: FetchStub;
  const superView = view(USERS.superadmin);
  beforeEach(() => {
    fetch = new FetchStub().install()
      .on('GET', '/users', [view(USERS.admin), view(USERS.reviewer), superView])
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

  it('an admin may create submitters and reviewers only; admin and superadmin rows are not offered for editing', async () => {
    signIn('admin');
    const w = await mountSuspended(AdminPage);
    await flush(20);
    expect(w.find('[data-testid="role-rev1"]').text()).toBe('Department reviewer');
    expect(w.find('[data-testid="role-super1"]').text()).toBe('Super administrator');
    expect(w.find('[data-testid="edit-rev1"]').exists()).toBe(true);
    expect(w.find('[data-testid="edit-adm1"]').exists()).toBe(true);                     // own account (display name, password)
    expect(w.find('[data-testid="edit-super1"]').exists()).toBe(false);
    expect(w.find('[data-testid="not-manageable-super1"]').text()).toContain('command-line tool');
    await w.find('[data-testid="open-create"]').trigger('click');
    await flush(20);
    expect(await roleOptions(w, 'create-role')).toEqual(['submitter', 'reviewer']);
  });

  it('a superadmin may also create and edit admins, but no superadmin account', async () => {
    signIn('superadmin');
    fetch.on('GET', '/users', [view(USERS.admin), view(USERS.reviewer), superView, view({ ...USERS.superadmin, user_id: '66666666-6666-4666-8666-666666666666', username: 'super2' })]);
    const w = await mountSuspended(AdminPage);
    await flush(20);
    expect(w.find('[data-testid="edit-adm1"]').exists()).toBe(true);
    expect(w.find('[data-testid="edit-super1"]').exists()).toBe(true);                   // own account
    expect(w.find('[data-testid="edit-super2"]').exists()).toBe(false);
    expect(w.find('[data-testid="users-note"]').text()).toContain('Super administrators manage administrator accounts too');
    await w.find('[data-testid="open-create"]').trigger('click');
    await flush(20);
    expect(await roleOptions(w, 'create-role')).toEqual(['submitter', 'reviewer', 'admin']);
  });
});

describe('referred queue and superadmin supervision', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    created.reset();
    fetch = new FetchStub().install().on('GET', '/categories', CATEGORIES).on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the queue shows reference, location and suggested department, and lists referred complaints on their own tab', async () => {
    signIn('reviewer');
    const located = record({ complaint: { ...record().complaint, location: { latitude: 40.7, longitude: -74, source: 'map_pin', accuracy_m: null, label: 'Broadway, Manhattan' } } });
    fetch.on('GET', '/complaints', (call: { query?: Record<string, unknown> }) => (call.query?.status === 'referred'
      ? [record({ latest_review: { decision: 'referred' }, status: 'reviewed' })]
      : [located]));
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const row = w.find('[data-testid="queue-row-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]');
    expect(row.text()).toContain('bbbbbbbb');
    expect(row.text()).toContain('Public Works Department');
    expect(w.find('[data-testid="queue-location-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]').text()).toBe('Broadway, Manhattan');

    await w.find('[data-testid="tab-referred"]').trigger('click');
    await flush(20);
    expect(fetch.requests('GET', '/complaints').map((c) => c.query)).toEqual([{ status: 'pending', limit: 100 }, { status: 'referred', limit: 100 }]);
    expect(w.text()).toContain('Referred');
  });

  it('a superadmin opens a complaint read-only with its location on a map: no decision form', async () => {
    signIn('superadmin');
    fetch.on('GET', '/complaints/:id', record({ complaint: { ...record().complaint, location: { latitude: 40.7, longitude: -74, source: 'gps', accuracy_m: 9, label: null } } }));
    const w = await mountSuspended(ReviewPage, { route: '/review/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    await flush(30);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(true);
    expect(w.find('input[value="confirmed"]').exists()).toBe(false);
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
