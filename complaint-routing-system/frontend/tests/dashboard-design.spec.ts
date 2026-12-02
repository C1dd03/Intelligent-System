/**
 * T22 the dashboard: the behaviour its redesign must keep (Refresh, failed
 * loads, the category numbers, the super administrator's data-quality counts)
 * and the design (headings, the status bar and its legend, the category
 * chart, links, the load time, numbers alone in their dd, theme colours only).
 * The API is mocked (FetchStub); nothing reaches the backend.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DashboardPage from '~/pages/dashboard/index.vue';
import type { DashboardSummary } from '~/types';
import { networkMessage } from '~/utils/errors';
import { CATEGORIES, FetchStub, flush, httpError, networkError, signIn } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

type Wrapper = VueWrapper;

/** a consistent summary: complaints = reviewed + pending, reviewed = confirmed + corrected + referred + rejected */
function summary(overrides: Partial<DashboardSummary> = {}): DashboardSummary {
  return {
    department: null, complaints: 12, reviewed: 8, pending: 4, forwarded: 1, rejected: 2,
    decisions: { confirmed: 3, corrected: 2, referred: 1 }, override_rate: 0.375,
    blind_labels: { matched: 1, differed: 0, referred: 0 }, with_suggestion_shown: { confirmed: 2, corrected: 2, referred: 1 },
    blind_assigned: 3, excluded: 2, dataset_versions: 2, model_versions_seen: ['linear_svm@2026-09-20T22:50:32+00:00'],
    by_category: CATEGORIES.map((c, i) => ({ category: c.category, predicted: i + 1, final: 20 + i })),
    ...overrides,
  } as DashboardSummary;
}
const figure = (w: Wrapper, id: string) => w.find(`[data-testid="${id}"]`);
const refresh = (w: Wrapper) => w.findAll('button').find((b) => b.text().includes('Refresh'))!;

describe('T22 dashboard: behaviour', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    signIn('superadmin');
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('Refresh sends a second GET /dashboard/summary and shows the new figures', async () => {
    let answer = summary({ complaints: 3, reviewed: 1, pending: 2, rejected: 1, decisions: { confirmed: 0, corrected: 0, referred: 0 } });
    fetch.on('GET', '/dashboard/summary', () => answer);
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    expect(figure(w, 'complaints').text()).toBe('3');

    answer = summary();
    await refresh(w).trigger('click');
    await flush(20);
    expect(fetch.requests('GET', '/dashboard/summary')).toHaveLength(2);
    expect(fetch.calls).toHaveLength(2);
    expect(figure(w, 'complaints').text()).toBe('12');
    expect(figure(w, 'pending').text()).toBe('4');
  });

  it('a network failure on first load shows the error and no figures', async () => {
    fetch.on('GET', '/dashboard/summary', () => { throw networkError(); });
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    // useApi turns every failure into an ApiError, so this is toApiError's network message
    expect(w.find('[role="alert"]').text()).toContain(networkMessage(useRuntimeConfig().public.apiBase as string));
    expect(figure(w, 'complaints').exists()).toBe(false);
    expect(figure(w, 'dashboard-scope').exists()).toBe(false);
  });

  it('a failed Refresh shows the error and keeps the earlier figures', async () => {
    let fail = false;
    fetch.on('GET', '/dashboard/summary', () => {
      if (fail) throw httpError(500, 'the database is restarting', 'Internal Server Error');
      return summary();
    });
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    fail = true;
    await refresh(w).trigger('click');
    await flush(20);
    expect(w.find('[role="alert"]').text()).toContain('the database is restarting');
    expect(figure(w, 'complaints').text()).toBe('12');
    expect(figure(w, 'override-rate').text()).toBe('37.5 %');
  });

  it('shows each category\'s suggested and final numbers as text', async () => {
    fetch.on('GET', '/dashboard/summary', summary());
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    const rows = w.findAll('tbody tr');
    CATEGORIES.forEach((c, i) => {
      const row = rows.find((r) => r.find('th').text() === c.category)!;
      expect(row.text()).toContain(String(i + 1));
      expect(row.text()).toContain(String(20 + i));
    });
  });

  it('shows the super administrator\'s blind-assigned and excluded counts', async () => {
    fetch.on('GET', '/dashboard/summary', summary());
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    expect(figure(w, 'blind').text()).toBe('3');
    expect(figure(w, 'excluded').text()).toBe('2');
  });
});

