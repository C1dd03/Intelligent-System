/**
 * Offices in the frontend: the queue names the office of the reviewer, a 403
 * on a complaint never routed to the office is explained, a complaint now
 * with another office offers no decision, forwarded and rejected complaints
 * are explained, a department admin decides like a reviewer, the super
 * administrator gets no decision form, and the user form requires an office
 * for office staff. The API is mocked (FetchStub); the backend does the
 * filtering and enforces every rule.
 */
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AdminPage from '~/pages/admin/index.vue';
import QueuePage from '~/pages/review/index.vue';
import ReviewPage from '~/pages/review/[id].vue';
import { CATEGORIES, DEPARTMENTS, FetchStub, flush, httpError, record, type RecordedCall, signIn, USERS } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

const ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ROADS = 'Public Works Department';
const BINS = 'Sanitation Department';

function review(overrides: Record<string, unknown>) {
  return {
    review_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', complaint_id: ID, prediction_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decision: 'forwarded',
    final_category: null, final_department: BINS, category_changed: true, department_changed: true, override: true,
    reviewer_id: '22222222-2222-4222-8222-222222222222', reviewed_at_utc: '2026-10-18T08:00:00.000Z', correction_note: null, suggestion_shown: true,
    label_quality: 'single_review', excluded: false, exclusion_reason: null, created_at_utc: '2026-10-18T08:00:00.000Z', ...overrides,
  };
}

