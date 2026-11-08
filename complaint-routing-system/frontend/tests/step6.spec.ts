/**
 * Roadmap step 6 in the frontend: the review page (blind labels, admin
 * data-quality controls, the repeat-review warning), the admin Datasets tab
 * and the history chips. The API is mocked (FetchStub).
 */
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DatasetsPanel from '~/components/datasets/DatasetsPanel.vue';
import HistoryPage from '~/pages/history/index.vue';
import ReviewPage from '~/pages/review/[id].vue';
import type { ComplaintRecord } from '~/types';
import { blobHttpError, CATEGORIES, DEPARTMENTS, FetchStub, flush, httpError, record, signIn } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

const ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REVIEW_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function review(overrides: Record<string, unknown> = {}) {
  return {
    review_id: REVIEW_ID, complaint_id: ID, prediction_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decision: 'confirmed',
    final_category: 'Road Infrastructure', final_department: 'Public Works Department', category_changed: false, department_changed: false,
    override: false, reviewer_id: '22222222-2222-4222-8222-222222222222', reviewed_at_utc: '2026-10-10T08:00:00.000Z', correction_note: null,
    suggestion_shown: true, label_quality: 'single_review', excluded: false, exclusion_reason: null, created_at_utc: '2026-10-10T08:00:00.000Z',
    ...overrides,
  };
}
const reviewed = (r = review()): ComplaintRecord => record({ reviews: [r], latest_review: r, status: 'reviewed' });
const blindRecord = (): ComplaintRecord => record({ blind: true, prediction_withheld: true, predictions: [] }, null);

const lastIn = (testid: string) => [...document.body.querySelectorAll(`[data-testid="${testid}"]`)].pop() as HTMLElement | undefined;

