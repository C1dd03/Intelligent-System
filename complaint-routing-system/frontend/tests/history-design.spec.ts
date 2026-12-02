/**
 * T23 the History page's design: the filter toolbar (count, highlighted while filtering, Clear filters), the
 * decision badges in their status colours, the confidence meter only for a probability, the subtitle naming the
 * scope, the reviewer's avatar, and the full window width. The API is mocked (FetchStub); nothing reaches the backend.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HistoryPage from '~/pages/history/index.vue';
import type { ComplaintRecord, ReviewRecord } from '~/types';
import { FetchStub, flush, record, signIn, USERS } from './helpers';

mockNuxtImport('navigateTo', () => vi.fn());

const ROOT = resolve(__dirname, '..');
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
const reviewed = (n: number, r: ReviewRecord, predictionOverrides: Record<string, unknown> | null = {}): ComplaintRecord => {
  const rec = record({ reviews: [r], latest_review: r, status: 'reviewed' }, predictionOverrides);
  return { ...rec, complaint: { ...rec.complaint, complaint_id: uuid(n) } };
};
const row = (n: number) => `[data-testid="history-row-${uuid(n)}"]`;

describe('T23 History page: design', () => {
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

  it('the count is highlighted while a filter narrows the list, and Clear filters brings every row back without a request', async () => {
    const w = await mount([reviewed(1, review()), reviewed(2, review({ decision: 'rejected', final_category: null }))]);
    const count = () => w.find('[data-testid="history-count"]');
    expect(count().text()).toBe('2 of 2 shown');
    expect(count().classes()).not.toContain('history-count--filtered');
    expect(w.find('[data-testid="history-clear"]').exists()).toBe(false);

    await w.findComponent({ name: 'VSelect' }).vm.$emit('update:modelValue', 'rejected');
    await w.find('[data-testid="history-filter"] input').setValue('no complaint says this');
    await flush();
    expect(count().text()).toBe('0 of 2 shown');
    expect(count().classes()).toContain('history-count--filtered');
    expect(w.find('[data-testid="history-empty"]').text()).toContain('No reviewed complaints match.');

    const requests = fetch.calls.length;
    await w.find('[data-testid="history-clear"]').trigger('click');
    await flush();
    expect(count().text()).toBe('2 of 2 shown');
    expect(w.findAll('.history-row')).toHaveLength(2);
    expect((w.find('[data-testid="history-filter"] input').element as HTMLInputElement).value).toBe('');
    expect(w.findComponent({ name: 'VSelect' }).props('modelValue')).toBe('all');
    expect(fetch.calls.length).toBe(requests);
  });

  it('each decision is a badge in its status colour; the label is unchanged', async () => {
    const w = await mount([
      reviewed(1, review()),
      reviewed(2, review({ decision: 'corrected', override: true, final_category: 'Street Lighting & Signals' })),
      reviewed(3, review({ decision: 'rejected', final_category: null })),
      reviewed(4, review({ decision: 'referred', final_category: null })),
    ]);
    const badge = (n: number) => w.find(`${row(n)} [data-testid="history-decision"]`);
    expect([1, 2, 3, 4].map((n) => badge(n).text())).toEqual(['Approved', 'Approved (category changed)', 'Rejected', 'Referred']);
    expect(badge(1).classes()).toContain('history-status--success');
    expect(badge(2).classes()).toContain('history-status--success');
    expect(badge(3).classes()).toContain('history-status--error');
    expect(badge(4).classes()).toContain('history-status--warning');
    expect(w.find(row(2)).text()).toContain('Override');
    expect(w.find(`${row(3)} td[data-label="Final"]`).text()).toContain('No category');
  });

  it('draws a confidence meter only for a probability, with the value as text', async () => {
    const w = await mount([
      reviewed(1, review()),
      reviewed(2, review(), { confidence: 1.234, confidence_type: 'decision_margin' }),
      reviewed(3, review(), null),
    ]);
    expect(w.find(`${row(1)} .history-confidence__fill`).attributes('style')).toContain('width: 99.59');
    expect(w.find(`${row(1)} .history-confidence`).text()).toBe('99.6 %');
    expect(w.find(`${row(1)} .history-confidence`).attributes('title')).toBe('Calibrated confidence');
    expect(w.find(`${row(2)} .history-confidence__track`).exists()).toBe(false);
    expect(w.find(`${row(2)} .history-confidence`).text()).toBe('1.234');
    expect(w.find(`${row(3)} td[data-label="Model suggestion"]`).text()).toContain('No suggestion');
    expect(w.find(`${row(3)} .history-confidence`).exists()).toBe(false);
  });

  it('the subtitle names the office, or every office for the super administrator', async () => {
    let w = await mount([reviewed(1, review())]);
    expect(w.find('.history-lead').text()).toBe("The complaints Public Works Department has decided, newest first, with the model's suggestion beside the final decision.");
    signIn('superadmin');
    w = await mount([reviewed(1, review())]);
    expect(w.find('.history-lead').text()).toBe("The complaints every office has decided, newest first, with the model's suggestion beside the final decision.");
  });

  it('the reviewer keeps their label and full id, with an avatar marked when it is you', async () => {
    const w = await mount([reviewed(1, review()), reviewed(2, review({ reviewer_id: USERS.roadsAdmin.user_id }))]);
    const reviewer = (n: number) => w.find(`${row(n)} .history-reviewer`);
    expect(reviewer(1).text()).toBe('22222222');
    expect(reviewer(1).attributes('title')).toBe('22222222-2222-4222-8222-222222222222');
    expect(reviewer(2).text()).toBe('You');
    expect(reviewer(2).find('.history-avatar--you').exists()).toBe(true);
    expect(reviewer(1).find('.history-avatar--you').exists()).toBe(false);
  });

  it('shows placeholder rows on the first load and keeps the rows during a refresh', async () => {
    let release: (rows: ComplaintRecord[]) => void = () => undefined;
    fetch.on('GET', '/complaints', () => new Promise((done) => { release = done; }));
    const w = await mountSuspended(HistoryPage);
    await flush();
    expect(w.find('.history-skeleton').exists()).toBe(true);
    expect(w.find('[data-testid="history-empty"]').exists()).toBe(false);
    release([reviewed(1, review())]);
    await flush(20);
    expect(w.find('.history-skeleton').exists()).toBe(false);
    expect(w.findAll('.history-row')).toHaveLength(1);

    await w.findAll('button').find((b) => b.text().includes('Refresh'))!.trigger('click');
    await flush();
    expect(w.findAll('.history-row')).toHaveLength(1);
    expect(w.find('.history-skeleton').exists()).toBe(false);
    release([reviewed(1, review()), reviewed(2, review())]);
    await flush(20);
    expect(w.findAll('.history-row')).toHaveLength(2);
    expect(fetch.requests('GET', '/complaints').map((c) => c.query)).toEqual([{ status: 'reviewed', limit: 500 }, { status: 'reviewed', limit: 500 }]);
  });

  it('asks for the whole window width, and its styles use theme colours only', () => {
    const source = readFileSync(join(ROOT, 'pages/history/index.vue'), 'utf8');
    expect(source).toMatch(/definePageMeta\(\{[^}]*fullWidth: true[^}]*\}\)/);
    const styles = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
    expect(styles).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(styles).not.toMatch(/\brgba?\(\s*\d/i);
  });
});