describe('T22 dashboard: design', () => {
  const ROOT = resolve(__dirname, '..');
  const NAMES = CATEGORIES.map((c) => c.category);
  const zeroCategories = () => CATEGORIES.map((c) => ({ category: c.category, predicted: 0, final: 0 }));
  let fetch: FetchStub;
  const mount = async (s: DashboardSummary): Promise<Wrapper> => {
    fetch.on('GET', '/dashboard/summary', s);
    const w = await mountSuspended(DashboardPage);
    await flush(20);
    return w;
  };
  const segments = (w: Wrapper) => w.findAll('[data-testid^="segment-"]').map((s) => [s.attributes('data-testid'), s.attributes('style')]);
  const legend = (w: Wrapper) => w.findAll('[data-testid^="legend-"]').map((s) => [s.attributes('data-testid'), s.text()]);
  beforeEach(() => {
    signIn('superadmin');
    fetch = new FetchStub().install();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('has one h1 and the agreed h2 and h3 headings', async () => {
    const w = await mount(summary());
    expect(w.findAll('h1').map((h) => h.text())).toEqual(['Dashboard']);
    expect(w.findAll('h2').map((h) => h.text())).toEqual(['Where complaints stand', 'Decisions', 'Per category', 'Data quality and model']);
    expect(w.findAll('h3').map((h) => h.text())).toEqual(['How the decisions were made (latest review per complaint)', 'Model versions seen']);
  });

  it('the status bar: proportional segments, the decided share, every number in the legend, hidden from screen readers', async () => {
    // pending 4, approved 3 + 2, rejected 2, referred 1: 12 complaints
    const w = await mount(summary());
    expect(w.find('[data-testid="decided-share"]').text()).toBe('8 of 12 decided');
    expect(segments(w)).toEqual([
      ['segment-pending', 'flex-grow: 4;'], ['segment-approved', 'flex-grow: 5;'], ['segment-rejected', 'flex-grow: 2;'], ['segment-referred', 'flex-grow: 1;'],
    ]);
    expect(legend(w)).toEqual([['legend-pending', '4'], ['legend-approved', '5'], ['legend-rejected', '2'], ['legend-referred', '1']]);
    expect(w.find('[data-testid="status-bar"]').attributes('aria-hidden')).toBe('true');
    expect(w.text()).toContain('Awaiting a decision');
  });

  it('a zero segment is not drawn but stays in the legend at 0; Referred appears only when above 0', async () => {
    let w = await mount(summary({ complaints: 10, reviewed: 6, rejected: 0 }));
    expect(segments(w).map(([id]) => id)).toEqual(['segment-pending', 'segment-approved', 'segment-referred']);
    expect(legend(w)).toContainEqual(['legend-rejected', '0']);

    w = await mount(summary({ complaints: 11, reviewed: 7, decisions: { confirmed: 3, corrected: 2, referred: 0 }, with_suggestion_shown: { confirmed: 2, corrected: 2, referred: 0 } }));
    expect(segments(w).map(([id]) => id)).toEqual(['segment-pending', 'segment-approved', 'segment-rejected']);
    expect(legend(w).map(([id]) => id)).toEqual(['legend-pending', 'legend-approved', 'legend-rejected']);
    expect(w.find('[data-testid="referred"]').exists()).toBe(false);
  });

  it('parts that do not add up draw no bar and keep the figures; no complaints says so and keeps the override definition', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let w = await mount(summary({ pending: 5 }));
    expect(w.find('[data-testid="status-bar"]').exists()).toBe(false);
    expect(w.find('[data-testid="decided-share"]').exists()).toBe(false);
    expect(w.find('[data-testid="pending"]').text()).toBe('5');
    expect(w.find('[data-testid="complaints"]').text()).toBe('12');
    expect(warn).toHaveBeenCalled();

    warn.mockClear();
    w = await mount(summary({
      complaints: 0, reviewed: 0, pending: 0, forwarded: 0, rejected: 0, decisions: { confirmed: 0, corrected: 0, referred: 0 }, override_rate: null,
      blind_labels: { matched: 0, differed: 0, referred: 0 }, with_suggestion_shown: { confirmed: 0, corrected: 0, referred: 0 }, by_category: zeroCategories(),
    }));
    expect(w.find('[data-testid="status-empty"]').text()).toBe('No complaints yet.');
    expect(w.find('[data-testid="status-bar"]').exists()).toBe(false);
    expect(w.find('[data-testid="override-rate"]').text()).toBe('—');
    expect(w.text()).toContain('share of approved or referred complaints where the office changed the category or department');
    expect(warn).not.toHaveBeenCalled();
  });

  it('the category rows: largest suggestion first, then final, then name; one shared scale; the empty ones named below', async () => {
    const counts: Record<string, [number, number]> = {
      'Water & Sewer': [5, 1], 'Parks & Grounds': [5, 3], 'Building Maintenance': [2, 9], 'Noise & Disturbance': [2, 9], 'Road Infrastructure': [0, 4],
    };
    const w = await mount(summary({ by_category: NAMES.map((category) => ({ category, predicted: counts[category]?.[0] ?? 0, final: counts[category]?.[1] ?? 0 })) }));
    const rows = w.findAll('tbody tr');
    expect(rows.map((r) => r.find('th').text())).toEqual(['Parks & Grounds', 'Water & Sewer', 'Building Maintenance', 'Noise & Disturbance', 'Road Infrastructure']);
    const widths = rows.map((r) => r.findAll('.category-bar').map((b) => b.attributes('style')));
    expect(widths[2][1]).toBe('width: 100%;');                         // 9 is the largest value in either column
    expect(widths[0][0]).toBe(`width: ${(5 / 9) * 100}%;`);
    expect(widths[4]).toHaveLength(1);                                 // 0 suggested: no bar
    expect(rows[0].findAll('td').map((td) => td.find('.category-count').text())).toEqual(['5', '3']);
    const empty = NAMES.filter((n) => !counts[n]);
    expect(w.find('[data-testid="category-zero"]').text()).toBe(`No complaints in: ${empty.join(', ')}.`);
    expect(w.findAll('.category-track').every((t) => t.attributes('aria-hidden') === 'true')).toBe(true);
  });

  it('with every category at 0 it says so and shows no table', async () => {
    const w = await mount(summary({ by_category: zeroCategories() }));
    expect(w.find('[data-testid="category-empty"]').text()).toBe('No complaints yet.');
    expect(w.find('table').exists()).toBe(false);
    expect(w.find('[data-testid="category-zero"]').exists()).toBe(false);
  });

  it('has no progress bar of any kind once loaded, and links to the queue and History', async () => {
    const w = await mount(summary());
    expect(w.html()).not.toContain('progressbar');
    expect(w.find('.v-progress-linear').exists()).toBe(false);
    expect(w.find('a[href="/review"]').text()).toBe('Open the queue');
    expect(w.find('a[href="/history"]').text()).toBe('Open History');
  });

  it('says when the figures were loaded, in a status region, only after a successful load', async () => {
    let release: () => void = () => undefined;
    fetch.on('GET', '/dashboard/summary', () => new Promise((done) => { release = () => done(summary()); }));
    const w = await mountSuspended(DashboardPage);
    await flush();
    expect(w.find('[data-testid="dashboard-updated"]').exists()).toBe(false);
    release();
    await flush(20);
    const updated = w.find('[data-testid="dashboard-updated"]');
    expect(updated.attributes('role')).toBe('status');
    expect(updated.text()).toMatch(/^Updated \S/);
  });

  it('each figure\'s dd holds only the number, with the browser\'s separators', async () => {
    const w = await mount(summary({ complaints: 12345, pending: 12337 }));
    for (const id of ['complaints', 'pending', 'reviewed', 'confirmed', 'corrected', 'rejected', 'referred', 'blind', 'excluded']) {
      const dd = figure(w, id);
      expect(dd.element.tagName).toBe('DD');
      expect(dd.text()).toMatch(/^[\d\s.,  ]+$/);
    }
    expect(figure(w, 'complaints').text()).toBe((12345).toLocaleString());
    expect(figure(w, 'override-rate').element.tagName).toBe('DD');
  });

  describe('source checks', () => {
    const FILES = [
      'pages/dashboard/index.vue', 'components/dashboard/SummaryCards.vue', 'components/dashboard/CategoryBars.vue',
      'components/dashboard/DashboardFigure.vue', 'components/dashboard/StatusBar.vue',
    ];
    const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

    it.each(FILES)('%s takes its colours from the theme and uses none of the banned classes or components', (file) => {
      const source = read(file);
      const styles = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
      expect(styles).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(styles).not.toMatch(/\brgba?\(\s*\d/i);
      expect(styles).not.toMatch(/https?:/i);
      const template = source.slice(0, source.indexOf('<script'));
      expect(template).not.toMatch(/\b(text-h\d|text-subtitle-\d|text-body-\d|text-caption|text-medium-emphasis)\b/);
      for (const banned of ['x-small', 'color="info"', 'v-progress-linear', '<v-card', 'progressbar']) expect(source).not.toContain(banned);
    });

    it('the dashboard, History and the queue ask the layout for the whole window width; the other pages keep the column', () => {
      for (const page of ['pages/dashboard/index.vue', 'pages/history/index.vue', 'pages/review/index.vue']) expect(read(page)).toMatch(/definePageMeta\(\{[^}]*fullWidth: true[^}]*\}\)/);
      expect(read('layouts/default.vue')).toContain('route.meta.fullWidth === true');
      for (const page of ['pages/complaints/new.vue', 'pages/admin/index.vue']) expect(read(page)).not.toContain('fullWidth');
    });

    it('the page has the dashboard-page root, the font stack, and does not touch the review module\'s stylesheet', () => {
      const page = read('pages/dashboard/index.vue');
      expect(page).toMatch(/<template>\s*<div class="dashboard-page">/);
      expect(page).toContain('"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif');
      for (const file of FILES) expect(read(file)).not.toContain('review-module');
    });
  });
});