describe('T14 review page', () => {
  let fetch: FetchStub;
  const mountPage = async (rec: ComplaintRecord) => {
    fetch.on('GET', '/complaints/:id', rec);
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    return w;
  };
  beforeEach(() => {
    fetch = new FetchStub().install().on('GET', '/categories', CATEGORIES).on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('Issue C: an already-reviewed complaint shows the repeat-review warning with the current outcome', async () => {
    signIn('reviewer');
    const w = await mountPage(reviewed());
    const warning = w.find('[data-testid="repeat-warning"]');
    expect(warning.exists()).toBe(true);
    expect(warning.text()).toContain('This complaint already has 1 decision.');
    expect(warning.text()).toContain('Saving another decision adds a new review record');
    expect(warning.text()).toContain('the newest review becomes the current outcome');
    expect(w.find('[data-testid="current-outcome-summary"]').text()).toContain('Approved, Road Infrastructure → Public Works Department');
    expect(warning.attributes('role')).toBe('alert');
    expect(w.find('[data-testid="current-outcome"]').exists()).toBe(true);
  });

  it('Issue C: no warning before the first review', async () => {
    signIn('reviewer');
    const w = await mountPage(record());
    expect(w.find('[data-testid="repeat-warning"]').exists()).toBe(false);
  });

  it('Issue C: a double click sends one review request', async () => {
    signIn('reviewer');
    let release: () => void = () => undefined;
    fetch.on('POST', '/complaints/:id/reviews', () => new Promise((resolve) => { release = () => resolve(reviewed()); }));
    const w = await mountPage(record());
    await w.find('input[value="approve"]').setValue(true);
    await flush();
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    const send = lastIn('send-decision')!;
    send.click();
    send.click();
    await flush(10);
    expect(fetch.requests('POST', `/complaints/${ID}/reviews`)).toHaveLength(1);
    release();
    await flush(20);
    expect(w.find('[data-testid="saved"]').exists()).toBe(true);
  });

  it('a blind label shows whether it matched the hidden suggestion, never "Confirmed"', async () => {
    signIn('reviewer');
    const saved = review({ suggestion_shown: false });
    fetch.on('POST', '/complaints/:id/reviews', () => ({ ...reviewed(saved), blind: true }));
    const w = await mountPage(blindRecord());
    expect(w.find('[data-testid="blind-notice"]').exists()).toBe(true);
    expect(w.find('input[value="approve"]').exists()).toBe(false);
    await w.find('input[value="blind_label"]').setValue(true);
    await flush();
    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'Road Infrastructure');
    await flush();
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    lastIn('send-decision')!.click();
    await flush(30);
    expect(fetch.requests('POST', `/complaints/${ID}/reviews`)[0].body).toEqual({ decision: 'blind_label', final_category: 'Road Infrastructure' });
    expect(w.find('[data-testid="saved"]').text()).toContain('Label saved');
    expect(w.find('[data-testid="blind-outcome"]').text()).toBe("Your label matched the model's suggestion.");
    expect(w.find('[data-testid="saved"]').text()).toContain('Blind label (matched the model)');
    expect(w.find('[data-testid="review-label"]').text()).toBe('Blind label (matched the model)');
  });

  it('"Assign to blind labelling" is the super administrator\'s, before the first review, with a prediction, and asks first', async () => {
    signIn('reviewer');
    let w = await mountPage(record());
    expect(w.find('[data-testid="open-assign-blind"]').exists()).toBe(false);

    signIn('superadmin');
    w = await mountPage(reviewed());
    expect(w.find('[data-testid="open-assign-blind"]').exists()).toBe(false);
    w = await mountPage(record({}, null));
    expect(w.find('[data-testid="open-assign-blind"]').exists()).toBe(false);
    w = await mountPage(blindRecord());
    expect(w.find('[data-testid="open-assign-blind"]').exists()).toBe(false);

    fetch.on('POST', '/complaints/:id/blind', blindRecord());
    w = await mountPage(record());
    await w.find('[data-testid="open-assign-blind"]').trigger('click');
    await flush(20);
    expect(fetch.requests('POST', `/complaints/${ID}/blind`)).toHaveLength(0);
    lastIn('send-assign-blind')!.click();
    await flush(30);
    expect(fetch.requests('POST', `/complaints/${ID}/blind`)).toHaveLength(1);
    expect(w.find('[data-testid="blind-chip"]').exists()).toBe(true);
  });

  it('the super administrator can reveal a hidden suggestion but is never offered a decision (reviewers and department admins decide)', async () => {
    signIn('superadmin');
    fetch.on('GET', '/complaints/:id', (call: { query?: Record<string, unknown> }) => (call.query?.reveal ? record({ blind: true }) : blindRecord()));
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.find('[data-testid="admin-readonly"]').exists()).toBe(true);
    expect(w.find('input[value="blind_label"]').exists()).toBe(false);
    await w.find('[data-testid="reveal"]').trigger('click');
    await flush(30);
    expect(fetch.requests('GET', `/complaints/${ID}`).some((c) => c.query?.reveal === 1)).toBe(true);
    expect(w.text()).toContain('Road Infrastructure');
    expect(w.find('input[value="approve"]').exists()).toBe(false);
    expect(w.find('[data-testid="send-decision"]').exists()).toBe(false);
  });

  it('label quality and exclusion: super administrator controls only; exclusion needs a reason and warns it cannot be undone', async () => {
    signIn('reviewer');
    let w = await mountPage(reviewed(review({ label_quality: 'double_review' })));
    expect(w.find('[data-testid="label-quality-chip"]').text()).toBe('Double review');
    expect(w.find(`[data-testid="label-quality-${REVIEW_ID}"]`).exists()).toBe(false);
    expect(w.find(`[data-testid="open-exclude-${REVIEW_ID}"]`).exists()).toBe(false);

    signIn('superadmin');
    fetch.on('POST', `/reviews/${REVIEW_ID}/exclusion`, review({ excluded: true, exclusion_reason: 'spam' }));
    w = await mountPage(reviewed());
    expect(w.find(`[data-testid="label-quality-${REVIEW_ID}"]`).exists()).toBe(true);
    await w.find(`[data-testid="open-exclude-${REVIEW_ID}"]`).trigger('click');
    await flush(20);
    expect(lastIn('exclude-warning')?.textContent).toContain('Exclusion cannot be undone.');
    const sendExclude = () => lastIn('send-exclude') as HTMLButtonElement;
    expect(sendExclude().disabled).toBe(true);
    const reason = lastIn('exclude-reason')!.querySelector('textarea')!;
    reason.value = '   ';
    reason.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(sendExclude().disabled).toBe(true);
    reason.value = 'spam';
    reason.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    sendExclude().click();
    await flush(30);
    expect(fetch.requests('POST', `/reviews/${REVIEW_ID}/exclusion`)[0].body).toEqual({ reason: 'spam' });
    expect(w.find('[data-testid="excluded-chip"]').text()).toBe('Excluded: spam');
  });

  it('setting the label quality sends PATCH with the chosen value', async () => {
    signIn('superadmin');
    fetch.on('PATCH', `/reviews/${REVIEW_ID}/label-quality`, review({ label_quality: 'adjudicated' }));
    const w = await mountPage(reviewed());
    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'adjudicated');
    await flush(30);
    expect(fetch.requests('PATCH', `/reviews/${REVIEW_ID}/label-quality`)[0].body).toEqual({ label_quality: 'adjudicated' });
    expect(w.find('[data-testid="label-quality-chip"]').text()).toBe('Adjudicated');
  });
});

