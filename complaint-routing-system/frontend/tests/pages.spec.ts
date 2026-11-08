import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AdminPage from '~/pages/admin/index.vue';
import DashboardPage from '~/pages/dashboard/index.vue';
import { CATEGORIES, DEPARTMENTS, FetchStub, flush, httpError, signIn, USERS } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

// T9 (the submit page) is in submit-flow.spec.ts

describe('T10 users (super administrator)', () => {
  let fetch: FetchStub;
  const adminView = { ...USERS.superadmin, is_active: true, has_password: true, created_at_utc: '2026-09-27T10:00:00.000Z' };
  const reviewerView = { ...USERS.reviewer, is_active: true, has_password: true, created_at_utc: '2026-09-27T10:00:00.000Z' };
  beforeEach(() => {
    signIn('superadmin');
    fetch = new FetchStub().install()
      .on('GET', '/users', [adminView, reviewerView])
      .on('GET', '/categories', CATEGORIES)
      .on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it("the super administrator's own role and active controls are disabled; another user's are not", async () => {
    const w = await mountSuspended(AdminPage);
    await flush(20);
    await w.find('[data-testid="edit-super1"]').trigger('click');
    await flush(20);
    expect(document.body.querySelector('[data-testid="self-note"]')?.textContent).toContain('You cannot change your own role or deactivate yourself.');
    const roleSelect = document.body.querySelector('[data-testid="edit-role"]');
    expect(roleSelect?.className).toContain('v-input--disabled');
    const active = document.body.querySelector('[data-testid="edit-active"]');
    expect(active?.className).toContain('v-input--disabled');
  });

  it('the create form mirrors the backend rules and shows the 409 message', async () => {
    fetch.on('POST', '/users', () => { throw httpError(409, 'username already exists', 'Conflict'); });
    const w = await mountSuspended(AdminPage);
    await flush(20);
    await w.find('[data-testid="open-create"]').trigger('click');
    await flush(20);
    const input = (id: string) => document.body.querySelector(`[data-testid="${id}"] input`) as HTMLInputElement;
    const set = async (id: string, value: string) => { input(id).value = value; input(id).dispatchEvent(new Event('input', { bubbles: true })); await flush(); };
    const createButton = () => document.body.querySelector('[data-testid="create-submit"]') as HTMLButtonElement;

    await set('create-username', 'Bad Name');
    await set('create-display-name', 'Bob');
    await set('create-password', 'short');
    await flush();
    expect(document.body.textContent).toContain('Username: 3 to 64 lowercase letters');
    expect(document.body.textContent).toContain('Password must be 12 to 128 characters.');
    expect(createButton().disabled).toBe(true);

    await set('create-username', 'bob.reviewer');
    await set('create-password', 'bob.reviewer');
    await flush();
    expect(document.body.textContent).toContain('Password must not equal the username.');

    await set('create-password', 'a long enough password');
    await flush();
    expect(createButton().disabled).toBe(true);                                         // a reviewer or department admin needs an office
    const office = w.findAllComponents({ name: 'VSelect' }).find((s) => s.attributes('data-testid') === 'create-department')!;
    await office.vm.$emit('update:modelValue', 'Public Works Department');
    await flush();
    expect(createButton().disabled).toBe(false);
    createButton().click();
    await flush(20);
    expect(document.body.textContent).toContain('username already exists');
    expect(fetch.requests('POST', '/users')[0].body).toEqual({
      username: 'bob.reviewer', display_name: 'Bob', role: 'reviewer', password: 'a long enough password', department_name: 'Public Works Department',
    });
  });
});

describe('T11 dashboard', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    signIn('reviewer');
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a null override rate shows the dash and no accuracy wording appears', async () => {
    fetch.on('GET', '/dashboard/summary', {
      department: null, complaints: 0, reviewed: 0, pending: 0, forwarded: 0, rejected: 0, decisions: { confirmed: 0, corrected: 0, referred: 0 }, override_rate: null,
      blind_labels: { matched: 0, differed: 0, referred: 0 }, with_suggestion_shown: { confirmed: 0, corrected: 0, referred: 0 },
      blind_assigned: 0, excluded: 0, dataset_versions: 0, model_versions_seen: [],
      by_category: CATEGORIES.map((c) => ({ category: c.category, predicted: 0, final: 0 })),
    });
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    expect(w.find('[data-testid="override-rate"]').text()).toBe('—');
    expect(w.text()).toContain('share of approved or referred complaints where the office changed the category or department');
    const text = w.text().toLowerCase();
    for (const word of ['accuracy', 'precision', 'recall']) expect(text).not.toContain(word);
  });

  it('renders the figures and a percentage override rate', async () => {
    fetch.on('GET', '/dashboard/summary', {
      department: null, complaints: 12, reviewed: 8, pending: 4, forwarded: 1, rejected: 0, decisions: { confirmed: 5, corrected: 2, referred: 1 }, override_rate: 0.375,
      blind_labels: { matched: 2, differed: 1, referred: 0 }, with_suggestion_shown: { confirmed: 3, corrected: 1, referred: 1 },
      blind_assigned: 1, excluded: 0, dataset_versions: 0, model_versions_seen: ['linear_svm@2026-09-20T22:50:32+00:00'],
      by_category: CATEGORIES.map((c) => ({ category: c.category, predicted: c.category === 'Road Infrastructure' ? 7 : 0, final: c.category === 'Road Infrastructure' ? 5 : 0 })),
    });
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    expect(w.find('[data-testid="pending"]').text()).toBe('4');
    expect(w.find('[data-testid="corrected"]').text()).toBe('2');
    expect(w.find('[data-testid="override-rate"]').text()).toBe('37.5 %');
    expect(w.text()).toContain('linear_svm@2026-09-20T22:50:32+00:00');
  });

  it('T11 blind labels are shown apart from decisions made with the suggestion visible; existing figures unchanged', async () => {
    fetch.on('GET', '/dashboard/summary', {
      department: null, complaints: 12, reviewed: 8, pending: 4, forwarded: 1, rejected: 0, decisions: { confirmed: 5, corrected: 2, referred: 1 }, override_rate: 0.375,
      blind_labels: { matched: 2, differed: 1, referred: 0 }, with_suggestion_shown: { confirmed: 3, corrected: 1, referred: 1 },
      blind_assigned: 3, excluded: 0, dataset_versions: 0, model_versions_seen: [],
      by_category: CATEGORIES.map((c) => ({ category: c.category, predicted: 0, final: 0 })),
    });
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    expect(w.find('[data-testid="confirmed"]').text()).toBe('5');
    expect(w.find('[data-testid="confirmed-note"]').text()).toBe('incl. 2 blind labels that matched the model');
    expect(w.find('[data-testid="corrected-note"]').text()).toBe('incl. 1 blind label that differed from the model');
    expect(w.find('[data-testid="referred-note"]').exists()).toBe(false);
    expect(w.find('[data-testid="with-suggestion"]').text()).toBe('Confirmed 3 · Corrected 1 · Referred 1');
    expect(w.find('[data-testid="blind-labels"]').text()).toBe('Matched the model 2 · Differed from the model 1 · Referred 0');
    expect(w.find('[data-testid="decision-breakdown"]').text()).toContain('not an acceptance of the suggestion');
  });

  it('names the office the backend scoped the figures to; every office for the super administrator', async () => {
    const figures = {
      complaints: 3, reviewed: 1, pending: 2, forwarded: 1, rejected: 1, decisions: { confirmed: 0, corrected: 0, referred: 0 }, override_rate: null,
      blind_labels: { matched: 0, differed: 0, referred: 0 }, with_suggestion_shown: { confirmed: 0, corrected: 0, referred: 0 },
      blind_assigned: 0, excluded: 0, model_versions_seen: [], by_category: CATEGORIES.map((c) => ({ category: c.category, predicted: 0, final: 0 })),
    };
    signIn('roadsAdmin');
    fetch.on('GET', '/dashboard/summary', { ...figures, department: 'Public Works Department', dataset_versions: null });
    let w = await mountSuspended(DashboardPage);
    await flush(20);
    expect(w.find('[data-testid="dashboard-scope"]').text()).toBe('Figures for Public Works Department: the complaints that are with your office now.');
    expect(w.find('[data-testid="pending-note"]').text()).toBe('incl. 1 forwarded here by another office');
    expect(w.find('[data-testid="dataset-versions"]').exists()).toBe(false);

    signIn('superadmin');
    fetch.on('GET', '/dashboard/summary', { ...figures, department: null, dataset_versions: 2 });
    w = await mountSuspended(DashboardPage);
    await flush(20);
    expect(w.find('[data-testid="dashboard-scope"]').text()).toBe('Figures for every office.');
    expect(w.find('[data-testid="pending-note"]').text()).toBe('incl. 1 forwarded to another office');
    expect(w.find('[data-testid="dataset-versions"]').text()).toContain('Dataset versions exported: 2.');
  });
});
