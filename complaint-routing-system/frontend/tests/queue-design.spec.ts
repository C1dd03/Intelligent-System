/**
 * T25 the review queue in History's look. "behaviour" was written first and passed against the page before the change
 * (a failed load, Refresh on both tabs, the headings, the empty tabs, a search that never looks at the suggestion);
 * "design" covers the subtitle, the toolbar, the placeholder rows, the four columns, the status badges, no meter, the
 * empty panels and the source. The API is mocked (FetchStub); nothing reaches the backend.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import QueuePage from '~/pages/review/index.vue';
import type { ComplaintRecord, ReviewRecord } from '~/types';
import { formatLatLng } from '~/utils/location';
import { FetchStub, flush, httpError, record, signIn } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;
const withId = (rec: ComplaintRecord, n: number): ComplaintRecord => ({ ...rec, complaint: { ...rec.complaint, complaint_id: uuid(n) } });
type Wrapper = VueWrapper;
const refresh = (w: Wrapper) => w.findAll('button').find((b) => b.text().includes('Refresh'))!.trigger('click');
const listCalls = (fetch: FetchStub) => fetch.requests('GET', '/complaints').map((c) => c.query);
const setSearch = async (w: Wrapper, value: string) => {
  await w.find('[data-testid="queue-filter"] input').setValue(value);
  await flush();
};

describe('T25 queue: behaviour', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a failed load shows the backend\'s message, and no table, no count and no empty panel', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', () => { throw httpError(503, 'The database is not reachable.', 'Service Unavailable'); });
    const w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[role="alert"]').text()).toContain('The database is not reachable.');
    expect(w.find('table').exists()).toBe(false);
    expect(w.find('[data-testid="queue-count"]').exists()).toBe(false);
    expect(w.find('[data-testid="queue-empty"]').exists()).toBe(false);
  });

  it('Refresh sends exactly one more request, for the current tab, on both tabs', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', [record()]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    expect(listCalls(fetch)).toEqual([{ status: 'pending', limit: 100 }]);
    await refresh(w);
    await flush(20);
    expect(listCalls(fetch)).toEqual([{ status: 'pending', limit: 100 }, { status: 'pending', limit: 100 }]);

    await w.find('[data-testid="tab-rejected"]').trigger('click');
    await flush(20);
    expect(listCalls(fetch)).toHaveLength(3);
    await refresh(w);
    await flush(20);
    expect(listCalls(fetch).slice(2)).toEqual([{ status: 'rejected', limit: 100 }, { status: 'rejected', limit: 100 }]);
  });

  it.each([
    ['roadsAdmin', 'Office queue'],
    ['superadmin', 'Complaints'],
  ] as const)('the heading for %s is "%s"', async (role, title) => {
    signIn(role);
    fetch.on('GET', '/complaints', [record()]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.findAll('h1').map((h) => h.text())).toEqual([title]);
  });

  it('an empty tab says so, on both tabs', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', []);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="queue-empty"]').text()).toContain('Nothing is waiting for a decision.');
    await w.find('[data-testid="tab-rejected"]').trigger('click');
    await flush(20);
    expect(w.find('[data-testid="queue-empty"]').text()).toContain('No complaints have been rejected.');
    expect(w.find('[data-testid="queue-empty"]').text()).not.toContain('Nothing is waiting');
  });

  it('the search never looks at the suggestion: a row whose only match is its suggested category is not found', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', [withId(record(), 1)]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find(`[data-testid="queue-row-${uuid(1)}"]`).text()).toContain('Road Infrastructure');
    await setSearch(w, 'pothole');
    expect(w.findAll('.queue-row')).toHaveLength(1);
    await setSearch(w, 'infrastructure');
    expect(w.findAll('.queue-row')).toHaveLength(0);
    expect(w.find('[data-testid="queue-no-match"]').exists()).toBe(true);
  });
});

describe('T25 queue: design', () => {
  const OLD_CAPTION = "Newest first. The suggestion is the model's; the decision is the office's.";
  const TAIL = ", newest first. The suggestion is the model's; the decision is the office's.";
  const review = (overrides: Record<string, unknown>): ReviewRecord => ({
    review_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', complaint_id: uuid(1), prediction_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decision: 'forwarded',
    final_category: null, final_department: 'Public Works Department', category_changed: false, department_changed: false, override: false,
    reviewer_id: '22222222-2222-4222-8222-222222222222', reviewed_at_utc: '2026-10-10T08:00:00.000Z', correction_note: null, suggestion_shown: true,
    label_quality: 'single_review', excluded: false, exclusion_reason: null, created_at_utc: '2026-10-10T08:00:00.000Z', ...overrides,
  } as ReviewRecord);
  const decided = (decision: string, status = 'pending'): ComplaintRecord => record({ latest_review: review({ decision }), reviews: [review({ decision })], status });
  const placed = (label: string | null) => ({ latitude: 40.7, longitude: -74, source: 'map_pin', accuracy_m: null, label });
  const located = (location: ReturnType<typeof placed> | null): ComplaintRecord => record({ complaint: { ...record().complaint, location } });
  const rowOf = (w: Wrapper, n: number) => w.find(`[data-testid="queue-row-${uuid(n)}"]`);
  let fetch: FetchStub;
  beforeEach(() => {
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['sanitation', `Complaints for Sanitation Department${TAIL}`, true],
    ['roadsAdmin', `Complaints for Public Works Department${TAIL}`, true],
    ['superadmin', `Complaints for every office${TAIL}`, false],
    ['reviewer', `Complaints for every office${TAIL}`, false],
  ] as const)('the subtitle for %s says whose complaints these are; the old caption is gone', async (role, text, scoped) => {
    signIn(role);
    fetch.on('GET', '/complaints', [record()]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.findAll('.queue-lead').map((p) => p.text())).toEqual([text]);
    expect(w.find('[data-testid="queue-scope"]').exists()).toBe(scoped);
    if (scoped) expect(w.find('[data-testid="queue-scope"]').text()).toBe(text);
    expect(w.text()).not.toContain(OLD_CAPTION);
  });

  it('the toolbar shows only while the tab has rows: not for an empty tab, not for a failed load', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', []);
    let w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[data-testid="queue-empty"]').exists()).toBe(true);
    expect(w.find('.queue-toolbar').exists()).toBe(false);
    expect(w.find('[data-testid="queue-count"]').exists()).toBe(false);

    fetch.on('GET', '/complaints', () => { throw httpError(500, 'Something went wrong on the server.', 'Internal Server Error'); });
    w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.find('[role="alert"]').exists()).toBe(true);
    expect(w.find('.queue-toolbar').exists()).toBe(false);
    expect(w.find('[data-testid="queue-filter"]').exists()).toBe(false);

    fetch.on('GET', '/complaints', [record()]);
    w = await mountSuspended(QueuePage);
    await flush(20);
    const toolbar = w.find('.queue-toolbar');
    expect(toolbar.attributes('role')).toBe('group');
    expect(toolbar.attributes('aria-label')).toBe('Search the queue');
    expect(toolbar.find('[data-testid="queue-filter"]').exists()).toBe(true);
    expect(toolbar.find('[data-testid="queue-count"]').exists()).toBe(true);
  });

  it('the count is highlighted while a search is typed, and Clear search empties it without a request', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', [withId(record(), 1), withId(record(), 2), withId(record({ complaint: { ...record().complaint, raw_text: 'A blocked drain' } }), 3)]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const count = () => w.find('[data-testid="queue-count"]');
    expect(count().classes()).not.toContain('queue-count--filtered');
    expect(w.find('[data-testid="queue-clear"]').exists()).toBe(false);
    const before = fetch.calls.length;

    await setSearch(w, 'drain');
    expect(count().text()).toBe('1 of 3 shown');
    expect(count().classes()).toContain('queue-count--filtered');
    expect(w.find('[data-testid="queue-clear"]').text()).toBe('Clear search');

    await w.find('[data-testid="queue-clear"]').trigger('click');
    await flush();
    expect((w.find('[data-testid="queue-filter"] input').element as HTMLInputElement).value).toBe('');
    expect(count().text()).toBe('3 waiting for a decision');
    expect(count().classes()).not.toContain('queue-count--filtered');
    expect(w.find('[data-testid="queue-clear"]').exists()).toBe(false);
    expect(w.findAll('.queue-row')).toHaveLength(3);
    expect(fetch.calls.length).toBe(before);
  });

  it('placeholder rows and the Loading bar show while the first load is pending, and both go afterwards', async () => {
    signIn('roadsAdmin');
    let release: () => void = () => undefined;
    fetch.on('GET', '/complaints', () => new Promise((done) => { release = () => done([withId(record(), 1)]); }));
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const skeleton = w.find('.queue-skeleton');
    expect(skeleton.attributes('aria-hidden')).toBe('true');
    expect(skeleton.findAll('.queue-skeleton__row')).toHaveLength(6);
    expect(w.find('.v-progress-linear[aria-label="Loading"]').exists()).toBe(true);
    expect(w.find('table').exists()).toBe(false);
    expect(w.find('[data-testid="queue-empty"]').exists()).toBe(false);
    expect(w.find('.queue-toolbar').exists()).toBe(false);

    release();
    await flush(20);
    expect(w.find('.queue-skeleton').exists()).toBe(false);
    expect(w.find('.v-progress-linear[aria-label="Loading"]').exists()).toBe(false);
    expect(w.findAll('.queue-row')).toHaveLength(1);
  });

  it('four columns; the complaint cell holds "Submitted", the time, the short reference with the full one as title, and the location line', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', [withId(located(placed('Broadway, Manhattan')), 1), withId(located(placed(null)), 2), withId(located(null), 3)]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    expect(w.findAll('th').map((th) => th.text())).toEqual(['Complaint', 'Model suggestion', 'Office', 'Status']);
    const cell = rowOf(w, 1).find('td');
    expect(cell.text()).toContain('Submitted');
    expect(cell.find('time').attributes('datetime')).toBe(record().complaint.submitted_at_utc);
    expect(cell.find('[data-testid="queue-ref"]').text()).toBe(uuid(1).slice(0, 8));
    expect(cell.find('[data-testid="queue-ref"]').attributes('title')).toBe(uuid(1));
    expect(w.find(`[data-testid="queue-location-${uuid(1)}"]`).text()).toBe('Broadway, Manhattan');
    expect(w.find(`[data-testid="queue-location-${uuid(2)}"]`).text()).toBe(formatLatLng({ lat: 40.7, lng: -74 }));
    expect(w.find(`[data-testid="queue-location-${uuid(3)}"]`).text()).toBe('—');
    expect(rowOf(w, 1).findAll('td').map((td) => td.attributes('data-label'))).toEqual([undefined, 'Model suggestion', 'Office', 'Status']);
  });

  it('each status is a badge in its tone, with one icon per row and no chip anywhere', async () => {
    signIn('superadmin');
    const cases: Array<[string, string, ComplaintRecord]> = [
      ['Rejected', 'error', decided('rejected', 'reviewed')],
      ['Forwarded here', 'primary', decided('forwarded')],
      ['Referred', 'warning', decided('referred')],
      ['Needs manual review', 'warning', record({}, { needs_manual_review: true })],
      ['No prediction yet', 'secondary', record({}, null)],
      ['Awaiting decision', 'primary', record()],
    ];
    fetch.on('GET', '/complaints', cases.map(([, , r], i) => withId(r, i + 1)));
    const w = await mountSuspended(QueuePage);
    await flush(20);
    cases.forEach(([label, tone], i) => {
      const badge = rowOf(w, i + 1).find('[data-testid="queue-status"]');
      expect(badge.text()).toBe(label);
      expect(badge.classes()).toContain(`queue-status--${tone}`);
      expect(badge.find('.v-icon').attributes('aria-hidden')).toBe('true');
    });
    expect(w.findAll('.v-chip')).toHaveLength(0);
    expect(w.findAll('.queue-row').map((r) => r.findAll('.v-icon').length)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('the confidence is text only: no meter, no inline width', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', [withId(record(), 1)]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const row = rowOf(w, 1);
    const cell = row.find('td[data-label="Model suggestion"]');
    expect(cell.find('.queue-primary').text()).toBe('Road Infrastructure');
    expect(cell.find('.review-table__sub').text()).toBe('99.6 %');
    expect(row.findAll('[style]').filter((e) => /width/.test(e.attributes('style') ?? ''))).toHaveLength(0);
  });

  it('the empty and no-match panels: an aria-hidden icon, the sentence and the hint', async () => {
    signIn('roadsAdmin');
    fetch.on('GET', '/complaints', []);
    let w = await mountSuspended(QueuePage);
    await flush(20);
    let panel = w.find('[data-testid="queue-empty"]');
    expect(panel.find('.queue-empty__icon').attributes('aria-hidden')).toBe('true');
    expect(panel.find('.queue-empty__text').text()).toBe('Nothing is waiting for a decision.');
    expect(panel.find('.queue-empty__hint').text()).toBe('New complaints and those forwarded by another office appear here.');
    await w.find('[data-testid="tab-rejected"]').trigger('click');
    await flush(20);
    panel = w.find('[data-testid="queue-empty"]');
    expect(panel.find('.queue-empty__text').text()).toBe('No complaints have been rejected.');
    expect(panel.find('.queue-empty__hint').text()).toBe('Complaints rejected as not valid are listed here.');

    fetch.on('GET', '/complaints', [record()]);
    w = await mountSuspended(QueuePage);
    await flush(20);
    await setSearch(w, 'no complaint says this');
    const noMatch = w.find('[data-testid="queue-no-match"]');
    expect(noMatch.element.tagName).toBe('P');
    expect(noMatch.text()).toBe('No complaints match your search. Only the complaints listed on this tab are searched.');
    expect(noMatch.find('.queue-empty__icon').exists()).toBe(false);
    panel = w.find('.queue-empty');
    expect(panel.find('.queue-empty__icon').attributes('aria-hidden')).toBe('true');
    expect(panel.findAll('button')).toHaveLength(0);
  });

  it('the source has no chip and no History class name', () => {
    const source = readFileSync(join(resolve(__dirname, '..'), 'pages/review/index.vue'), 'utf8');
    expect(source).not.toContain('<v-chip');
    expect(source).not.toContain('history-');
  });
});
