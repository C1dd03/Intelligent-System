/**
 * T24 the History page's follow-up to its 25 November redesign. "behaviour" was written first and passed against
 * the page before the change (a failed load, a failed Refresh, the filters combined, one request); "improvements"
 * covers the search, the times and reference on each row, four columns, plain tags, one state at a time, the
 * 500-row note and the reviewer names for the super administrator. The API is mocked (FetchStub).
 */
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HistoryPage from '~/pages/history/index.vue';
import type { ComplaintRecord, ReviewRecord, UserView } from '~/types';
import { FetchStub, flush, httpError, record, signIn, USERS } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;
function review(overrides: Record<string, unknown> = {}): ReviewRecord {
  return {
    review_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', complaint_id: uuid(1), prediction_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decision: 'confirmed',
    final_category: 'Road Infrastructure', final_department: 'Public Works Department', category_changed: false, department_changed: false,
    override: false, reviewer_id: '22222222-2222-4222-8222-222222222222', reviewed_at_utc: '2026-10-10T08:00:00.000Z', correction_note: null,
    suggestion_shown: true, label_quality: 'single_review', excluded: false, exclusion_reason: null, created_at_utc: '2026-10-10T08:00:00.000Z',
    ...overrides,
  } as ReviewRecord;
}
const reviewed = (n: number, r: ReviewRecord = review(), complaint: Record<string, unknown> = {}): ComplaintRecord => {
  const rec = record({ reviews: [r], latest_review: r, status: 'reviewed' });
  return { ...rec, complaint: { ...rec.complaint, complaint_id: uuid(n), ...complaint } };
};
type Wrapper = VueWrapper;
const refresh = (w: Wrapper) => w.findAll('button').find((b) => b.text().includes('Refresh'))!.trigger('click');
const row = (n: number) => `[data-testid="history-row-${uuid(n)}"]`;
const shownIds = (w: Wrapper): string[] => w.findAll('.history-row').map((r) => String(r.attributes('data-testid')).replace('history-row-', ''));
const place = (label: string | null) => ({ latitude: 40.7, longitude: -74, source: 'map_pin', accuracy_m: null, label });
const account = (user_id: string, display_name: string): UserView => ({
  user_id, username: display_name.toLowerCase().replace(/\W+/g, '.'), display_name, role: 'department_admin', department_name: 'Public Works Department',
  is_active: true, has_password: true, created_at_utc: '2026-10-01T00:00:00.000Z',
});

describe('T24 History: behaviour', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    signIn('roadsAdmin');
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a failed first load shows the backend\'s message', async () => {
    fetch.on('GET', '/complaints', () => { throw httpError(503, 'The database is not reachable.', 'Service Unavailable'); });
    const w = await mountSuspended(HistoryPage);
    await flush(20);
    expect(w.find('[role="alert"]').text()).toContain('The database is not reachable.');
    expect(w.findAll('.history-row')).toHaveLength(0);
  });

  it('a failed Refresh keeps the rows and shows the message', async () => {
    let fail = false;
    fetch.on('GET', '/complaints', () => {
      if (fail) throw httpError(500, 'Something went wrong on the server.', 'Internal Server Error');
      return [reviewed(1), reviewed(2)];
    });
    const w = await mountSuspended(HistoryPage);
    await flush(20);
    expect(w.findAll('.history-row')).toHaveLength(2);
    fail = true;
    await refresh(w);
    await flush(20);
    expect(w.find('[role="alert"]').text()).toContain('Something went wrong on the server.');
    expect(w.findAll('.history-row')).toHaveLength(2);
  });

  it('there is no Override only filter, and the Override tag stays on its rows', async () => {
    fetch.on('GET', '/complaints', [
      reviewed(1),
      reviewed(2, review({ decision: 'corrected', override: true, final_category: 'Street Lighting & Signals' })),
      reviewed(3, review({ decision: 'corrected', final_category: 'Street Lighting & Signals' })),
      reviewed(4, review({ decision: 'rejected', override: true, final_category: null })),
    ]);
    const w = await mountSuspended(HistoryPage);
    await flush(20);
    expect(w.find('input[type="checkbox"]').exists()).toBe(false);
    expect(w.text()).not.toContain('Override only');
    const decision = (n: number) => w.find(`[data-testid="history-row-${uuid(n)}"] td[data-label="Decision"]`).text();
    expect(decision(2)).toContain('Override');
    expect(decision(4)).toContain('Override');
    expect(decision(1)).not.toContain('Override');
    expect(decision(3)).not.toContain('Override');

    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'corrected');
    await flush();
    expect(w.findAll('.history-row').map((r) => r.attributes('data-testid'))).toEqual([`history-row-${uuid(2)}`, `history-row-${uuid(3)}`]);
    expect(w.find('[data-testid="history-count"]').text()).toBe('2 of 4 shown');
  });

  it('an office account\'s History makes exactly one request: GET /complaints with status=reviewed and limit=500', async () => {
    fetch.on('GET', '/complaints', [reviewed(1)]);
    await mountSuspended(HistoryPage);
    await flush(20);
    expect(fetch.calls.map((c) => [c.method, c.path, c.query])).toEqual([['GET', '/complaints', { status: 'reviewed', limit: 500 }]]);
  });
});