describe('T15 admin Datasets tab', () => {
  let fetch: FetchStub;
  const version = {
    version_id: 'v001', version_number: 1, created_at_utc: '2026-10-10T01:02:03+00:00', description: 'first', record_count: 3, duplicate_groups: 2,
    criteria: { min_label_quality: 'double_review', blind_only: true, decisions: ['confirmed', 'corrected'], excluded_records: 'omitted', near_duplicate_jaccard: 0.8 },
    sha256: 'f'.repeat(64),
  };
  beforeEach(() => {
    signIn('superadmin');
    fetch = new FetchStub().install().on('GET', '/datasets', [version]);
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('validates the sample size (1-500) and reports how many were assigned', async () => {
    fetch.on('POST', '/blind-assignments/sample', { requested: 3, assigned: 2, complaint_ids: ['x', 'y'] });
    const w = await mountSuspended(DatasetsPanel);
    await flush(20);
    const input = w.find('[data-testid="sample-count"] input');
    const button = () => w.find('[data-testid="sample-submit"]').element as HTMLButtonElement;
    for (const bad of ['0', '501', '2.5', '']) {
      await input.setValue(bad);
      await flush();
      expect(button().disabled).toBe(true);
    }
    expect(w.text()).toContain('Enter a whole number from 1 to 500.');
    await input.setValue('3');
    await flush();
    expect(button().disabled).toBe(false);
    await w.find('[data-testid="sample-submit"]').trigger('click');
    await flush(20);
    expect(fetch.requests('POST', '/blind-assignments/sample')[0].body).toEqual({ count: 3 });
    expect(w.find('[data-testid="sample-result"]').text()).toBe('Assigned 2 of 3 requested.');
  });

  it('sends the chosen export criteria and shows the manifest summary; the versions table renders', async () => {
    fetch.on('POST', '/datasets', {
      version_id: 'v002', created_at_utc: '2026-10-10T01:02:03+00:00', description: 'blind set', criteria: version.criteria, file: 'x', sha256: 'e'.repeat(64),
      records: 4, referred_not_exported: 1, by_category: { 'Road Infrastructure': 4 }, by_decision: { confirmed: 3, corrected: 1 }, override_rows: 1,
      blind_rows: 4, duplicate_groups: 3, rows_in_duplicate_groups: 2, model_versions: ['linear_svm@2026-09-20T22:50:32+00:00'], note: 'n',
    });
    const w = await mountSuspended(DatasetsPanel);
    await flush(20);
    expect(w.find('[data-testid="version-v001"]').text()).toContain('first');
    expect(w.find('[data-testid="version-v001"]').text()).toContain('Double review, blind only');
    expect(w.find('[data-testid="version-v001"]').text()).toContain('f'.repeat(12));
    expect(w.text()).toContain('Exports contain raw complaint text. Split any future training by duplicate_group.');
    await w.find('[data-testid="export-description"] input').setValue('blind set');
    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'double_review');
    await w.find('[data-testid="export-blind-only"] input').setValue(true);
    await flush();
    await w.find('[data-testid="export-submit"]').trigger('click');
    await flush(30);
    expect(fetch.requests('POST', '/datasets')[0].body).toEqual({ description: 'blind set', min_label_quality: 'double_review', blind_only: true });
    expect(w.find('[data-testid="summary-records"]').text()).toBe('4');
    expect(w.find('[data-testid="export-summary"]').text()).toContain('Road Infrastructure: 4');
  });

  it('downloads through the API with the bearer token, and shows the 409 when the file changed', async () => {
    fetch.on('GET', '/datasets/v001/file', () => new Blob(['a,b\n']));
    const w = await mountSuspended(DatasetsPanel);
    await flush(20);
    await w.find('[data-testid="download-v001"]').trigger('click');
    await flush(20);
    const call = fetch.requests('GET', '/datasets/v001/file')[0];
    expect(call.headers.Authorization).toBe('Bearer token-superadmin');
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');

    // regression: a real download failure carries its JSON body as a Blob; the backend's message must be shown
    fetch.on('GET', '/datasets/v001/file', () => {
      throw blobHttpError(409, JSON.stringify({ statusCode: 409, message: 'export file is missing or was modified', error: 'Conflict' }));
    });
    await w.find('[data-testid="download-v001"]').trigger('click');
    await flush(30);
    expect(w.text()).toContain('export file is missing or was modified');
    expect(w.text()).not.toContain('Request failed (HTTP 409)');
  });

  it('a JSON (non-Blob) error on other admin calls is still shown as before', async () => {
    fetch.on('POST', '/blind-assignments/sample', () => { throw httpError(403, 'role reviewer is not allowed here; allowed: superadmin', 'Forbidden'); });
    const w = await mountSuspended(DatasetsPanel);
    await flush(20);
    await w.find('[data-testid="sample-submit"]').trigger('click');
    await flush(20);
    expect(w.text()).toContain('role reviewer is not allowed here; allowed: superadmin');
  });
});

describe('T16 history chips', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the label quality, an Excluded chip, and blind labels as such', async () => {
    signIn('reviewer');
    const excluded = review({ excluded: true, exclusion_reason: 'test data', label_quality: 'adjudicated' });
    const blind = review({ review_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', suggestion_shown: false, decision: 'corrected', final_category: 'Water & Sewer' });
    new FetchStub().install().on('GET', '/complaints', [
      reviewed(excluded),
      { ...reviewed(blind), complaint: { ...record().complaint, complaint_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' } },
    ]);
    const w = await mountSuspended(HistoryPage);
    await flush(30);
    const qualities = w.findAll('[data-testid="history-label-quality"]').map((c) => c.text());
    expect(qualities).toEqual(['Adjudicated', 'Single review']);
    expect(w.findAll('[data-testid="history-excluded"]')).toHaveLength(1);
    expect(w.findAll('[data-testid="history-decision"]').map((c) => c.text())).toEqual(['Approved', 'Blind label (differed from the model)']);
  });
});