describe('T16 offices', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    fetch = new FetchStub().install().on('GET', '/categories', CATEGORIES).on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('the queue names the office of the signed-in reviewer; an account without an office sees no scope line; the super administrator sees the read-only note', async () => {
    fetch.on('GET', '/complaints', [record()]);
    signIn('sanitation');
    let w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="queue-scope"]').text()).toContain(BINS);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(false);
    expect(fetch.requests('GET', '/complaints')[0].query).toEqual({ status: 'pending', limit: 100 });

    signIn('reviewer');
    w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="queue-scope"]').exists()).toBe(false);

    signIn('superadmin');
    w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(true);
  });

  it('a 403 is explained; a complaint with the office offers the decision form', async () => {
    signIn('sanitation');
    fetch.on('GET', '/complaints/:id', () => { throw httpError(403, 'complaint is not routed to your department', 'Forbidden'); });
    let w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.text()).toContain('This complaint was never routed or forwarded to your office.');
    expect(w.find('[data-testid="send-decision"]').exists()).toBe(false);

    fetch.on('GET', '/complaints/:id', record({}, { predicted_category: 'Waste & Sanitation', predicted_department: BINS }));
    w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('input[value="approve"]').exists()).toBe(true);
    expect(w.find('[data-testid="not-your-queue"]').exists()).toBe(false);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(false);
  });

  it('a complaint forwarded to the office is explained and decided there; the office that forwarded it sees it is no longer theirs', async () => {
    const forwarded = record({ reviews: [review({ correction_note: 'overflowing bins' })], latest_review: review({ correction_note: 'overflowing bins' }), status: 'pending' });
    fetch.on('GET', '/complaints/:id', forwarded);
    signIn('sanitation');
    let w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('[data-testid="forwarded-note"]').text()).toContain(`Forwarded to ${BINS}`);
    expect(w.find('[data-testid="forwarded-note"]').text()).toContain('Note: overflowing bins');
    expect(w.find('input[value="approve"]').exists()).toBe(true);
    expect(w.find('[data-testid="repeat-warning"]').exists()).toBe(false);             // a forward is not a decision

    signIn('reviewer');                       // pretend: a reviewer of Public Works
    useAuthStore().user = { ...USERS.reviewer, department_name: ROADS };
    w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('[data-testid="not-your-queue"]').text()).toContain(`now with ${BINS}`);
    expect(w.find('input[value="approve"]').exists()).toBe(false);
  });

  it('a department admin decides the office\'s complaints like a reviewer, and not another office\'s', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints/:id', record({}, { predicted_category: 'Road Infrastructure', predicted_department: ROADS }));
    let w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('input[value="approve"]').exists()).toBe(true);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(false);

    fetch.on('GET', '/complaints/:id', record({ reviews: [review({})], latest_review: review({}), status: 'pending' }));   // forwarded to Sanitation
    w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('[data-testid="not-your-queue"]').text()).toContain(`now with ${BINS}`);
    expect(w.find('input[value="approve"]').exists()).toBe(false);
  });

  it('a rejected complaint shows who rejected it and why', async () => {
    const rejected = review({ decision: 'rejected', final_department: BINS, correction_note: 'a joke', category_changed: true, department_changed: false });
    fetch.on('GET', '/complaints/:id', record({ reviews: [rejected], latest_review: rejected, status: 'reviewed' }));
    signIn('superadmin');
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('[data-testid="rejected-note"]').text()).toContain(`Rejected by ${BINS}`);
    expect(w.find('[data-testid="rejected-note"]').text()).toContain('Reason: a joke');
    expect(w.find('[data-testid="review-label"]').text()).toBe('Rejected');
  });

  it('the super administrator opens any complaint read-only: no decision form, the read-only note instead', async () => {
    signIn('superadmin');
    fetch.on('GET', '/complaints/:id', record());
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(true);
    expect(w.find('input[value="approve"]').exists()).toBe(false);
    expect(w.find('[data-testid="raw-text"]').exists()).toBe(true);
  });

  it('the user list shows each reviewer\'s office; creating a reviewer requires an office', async () => {
    signIn('superadmin');
    const view = (u: typeof USERS.admin) => ({ ...u, is_active: true, has_password: true, created_at_utc: '2026-09-27T10:00:00.000Z' });
    fetch.on('GET', '/users', [view(USERS.admin), view(USERS.reviewer), view(USERS.sanitation)]);
    fetch.on('POST', '/users', (call: RecordedCall) => view({ ...USERS.sanitation, ...(call.body as object) }));
    const w = await mountSuspended(AdminPage);
    await flush(20);
    expect(w.find('[data-testid="department-sanitation"]').text()).toBe(BINS);
    expect(w.find('[data-testid="department-rev1"]').text()).toBe('No office (older account)');
    expect(w.find('[data-testid="department-adm1"]').text()).toBe('—');
    expect(w.find('[data-testid="role-adm1"]').text()).toBe('Administrator (retired role)');

    await w.find('[data-testid="open-create"]').trigger('click');
    await flush(20);
    const input = (id: string) => document.body.querySelector(`[data-testid="${id}"] input`) as HTMLInputElement;
    const set = async (id: string, value: string) => { input(id).value = value; input(id).dispatchEvent(new Event('input', { bubbles: true })); await flush(); };
    const createButton = () => document.body.querySelector('[data-testid="create-submit"]') as HTMLButtonElement;
    await set('create-username', 'water');
    await set('create-display-name', 'Water Services Department');
    await set('create-password', 'a long enough password');
    expect(createButton().disabled).toBe(true);                                        // no office yet
    const roleSelect = w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === 'create-role')!;
    expect((roleSelect.props('items') as Array<{ value: string }>).map((i) => i.value)).toEqual(['department_admin', 'reviewer']);
    const departmentSelect = w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === 'create-department')!;
    await departmentSelect.vm.$emit('update:modelValue', 'Water Services Department');
    await flush();
    expect(createButton().disabled).toBe(false);
    createButton().click();
    await flush(20);
    expect(fetch.requests('POST', '/users')[0].body).toEqual({
      username: 'water', display_name: 'Water Services Department', role: 'reviewer', password: 'a long enough password', department_name: 'Water Services Department',
    });
  });

  it('editing a reviewer sends the new office; clearing it is refused before anything is sent', async () => {
    signIn('superadmin');
    const view = (u: typeof USERS.admin) => ({ ...u, is_active: true, has_password: true, created_at_utc: '2026-09-27T10:00:00.000Z' });
    fetch.on('GET', '/users', [view(USERS.superadmin), view(USERS.sanitation)]);
    fetch.on('PATCH', '/users/:id', (call: RecordedCall) => view({ ...USERS.sanitation, ...(call.body as object) }));
    const w = await mountSuspended(AdminPage);
    await flush(20);
    await w.find('[data-testid="edit-sanitation"]').trigger('click');
    await flush(20);
    const departmentSelect = () => w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === 'edit-department')!;
    await departmentSelect().vm.$emit('update:modelValue', ROADS);
    await flush();
    (document.body.querySelector('[data-testid="edit-save"]') as HTMLButtonElement).click();
    await flush(20);
    expect(fetch.requests('PATCH', `/users/${USERS.sanitation.user_id}`)[0].body).toEqual({ department_name: ROADS });

    await w.find('[data-testid="edit-sanitation"]').trigger('click');
    await flush(20);
    await departmentSelect().vm.$emit('update:modelValue', null);
    await flush();
    (document.body.querySelector('[data-testid="edit-save"]') as HTMLButtonElement).click();
    await flush(20);
    expect(fetch.requests('PATCH', `/users/${USERS.sanitation.user_id}`)).toHaveLength(1);
    expect(document.body.textContent).toContain('A reviewer or department admin needs an office: choose one.');
  });
});
