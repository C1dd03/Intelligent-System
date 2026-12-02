/**
 * T21 the review module: the behaviour its redesign must keep (opening rows,
 * withheld suggestions, status labels, History filters, retry, a failed save)
 * and the design (headings, links in rows, the filter, stale answers, the
 * decision form, reviews in full, focus, the back link, theme colours only).
 * The API is mocked (FetchStub); Leaflet is faked; nothing reaches the backend.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DecisionForm from '~/components/review/DecisionForm.vue';
import ReviewHistoryList from '~/components/review/ReviewHistoryList.vue';
import SuggestionPanel from '~/components/review/SuggestionPanel.vue';
import HistoryPage from '~/pages/history/index.vue';
import QueuePage from '~/pages/review/index.vue';
import ReviewPage from '~/pages/review/[id].vue';
import type { ComplaintRecord, ReviewRecord } from '~/types';
import { CATEGORIES, DEPARTMENTS, FetchStub, flush, httpError, prediction, record, signIn } from './helpers';

vi.mock('leaflet', async () => (await import('./leaflet-fake')).leafletModule());

const { navigateToMock } = vi.hoisted(() => ({ navigateToMock: vi.fn((target: unknown) => target) }));
mockNuxtImport('navigateTo', () => navigateToMock);

const ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const uuid = (n: number): string => `${String(n).padStart(8, '0')}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;

function review(overrides: Record<string, unknown> = {}): ReviewRecord {
  return {
    review_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', complaint_id: ID, prediction_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decision: 'confirmed',
    final_category: 'Road Infrastructure', final_department: 'Public Works Department', category_changed: false, department_changed: false,
    override: false, reviewer_id: '22222222-2222-4222-8222-222222222222', reviewed_at_utc: '2026-10-10T08:00:00.000Z', correction_note: null,
    suggestion_shown: true, label_quality: 'single_review', excluded: false, exclusion_reason: null, created_at_utc: '2026-10-10T08:00:00.000Z',
    ...overrides,
  } as ReviewRecord;
}
const withId = (rec: ComplaintRecord, id: string): ComplaintRecord => ({ ...rec, complaint: { ...rec.complaint, complaint_id: id } });
const reviewed = (r = review(), id = ID): ComplaintRecord => withId(record({ reviews: [r], latest_review: r, status: 'reviewed' }), id);
const withheldRecord = (id = ID): ComplaintRecord => withId(record({ blind: true, prediction_withheld: true, predictions: [] }, null), id);
const row = (id: string) => `[data-testid="queue-row-${id}"]`;

describe('T21 review module: behaviour', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    navigateToMock.mockClear();
    fetch = new FetchStub().install().on('GET', '/categories', CATEGORIES).on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('clicking a queue row opens the complaint, once', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', [record()]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    await w.find(row(ID)).trigger('click');
    expect(navigateToMock).toHaveBeenCalledTimes(1);
    expect(navigateToMock).toHaveBeenCalledWith(`/review/${ID}`);
  });

  it('clicking a History row opens the complaint, once', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', [reviewed()]);
    const w = await mountSuspended(HistoryPage);
    await flush(20);
    await w.find('.history-row').trigger('click');
    expect(navigateToMock).toHaveBeenCalledTimes(1);
    expect(navigateToMock).toHaveBeenCalledWith(`/review/${ID}?from=history`);
  });

  it('a withheld row shows "Hidden (blind labelling)", no category and no confidence', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', [withheldRecord()]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const text = w.find(row(ID)).text();
    expect(text).toContain('Hidden (blind labelling)');
    expect(text).not.toContain('Road Infrastructure');
    expect(text).not.toContain('%');
  });

  it('each queue status appears for the right record', async () => {
    signIn('superadmin');
    const cases: Array<[string, ComplaintRecord]> = [
      ['Rejected', record({ latest_review: review({ decision: 'rejected' }), reviews: [review({ decision: 'rejected' })], status: 'reviewed' })],
      ['Forwarded here', record({ latest_review: review({ decision: 'forwarded' }), reviews: [review({ decision: 'forwarded' })] })],
      ['Referred', record({ latest_review: review({ decision: 'referred' }), reviews: [review({ decision: 'referred' })] })],
      ['Needs manual review', record({}, { needs_manual_review: true })],
      ['No prediction yet', record({}, null)],
      ['Awaiting decision', record()],
    ];
    fetch.on('GET', '/complaints', cases.map(([, r], i) => withId(r, uuid(i))));
    const w = await mountSuspended(QueuePage);
    await flush(20);
    cases.forEach(([label], i) => expect(w.find(row(uuid(i))).text()).toContain(label));
  });

  it('History\'s decision filter narrows the rows and updates the count', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', [
      reviewed(review(), uuid(1)),
      reviewed(review({ decision: 'rejected' }), uuid(2)),
      reviewed(review({ decision: 'corrected', override: true }), uuid(3)),
    ]);
    const w = await mountSuspended(HistoryPage);
    await flush(20);
    expect(w.findAll('.history-row')).toHaveLength(3);
    expect(w.text()).toContain('3 of 3 shown');

    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'rejected');
    await flush();
    expect(w.findAll('.history-row')).toHaveLength(1);
    expect(w.text()).toContain('1 of 3 shown');

    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'all');
    await flush();
    expect(w.findAll('.history-row')).toHaveLength(3);
    expect(w.text()).toContain('3 of 3 shown');
  });

  it('Retry classification: success shows the suggestion; 503 and 502 show their exact messages', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints/:id', record({}, null));
    let answer: () => unknown = () => { throw httpError(503, 'ML service unreachable', 'Service Unavailable'); };
    fetch.on('POST', '/complaints/:id/prediction', () => answer());
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);

    await w.find('[data-testid="retry"]').trigger('click');
    await flush(20);
    expect(w.text()).toContain('The classification service is unavailable. The complaint is saved; try again later.');

    answer = () => { throw httpError(502, 'consistency check failed', 'Bad Gateway'); };
    await w.find('[data-testid="retry"]').trigger('click');
    await flush(20);
    expect(w.text()).toContain("The classification service's answer failed the consistency checks. The complaint is saved; try again later.");

    answer = () => record();
    await w.find('[data-testid="retry"]').trigger('click');
    await flush(20);
    expect(w.find('[data-testid="suggested-category"]').text()).toBe('Road Infrastructure');
    expect(w.find('[data-testid="retry"]').exists()).toBe(false);
  });

  it('a failed save shows the backend\'s message and leaves the form usable', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints/:id', record());
    fetch.on('POST', '/complaints/:id/reviews', () => { throw httpError(400, 'final_category must be one of the office categories', 'Bad Request'); });
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    await w.find('input[value="approve"]').setValue(true);
    await flush();
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    ([...document.body.querySelectorAll('[data-testid="send-decision"]')].pop() as HTMLElement).click();
    await flush(30);
    expect(w.text()).toContain('final_category must be one of the office categories');
    expect(w.find('[data-testid="saved"]').exists()).toBe(false);
    expect((w.find('[data-testid="open-confirm"]').element as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('T21 review module: design', () => {
  const ROOT = resolve(__dirname, '..');
  const ROADS = 'Public Works Department';
  const lastIn = (testid: string) => [...document.body.querySelectorAll(`[data-testid="${testid}"]`)].pop() as HTMLElement;
  const texts = (nodes: Array<{ text(): string }>): string[] => nodes.map((n) => n.text());
  const setFilter = async (w: Awaited<ReturnType<typeof mountSuspended>>, value: string) => {
    await w.find('[data-testid="queue-filter"] input').setValue(value);
    await flush();
  };
  let fetch: FetchStub;
  beforeEach(() => {
    navigateToMock.mockClear();
    fetch = new FetchStub().install().on('GET', '/categories', CATEGORIES).on('GET', '/departments', DEPARTMENTS);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('has one h1 on each page and real h2 headings on the complaint screen', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', [record()]);
    fetch.on('GET', '/complaints/:id', record());
    for (const page of [QueuePage, HistoryPage]) {
      const w = await mountSuspended(page);
      await flush(20);
      expect(w.findAll('h1')).toHaveLength(1);
    }
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}` });
    await flush(30);
    expect(w.findAll('h1')).toHaveLength(1);
    expect(texts(w.findAll('h2'))).toEqual(['Complaint', 'Location', 'Model suggestion (not yet routed)', 'Your decision', 'Reviews (0)']);
  });

  it('queue and History rows hold a real link; one click on it does not also run the row; the row is not a tab stop', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', [record({ latest_review: review(), reviews: [review()] })]);
    const cases = [
      { page: QueuePage, row: row(ID), href: `/review/${ID}` },
      { page: HistoryPage, row: `[data-testid="history-row-${ID}"]`, href: `/review/${ID}?from=history` },
    ];
    for (const { page, row: selector, href } of cases) {
      const w = await mountSuspended(page);
      await flush(20);
      expect(w.find(selector).attributes('tabindex')).toBeUndefined();
      const links = w.find(selector).findAll('a');
      expect(links).toHaveLength(1);
      expect(links[0].attributes('href')).toBe(href);
      await links[0].trigger('click');
      await flush();
      expect(navigateToMock).not.toHaveBeenCalled();
    }
  });

  it('the filter finds by words and by the full reference, updates the count, says when nothing matches, and sends no request', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', [
      withId(record({ complaint: { ...record().complaint, raw_text: 'A BLOCKED drain on Elm Street' } }), uuid(1)),
      withId(record({ complaint: { ...record().complaint, raw_text: 'Noisy party', location: { latitude: 40.7, longitude: -74, source: 'map_pin', accuracy_m: null, label: 'Broadway, Manhattan' } } }), uuid(2)),
      withId(record(), uuid(3)),
    ]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const before = fetch.calls.length;
    const rows = () => w.findAll('.queue-row');
    const count = () => w.find('[data-testid="queue-count"]').text();
    expect(count()).toBe('3 waiting for a decision');

    await setFilter(w, 'blocked');
    expect(rows()).toHaveLength(1);
    expect(count()).toBe('1 of 3 shown');
    await setFilter(w, uuid(2).toUpperCase());
    expect(w.find(row(uuid(2))).exists()).toBe(true);
    expect(rows()).toHaveLength(1);
    await setFilter(w, 'manhattan');
    expect(w.find(row(uuid(2))).exists()).toBe(true);
    await setFilter(w, 'nothing like this');
    expect(rows()).toHaveLength(0);
    expect(w.find('[data-testid="queue-no-match"]').text()).toBe('No complaints match your search. Only the complaints listed on this tab are searched.');
    expect(count()).toBe('0 of 3 shown');
    expect(fetch.calls.length).toBe(before);
  });

  it('says so at exactly 100 rows, and not at 99', async () => {
    signIn('reviewer');
    const many = (n: number) => Array.from({ length: n }, (_, i) => withId(record(), uuid(i)));
    fetch.on('GET', '/complaints', many(99));
    let w = await mountSuspended(QueuePage);
    await flush(30);
    expect(w.find('[data-testid="queue-limit-note"]').exists()).toBe(false);
    expect(w.find('[data-testid="queue-count"]').text()).toBe('99 waiting for a decision');

    fetch.on('GET', '/complaints', many(100));
    w = await mountSuspended(QueuePage);
    await flush(30);
    expect(w.find('[data-testid="queue-limit-note"]').text()).toBe('Only the newest 100 are listed. Older complaints are not shown here.');
  });

  it('a slow first answer does not replace the second tab\'s rows, and the old rows go as soon as the tab changes', async () => {
    signIn('reviewer');
    const pending = withId(record(), uuid(1));
    const rejected = withId(record({ latest_review: review({ decision: 'rejected' }), reviews: [review({ decision: 'rejected' })], status: 'reviewed' }), uuid(2));
    const release: Record<string, () => void> = {};
    fetch.on('GET', '/complaints', (call: { query?: Record<string, unknown> }) => new Promise((done) => {
      const status = String(call.query?.status);
      release[status] = () => done(status === 'pending' ? [pending] : [rejected]);
    }));

    // the old rows are gone while the new tab loads
    const w = await mountSuspended(QueuePage);
    await flush();
    release.pending();
    await flush(20);
    expect(w.find(row(uuid(1))).exists()).toBe(true);
    await w.find('[data-testid="tab-rejected"]').trigger('click');
    await flush(20);
    expect(w.find(row(uuid(1))).exists()).toBe(false);
    expect(w.find('table').exists()).toBe(false);
    expect(w.find('.v-progress-linear[aria-label="Loading"]').exists()).toBe(true);
    release.rejected();
    await flush(20);
    expect(w.find(row(uuid(2))).exists()).toBe(true);

    // back to the first tab, whose answer is held, then the other tab: the held answer arrives last and is dropped
    await w.find('[data-testid="tab-pending"]').trigger('click');
    await flush(20);
    const slowPending = release.pending;
    await w.find('[data-testid="tab-rejected"]').trigger('click');
    await flush(20);
    release.rejected();
    await flush(20);
    slowPending();
    await flush(20);
    expect(w.find(row(uuid(2))).exists()).toBe(true);
    expect(w.find(row(uuid(1))).exists()).toBe(false);
  });

  describe('the decision form', () => {
    const mountForm = () => mountSuspended(DecisionForm, {
      props: { prediction: prediction(), withheld: false, categories: CATEGORIES, departments: DEPARTMENTS.map((d) => d.name), office: ROADS, currentOffice: ROADS },
    });

    it('before a choice: no note, "Save decision" disabled, and the help says why', async () => {
      const w = await mountForm();
      expect(w.find('textarea').exists()).toBe(false);
      expect(w.find('[data-testid="open-confirm"]').text()).toBe('Save decision');
      expect((w.find('[data-testid="open-confirm"]').element as HTMLButtonElement).disabled).toBe(true);
      expect(w.find('[data-testid="decision-help"]').text()).toBe('Choose what should happen to continue.');

      await w.find('input[value="forwarded"]').setValue(true);
      await flush();
      expect(w.find('textarea').exists()).toBe(true);
      expect(w.find('[data-testid="decision-help"]').exists()).toBe(false);
    });

    it('reject uses the error colour on both buttons; the dialog\'s button says what the form\'s says', async () => {
      const w = await mountForm();
      await w.find('input[value="rejected"]').setValue(true);
      await flush();
      await w.find('textarea').setValue('a joke');
      await flush();
      expect(w.find('[data-testid="open-confirm"]').classes()).toContain('bg-error');
      await w.find('[data-testid="open-confirm"]').trigger('click');
      await flush(20);
      expect(lastIn('send-decision').className).toContain('bg-error');
      expect(lastIn('send-decision').textContent?.trim()).toBe('Reject complaint');
      expect(document.body.querySelector('.v-overlay__content.review-module')).not.toBeNull();
    });

    it('approve keeps the primary colour, on both buttons', async () => {
      const w = await mountForm();
      await w.find('input[value="approve"]').setValue(true);
      await flush();
      expect(w.find('[data-testid="open-confirm"]').classes()).toContain('bg-primary');
      await w.find('[data-testid="open-confirm"]').trigger('click');
      await flush(20);
      expect(lastIn('send-decision').className).toContain('bg-primary');
      expect(lastIn('send-decision').textContent?.trim()).toBe('Approve');
    });
  });

  it('shows long notes and reasons in full, labelled, oldest first, with the current outcome on the last', async () => {
    const note = 'n'.repeat(1000);
    const reason = 'r'.repeat(1000);
    const first = review({ review_id: 'c1000000-cccc-4ccc-8ccc-cccccccccccc', decision: 'forwarded', correction_note: note });
    const second = review({ review_id: 'c2000000-cccc-4ccc-8ccc-cccccccccccc', decision: 'rejected', correction_note: reason });
    const w = await mountSuspended(ReviewHistoryList, { props: { reviews: [first, second], currentUserId: null } });
    const items = w.findAll('ol > li');
    expect(items.map((li) => li.attributes('data-testid'))).toEqual([`review-${first.review_id}`, `review-${second.review_id}`]);
    expect(texts(w.findAll('[data-testid="review-note"]'))).toEqual([`Note: ${note}`, `Reason: ${reason}`]);
    expect(items[0].find('[data-testid="current-outcome"]').exists()).toBe(false);
    expect(items[1].find('[data-testid="current-outcome"]').exists()).toBe(true);
    expect(w.find('.v-list-item-subtitle').exists()).toBe(false);
  });

  it('moves focus to the saved heading after a decision', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints/:id', record());
    fetch.on('POST', '/complaints/:id/reviews', () => reviewed());
    const w = await mountSuspended(ReviewPage, { route: `/review/${ID}`, attachTo: document.body });
    await flush(30);
    await w.find('input[value="approve"]').setValue(true);
    await flush();
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    lastIn('send-decision').click();
    await flush(40);
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('Approved');
    w.unmount();
  });

  it.each([
    [`/review/${ID}?from=history`, 'Back to history', '/history'],
    [`/review/${ID}`, 'Back to queue', '/review'],
  ])('%s offers "%s"', async (route, label, href) => {
    signIn('reviewer');
    fetch.on('GET', '/complaints/:id', record());
    fetch.on('POST', '/complaints/:id/reviews', () => reviewed());
    const w = await mountSuspended(ReviewPage, { route });
    await flush(30);
    // v-btn: the test router's stub renders no href, so the target is read from the prop
    const button = (test: (b: { text(): string; attributes(k: string): string | undefined }) => boolean) => w.findAllComponents({ name: 'VBtn' }).find(test)!;
    const back = button((b) => b.attributes('data-testid') === 'back-link');
    expect(back.text()).toBe(label);
    expect(back.props('to')).toBe(href);

    await w.find('input[value="approve"]').setValue(true);
    await flush();
    await w.find('[data-testid="open-confirm"]').trigger('click');
    await flush(20);
    lastIn('send-decision').click();
    await flush(40);
    const saved = button((b) => b.text() === label && b.attributes('data-testid') !== 'back-link');
    expect(w.find('[data-testid="saved"]').text()).toContain(label);
    expect(saved.props('to')).toBe(href);
  });

  it('a withheld suggestion cannot be found with the filter and is nowhere in the HTML', async () => {
    signIn('reviewer');
    // the backend sends no prediction while it is withheld; this proves the page would not show one if it did
    fetch.on('GET', '/complaints', [withId(record({ blind: true, prediction_withheld: true }), uuid(1))]);
    const w = await mountSuspended(QueuePage);
    await flush(20);
    const secrets = ['Road Infrastructure', ROADS, '99.6', '0.9959'];
    for (const secret of secrets) expect(w.html()).not.toContain(secret);
    await setFilter(w, 'road infrastructure');
    expect(w.findAll('.queue-row')).toHaveLength(0);
    expect(w.find('[data-testid="queue-no-match"]').exists()).toBe(true);
  });

  it('calls it the suggested office', async () => {
    const w = await mountSuspended(SuggestionPanel, { props: { prediction: prediction(), withheld: false } });
    expect(w.text()).toContain('Suggested office');
    expect(w.text()).not.toContain('Suggested department');
  });

  describe('source checks', () => {
    const FILES = [
      'pages/review/index.vue', 'pages/review/[id].vue', 'pages/history/index.vue', 'components/review/DecisionForm.vue', 'components/review/SuggestionPanel.vue',
      'components/review/ReviewHistoryList.vue', 'components/location/LocationDetails.vue',
    ];
    const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');
    const CSS = read('assets/styles/review-module.css');
    const stylesOf = (source: string): string => [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');

    it.each(FILES)('%s has no banned class, size or colour', (file) => {
      const source = read(file);
      expect(source).not.toMatch(/\b(text-h\d|text-subtitle-\d|text-body-\d|text-caption|text-medium-emphasis)\b/);
      expect(source).not.toContain('size="x-small"');
      expect(source).not.toContain('color="info"');
      expect(source).not.toContain("'info'");
      for (const alert of source.matchAll(/<v-alert[^>]*type="info"[^>]*>/g)) expect(alert[0]).toContain('color="primary"');
    });

    it.each([...FILES.map((file) => [file, stylesOf(read(file))]), ['assets/styles/review-module.css', CSS]])('%s has theme colours only and no address', (_file, styles) => {
      expect(styles).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(styles).not.toMatch(/\brgba?\(\s*\d/i);
      expect(styles).not.toMatch(/https?:/i);
    });

    it('every selector in the stylesheet starts with .review-module', () => {
      const code = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
      const selectors = [...code.matchAll(/(^|[{};])\s*([^{};@][^{};]*)\{/g)].flatMap((m) => m[2].split(/,(?![^(]*\))/).map((s) => s.trim()));
      expect(selectors.length).toBeGreaterThan(50);
      expect(selectors.filter((s) => !s.startsWith('.review-module') && !s.startsWith('@media'))).toEqual([]);
    });

    it.each(['pages/review/index.vue', 'pages/review/[id].vue', 'pages/history/index.vue'])('%s imports the stylesheet and has the class on its root', (file) => {
      const source = read(file);
      expect(source).toContain("import '~/assets/styles/review-module.css';");
      expect(source).toMatch(/<template>\s*<div class="review-module">/);
    });
  });
});
