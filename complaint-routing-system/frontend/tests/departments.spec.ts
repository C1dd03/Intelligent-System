/**
 * Department-scoped review in the frontend: the queue names the reviewer's
 * department, a 403 on a complaint outside it is explained, admins get no
 * decision form, and the admin user form carries the department for
 * reviewers only. The API is mocked (FetchStub); the backend does the filtering.
 */
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AdminPage from '~/pages/admin/index.vue';
import QueuePage from '~/pages/review/index.vue';
import ReviewPage from '~/pages/review/[id].vue';
import { CATEGORIES, DEPARTMENTS, FetchStub, flush, httpError, record, type RecordedCall, signIn, USERS } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

const ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('T16 department-scoped review', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    fetch = new FetchStub().install().on('GET', '/categories', CATEGORIES).on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('the queue names the department of a scoped reviewer; an unscoped reviewer sees no scope line; an admin sees the supervising note', async () => {
    fetch.on('GET', '/complaints', [record()]);
    signIn('sanitation');
    let w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="queue-scope"]').text()).toContain('Sanitation Department');
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(false);
    expect(fetch.requests('GET', '/complaints')[0].query).toEqual({ status: 'pending', limit: 100 });

    signIn('reviewer');
    w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="queue-scope"]').exists()).toBe(false);

    signIn('admin');
    w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(true);
  });

  it('a 403 on a complaint outside the department is explained; inside it the decision form is offered', async () => {
    signIn('sanitation');
    fetch.on('GET', '/complaints/:id', () => { throw httpError(403, 'complaint is not routed to your department', 'Forbidden'); });
    let w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.text()).toContain('This complaint is not routed to your department.');
    expect(w.find('[data-testid="send-decision"]').exists()).toBe(false);

    fetch.on('GET', '/complaints/:id', record({}, { predicted_category: 'Waste & Sanitation', predicted_department: 'Sanitation Department' }));
    w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('input[value="confirmed"]').exists()).toBe(true);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(false);
  });

  it('an admin opens any complaint read-only: no decision form, the supervising note instead', async () => {
    signIn('admin');
    fetch.on('GET', '/complaints/:id', record());
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(true);
    expect(w.find('input[value="confirmed"]').exists()).toBe(false);
    expect(w.find('[data-testid="raw-text"]').exists()).toBe(true);
  });

  it('the admin user list shows the department; the create form sends it for a reviewer and omits it otherwise', async () => {
    signIn('superadmin');     // creating an admin account (the second half) is a superadmin's call
    const view = (u: typeof USERS.admin) => ({ ...u, is_active: true, has_password: true, created_at_utc: '2026-09-27T10:00:00.000Z' });
    fetch.on('GET', '/users', [view(USERS.admin), view(USERS.reviewer), view(USERS.sanitation)]);
    fetch.on('POST', '/users', (call: RecordedCall) => view({ ...USERS.sanitation, ...(call.body as object) }));
    const w = await mountSuspended(AdminPage);
    await flush(20);
    expect(w.find('[data-testid="department-sanitation"]').text()).toBe('Sanitation Department');
    expect(w.find('[data-testid="department-rev1"]').text()).toBe('All departments');
    expect(w.find('[data-testid="department-adm1"]').text()).toBe('—');

    await w.find('[data-testid="open-create"]').trigger('click');
    await flush(20);
    const input = (id: string) => document.body.querySelector(`[data-testid="${id}"] input`) as HTMLInputElement;
    const set = async (id: string, value: string) => { input(id).value = value; input(id).dispatchEvent(new Event('input', { bubbles: true })); await flush(); };
    await set('create-username', 'water');
    await set('create-display-name', 'Water Services Department');
    await set('create-password', 'a long enough password');
    expect(document.body.querySelector('[data-testid="create-department"]')).not.toBeNull();     // role defaults to reviewer
    const selects = w.findAllComponents({ name: 'VSelect' });
    const departmentSelect = selects.find((s) => s.attributes('data-testid') === 'create-department')!;
    await departmentSelect.vm.$emit('update:modelValue', 'Water Services Department');
    await flush();
    (document.body.querySelector('[data-testid="create-submit"]') as HTMLButtonElement).click();
    await flush(20);
    expect(fetch.requests('POST', '/users')[0].body).toEqual({
      username: 'water', display_name: 'Water Services Department', role: 'reviewer', password: 'a long enough password', department_name: 'Water Services Department',
    });

    // an admin never carries a department: the select disappears and the body omits it
    await w.find('[data-testid="open-create"]').trigger('click');
    await flush(20);
    await set('create-username', 'second.admin');
    await set('create-display-name', 'Second Admin');
    await set('create-password', 'a long enough password');
    const roleSelect = w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === 'create-role')!;
    await roleSelect.vm.$emit('update:modelValue', 'admin');
    await flush();
    expect(document.body.querySelector('[data-testid="create-department"]')).toBeNull();
    (document.body.querySelector('[data-testid="create-submit"]') as HTMLButtonElement).click();
    await flush(20);
    expect(fetch.requests('POST', '/users')[1].body).toEqual({ username: 'second.admin', display_name: 'Second Admin', role: 'admin', password: 'a long enough password' });
  });

  it('editing a scoped reviewer sends the new department; clearing it sends null', async () => {
    signIn('admin');
    const view = (u: typeof USERS.admin) => ({ ...u, is_active: true, has_password: true, created_at_utc: '2026-09-27T10:00:00.000Z' });
    fetch.on('GET', '/users', [view(USERS.admin), view(USERS.sanitation)]);
    fetch.on('PATCH', '/users/:id', (call: RecordedCall) => view({ ...USERS.sanitation, ...(call.body as object) }));
    const w = await mountSuspended(AdminPage);
    await flush(20);
    await w.find('[data-testid="edit-sanitation"]').trigger('click');
    await flush(20);
    const departmentSelect = () => w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === 'edit-department')!;
    await departmentSelect().vm.$emit('update:modelValue', 'Public Works Department');
    await flush();
    (document.body.querySelector('[data-testid="edit-save"]') as HTMLButtonElement).click();
    await flush(20);
    expect(fetch.requests('PATCH', `/users/${USERS.sanitation.user_id}`)[0].body).toEqual({ department_name: 'Public Works Department' });

    await w.find('[data-testid="edit-sanitation"]').trigger('click');
    await flush(20);
    await departmentSelect().vm.$emit('update:modelValue', null);
    await flush();
    (document.body.querySelector('[data-testid="edit-save"]') as HTMLButtonElement).click();
    await flush(20);
    expect(fetch.requests('PATCH', `/users/${USERS.sanitation.user_id}`)[1].body).toEqual({ department_name: null });
  });
});