describe('T24 History: improvements', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    signIn('roadsAdmin');
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  const mount = async (rows: ComplaintRecord[]) => {
    fetch.on('GET', '/complaints', rows);
    const w = await mountSuspended(HistoryPage);
    await flush(20);
    return w;
  };

  it('the search finds by words in any case, the full reference, the location label and the final category; it combines with the decision filter, sends no request, and Clear filters empties it', async () => {
    const w = await mount([
      reviewed(1, review(), { raw_text: 'A BLOCKED drain on Elm Street' }),
      reviewed(2, review({ decision: 'rejected', final_category: null }), { raw_text: 'Noisy party', location: place('Broadway, Manhattan') }),
      reviewed(3, review({ decision: 'corrected', final_category: 'Water & Sewer', final_department: 'Water Services Department' })),
      reviewed(4, review({ decision: 'rejected', final_category: null }), { raw_text: 'blocked drain again' }),
    ]);
    const requests = fetch.calls.length;
    const input = () => w.find('[data-testid="history-filter"] input');
    const search = async (value: string) => { await input().setValue(value); await flush(); };
    const count = () => w.find('[data-testid="history-count"]');

    await search('Blocked Drain');
    expect(shownIds(w)).toEqual([uuid(1), uuid(4)]);
    expect(count().text()).toBe('2 of 4 shown');
    expect(count().classes()).toContain('history-count--filtered');
    await search(`  ${uuid(3).toUpperCase()}  `);
    expect(shownIds(w)).toEqual([uuid(3)]);
    await search('broadway');
    expect(shownIds(w)).toEqual([uuid(2)]);
    await search('water & sewer');
    expect(shownIds(w)).toEqual([uuid(3)]);

    await search('blocked');
    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'rejected');
    await flush();
    expect(shownIds(w)).toEqual([uuid(4)]);
    expect(count().text()).toBe('1 of 4 shown');
    expect(fetch.calls.length).toBe(requests);

    await w.find('[data-testid="history-clear"]').trigger('click');
    await flush();
    expect((input().element as HTMLInputElement).value).toBe('');
    expect(shownIds(w)).toHaveLength(4);
    expect(count().text()).toBe('4 of 4 shown');
    expect(w.find('[data-testid="history-clear"]').exists()).toBe(false);
  });

  it('each row shows when it was submitted and decided, the short reference with the full one as title, and the location only when there is one', async () => {
    const long = 'Flatbush Avenue between Church Avenue and Linden Boulevard, Brooklyn, New York 11226';
    const w = await mount([
      reviewed(1, review({ reviewed_at_utc: '2026-10-11T09:30:00.000Z' }), { location: place('Broadway, Manhattan') }),
      reviewed(2, review(), { location: place(long) }),
      reviewed(3, review(), { location: place(null) }),
      reviewed(4),
    ]);
    const decided = w.find(`${row(1)} [data-testid="history-decided"]`);
    expect(decided.text()).toMatch(/^Decided \S/);
    expect(decided.find('time').attributes('datetime')).toBe('2026-10-11T09:30:00.000Z');
    const complaint = w.find(`${row(1)} td`);
    expect(complaint.text()).toContain('Submitted ');
    expect(complaint.find('time').attributes('datetime')).toBe('2026-09-27T11:59:00.000Z');
    const ref = w.find(`${row(1)} [data-testid="history-ref"]`);
    expect(ref.text()).toBe('00000001');
    expect(ref.attributes('title')).toBe(uuid(1));
    expect(w.find(`${row(1)} .history-place`).text()).toBe('Broadway, Manhattan');
    expect(w.find(`${row(2)} .history-place`).text()).toBe(`${long.slice(0, 60)}…`);
    expect(w.find(`${row(3)} .history-place`).exists()).toBe(false);
    expect(w.find(`${row(4)} .history-place`).exists()).toBe(false);
  });

  it('has four columns in order, with the reviewer inside the Decision cell', async () => {
    const w = await mount([reviewed(1)]);
    expect(w.findAll('thead th').map((th) => th.text())).toEqual(['Complaint', 'Model suggestion', 'Decision', 'Final']);
    expect(w.findAll(`${row(1)} td`)).toHaveLength(4);
    expect(w.find(`${row(1)} td[data-label="Decision"] .history-reviewer`).text()).toBe('22222222');
    expect(w.find(`${row(1)} td[data-label="Reviewer"]`).exists()).toBe(false);
  });

  it('the label quality is text, not a chip; no row holds a chip or more than two icons; Excluded stays, with its reason as title', async () => {
    const w = await mount([
      reviewed(1, review({ label_quality: 'double_review' })),
      reviewed(2, review({ decision: 'corrected', override: true, excluded: true, exclusion_reason: 'test data', final_category: 'Street Lighting & Signals' })),
      reviewed(3, review({ decision: 'referred', final_category: null }), { location: place('Broadway, Manhattan') }),
    ]);
    const quality = w.find(`${row(1)} [data-testid="history-label-quality"]`);
    expect(quality.text()).toBe('Double review');
    expect(quality.element.tagName).toBe('SPAN');
    expect(quality.element.closest('.v-chip')).toBeNull();
    for (const r of w.findAll('.history-row')) {
      expect(r.findAll('.v-chip')).toHaveLength(0);
      expect(r.findAll('.v-icon').length).toBeLessThanOrEqual(2);
    }
    const excluded = w.find(`${row(2)} [data-testid="history-excluded"]`);
    expect(excluded.text()).toBe('Excluded');
    expect(excluded.attributes('title')).toBe('test data');
    expect(w.find(`${row(2)} td[data-label="Decision"]`).text()).toContain('Override');
  });

  describe('one state at a time', () => {
    const absent = (w: Wrapper, ...selectors: string[]) => { for (const s of selectors) expect(w.find(s).exists(), s).toBe(false); };

    it('a failed first load shows the error alone', async () => {
      fetch.on('GET', '/complaints', () => { throw httpError(503, 'The database is not reachable.', 'Service Unavailable'); });
      const w = await mountSuspended(HistoryPage);
      await flush(20);
      expect(w.find('[role="alert"]').text()).toContain('The database is not reachable.');
      absent(w, '[data-testid="history-count"]', '[data-testid="history-filter"]', '[data-testid="history-empty"]', '[data-testid="history-none"]', 'table', '.history-skeleton', '[data-testid="history-limit-note"]');
    });

    it('no reviewed complaints at all: no toolbar, the explanation and a link to the queue', async () => {
      const w = await mount([]);
      const none = w.find('[data-testid="history-none"]');
      expect(none.text()).toContain('No reviewed complaints yet.');
      expect(none.text()).toContain('Complaints appear here after an office approves or rejects them.');
      expect(none.find('a').text()).toBe('Open the queue');
      expect(none.find('a').attributes('href')).toBe('/review');
      absent(w, '.history-toolbar', '[data-testid="history-count"]', '[data-testid="history-empty"]', 'table', '[role="alert"]');
    });

    it('for the super administrator the link names Complaints', async () => {
      signIn('superadmin');
      fetch.on('GET', '/users', []);
      const w = await mount([]);
      expect(w.find('[data-testid="history-none"] a').text()).toBe('Open Complaints');
      expect(w.find('[data-testid="history-none"] a').attributes('href')).toBe('/review');
    });

    it('filters that match nothing say so in two sentences, and keep the toolbar', async () => {
      const w = await mount([reviewed(1)]);
      await w.find('[data-testid="history-filter"] input').setValue('no complaint says this');
      await flush();
      const empty = w.find('[data-testid="history-empty"]');
      expect(empty.text()).toContain('No reviewed complaints match.');
      expect(empty.text()).toContain('Change the search or clear the filters.');
      expect(w.find('[data-testid="history-clear"]').exists()).toBe(true);
      absent(w, '[data-testid="history-none"]', 'table');
    });
  });

  it('notes the limit at exactly 500 rows, not at 499', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => reviewed(i + 1));
    let w = await mount(many(499));
    expect(w.find('[data-testid="history-limit-note"]').exists()).toBe(false);
    w.unmount();
    w = await mount(many(500));
    expect(w.find('[data-testid="history-limit-note"]').text()).toBe('Only the 500 most recently submitted are listed. Older reviewed complaints are not shown here.');
    expect(w.text()).not.toContain('Showing the 500 most recent reviewed complaints.');
  }, 60_000);

  describe('reviewer names', () => {
    const OTHER = '99999999-9999-4999-8999-999999999999';
    const rows = () => [reviewed(1), reviewed(2, review({ reviewer_id: USERS.superadmin.user_id })), reviewed(3, review({ reviewer_id: OTHER }))];
    const reviewer = (w: Wrapper, n: number) => w.find(`${row(n)} .history-reviewer`);

    it('the super administrator\'s load asks for the accounts once and shows their names; the full id stays the title', async () => {
      signIn('superadmin');
      fetch.on('GET', '/users', [account('22222222-2222-4222-8222-222222222222', 'Rev One'), account(USERS.superadmin.user_id, 'Super One')]);
      const w = await mount(rows());
      expect(fetch.requests('GET', '/users')).toHaveLength(1);
      expect(reviewer(w, 1).text()).toBe('Rev One');
      expect(reviewer(w, 1).attributes('title')).toBe('22222222-2222-4222-8222-222222222222');
      expect(reviewer(w, 2).text()).toBe('You');
      expect(reviewer(w, 3).text()).toBe('99999999');
      await refresh(w);
      await flush(20);
      expect(fetch.requests('GET', '/users')).toHaveLength(2);
      expect(fetch.requests('GET', '/complaints')).toHaveLength(2);
    });

    it('when the accounts cannot be listed, the short ids stay and no error is shown', async () => {
      signIn('superadmin');
      fetch.on('GET', '/users', () => { throw httpError(500, 'Internal server error', 'Internal Server Error'); });
      const w = await mount(rows());
      expect(reviewer(w, 1).text()).toBe('22222222');
      expect(reviewer(w, 3).text()).toBe('99999999');
      expect(w.find('[role="alert"]').exists()).toBe(false);
      expect(w.findAll('.history-row')).toHaveLength(3);
    });

    it('an office account makes no accounts request', async () => {
      const w = await mount(rows());
      expect(fetch.requests('GET', '/users')).toHaveLength(0);
      expect(reviewer(w, 1).text()).toBe('22222222');
    });
  });
});
