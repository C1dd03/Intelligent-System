<!--
  Reviewed complaints: the prediction and the human decision side by side, across the whole window width.
  One request (GET /complaints?status=reviewed&limit=500) on load and on Refresh; the super administrator's load also
  lists the accounts once, to show reviewer names (a failure keeps the short ids, silently). The toolbar searches and
  filters the rows already loaded (words or reference, decision), sends nothing, and says how many are
  shown. Each row: the complaint (submitted time, short reference, location), the suggestion with a meter only for a
  probability, the decision as a badge in its status colour with the decided time, reviewer and label quality, and the
  final category and office. One state at a time: placeholder rows, the error alone, "no reviewed complaints yet",
  "no match", or the table. Rows carry two icons and no chips, so 500 rows stay quick to filter.
  The table and panels come from assets/styles/review-module.css; the History look is in this page's scoped style.
-->
<template>
  <div class="review-module">
    <div class="history">
      <header class="history-head">
        <div class="history-head__text">
          <h1 class="history-title">History</h1>
          <p class="history-lead">{{ subtitle }}</p>
        </div>
        <v-btn class="history-refresh" color="primary" variant="tonal" :prepend-icon="mdiRefresh" :loading="loading" @click="load">Refresh</v-btn>
      </header>
      <ApiErrorAlert :error="error" />

      <div v-if="records.length" class="history-toolbar" role="group" aria-label="Filter the history">
        <v-text-field
          v-model="filterText" class="history-toolbar__search" label="Find by reference or words" :prepend-inner-icon="mdiMagnify"
          autocomplete="off" hide-details data-testid="history-filter"
        />
        <v-select
          v-model="decisionFilter" class="history-toolbar__select" :items="decisionItems" label="Decision" :prepend-inner-icon="mdiFilterVariant"
          hide-details :menu-props="{ contentClass: 'review-module' }"
        />
        <div class="history-toolbar__end">
          <span class="history-count" :class="{ 'history-count--filtered': filtersActive }" data-testid="history-count">{{ filtered.length }} of {{ records.length }} shown</span>
          <v-btn v-if="filtersActive" variant="text" :prepend-icon="mdiFilterRemoveOutline" data-testid="history-clear" @click="clearFilters">Clear filters</v-btn>
        </div>
      </div>

      <v-progress-linear v-if="loading" indeterminate class="history-progress" aria-label="Loading" />
      <div v-if="view === 'loading'" class="history-skeleton" aria-hidden="true">
        <span v-for="n in 6" :key="n" class="history-skeleton__row" />
      </div>
      <div v-else-if="view === 'none'" class="history-empty" data-testid="history-none">
        <span class="history-empty__icon" aria-hidden="true"><v-icon :icon="mdiHistory" size="28" /></span>
        <p class="history-empty__text">No reviewed complaints yet.</p>
        <p class="history-empty__hint">Complaints appear here after an office approves or rejects them.</p>
        <NuxtLink to="/review" class="review-link history-empty__link">{{ superadmin ? 'Open Complaints' : 'Open the queue' }}</NuxtLink>
      </div>
      <div v-else-if="view === 'nomatch'" class="history-empty" data-testid="history-empty">
        <span class="history-empty__icon" aria-hidden="true"><v-icon :icon="mdiHistory" size="28" /></span>
        <p class="history-empty__text">No reviewed complaints match.</p>
        <p class="history-empty__hint">Change the search or clear the filters.</p>
      </div>
      <div v-else-if="view === 'table'" class="review-table-wrap history-table">
        <table class="review-table review-table--history" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Complaint</th>
              <th scope="col" role="columnheader">Model suggestion</th>
              <th scope="col" role="columnheader">Decision</th>
              <th scope="col" role="columnheader">Final</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            <tr
              v-for="row in filtered" :key="row.id" class="history-row review-table__row" role="row"
              :data-testid="`history-row-${row.id}`" @click="open(row.id)"
            >
              <td role="cell">
                <NuxtLink :to="`/review/${row.id}?from=history`" class="review-link history-complaint" @click.stop>{{ row.text }}</NuxtLink>
                <div class="review-table__sub history-meta history-facts">
                  <span>Submitted <LocalTime :iso="row.r.complaint.submitted_at_utc" /></span>
                  <span class="mono" :title="row.id" data-testid="history-ref">{{ row.id.slice(0, 8) }}</span>
                </div>
                <div v-if="row.place" class="review-table__sub history-place">{{ row.place }}</div>
              </td>
              <td role="cell" data-label="Model suggestion">
                <div class="history-primary">{{ row.r.prediction?.predicted_category ?? 'No suggestion' }}</div>
                <div class="review-table__sub history-meta">{{ row.r.prediction?.predicted_department ?? '—' }}</div>
                <div v-if="row.confidence" class="history-confidence" :title="row.confidence.label">
                  <span v-if="row.meter !== null" class="history-confidence__track" aria-hidden="true">
                    <span class="history-confidence__fill" :style="{ width: `${row.meter}%` }" />
                  </span>
                  <span class="review-table__sub">{{ row.confidence.value }}</span>
                </div>
                <div v-else class="review-table__sub">—</div>
              </td>
              <td role="cell" data-label="Decision">
                <template v-if="row.review && row.status">
                  <div class="history-decision-line">
                    <span class="history-status" :class="`history-status--${row.status.tone}`" data-testid="history-decision">
                      <v-icon :icon="row.status.icon" size="16" aria-hidden="true" />{{ reviewLabel(row.review) }}
                    </span>
                    <span v-if="row.review.override" class="history-tag history-tag--override">Override</span>
                    <span v-if="row.review.excluded" class="history-tag history-tag--excluded" :title="row.review.exclusion_reason ?? ''" data-testid="history-excluded">Excluded</span>
                  </div>
                  <div class="review-table__sub history-meta" data-testid="history-decided">Decided <LocalTime :iso="row.review.reviewed_at_utc" /></div>
                  <div class="review-table__sub history-by history-facts">
                    <span class="history-reviewer" :title="row.review.reviewer_id">
                      <span class="history-avatar" :class="{ 'history-avatar--you': row.review.reviewer_id === auth.user?.user_id }" aria-hidden="true">
                        <v-icon :icon="mdiAccountOutline" size="16" />
                      </span>
                      {{ reviewerName(row.review.reviewer_id) }}
                    </span>
                    <span data-testid="history-label-quality">{{ labelQualityLabel(row.review.label_quality) }}</span>
                  </div>
                </template>
                <span v-else>—</span>
              </td>
              <td role="cell" data-label="Final">
                <div class="history-primary">{{ row.review?.final_category ?? 'No category' }}</div>
                <div class="review-table__sub history-meta">{{ row.review?.final_department ?? '—' }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="records.length === LIMIT" class="review-quiet review-caption" data-testid="history-limit-note">
        Only the {{ LIMIT }} most recently submitted are listed. Older reviewed complaints are not shown here.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  mdiAccountOutline, mdiArrowRightCircleOutline, mdiCheckCircleOutline, mdiCloseCircleOutline, mdiFilterRemoveOutline, mdiFilterVariant,
  mdiHistory, mdiMagnify, mdiRefresh,
} from '@mdi/js';
import '~/assets/styles/review-module.css';

import type { ComplaintRecord, ReviewRecord } from '~/types';
import { describeConfidence, type ConfidenceView } from '~/utils/confidence';
import { isApiError, type ApiError } from '~/utils/errors';
import { labelQualityLabel, reviewerLabel, reviewLabel } from '~/utils/format';
import { isSuperadmin } from '~/utils/policy';
import { excerpt } from '~/utils/text';

definePageMeta({ access: ['reviewer', 'department_admin', 'superadmin'], title: 'History', fullWidth: true });

/** the backend's newest-first list is cut here (by submission time) */
const LIMIT = 500;

const api = useApi();
const auth = useAuthStore();
/** replaced whole on each load and never changed in place, so a shallow ref: rendering 500 rows reads no proxies */
const records = shallowRef<ComplaintRecord[]>([]);
const loading = ref(false);
/** true once the first answer came back, either way: until then the placeholder rows show */
const answered = ref(false);
const error = ref<ApiError | null>(null);
/** the super administrator's reviewer names (user id -> display name); empty when not loaded */
const names = shallowRef<ReadonlyMap<string, string>>(new Map());
const filterText = ref('');
const decisionFilter = ref<'all' | 'confirmed' | 'corrected' | 'rejected' | 'referred'>('all');
const decisionItems = [
  { title: 'All decisions', value: 'all' }, { title: 'Approved', value: 'confirmed' }, { title: 'Approved (category changed)', value: 'corrected' },
  { title: 'Rejected', value: 'rejected' }, { title: 'Referred', value: 'referred' },
];
const superadmin = computed(() => isSuperadmin(auth.role));

interface HistoryRow {
  r: ComplaintRecord;
  id: string;
  /** the link text: the first 80 characters */
  text: string;
  review: ReviewRecord | null;
  status: { tone: string; icon: string } | null;
  confidence: ConfidenceView | null;
  meter: number | null;
  place: string | null;
  /** what the search looks in, lower case */
  haystack: string;
}

/** the decision's badge: approved success, rejected error, referred warning */
function statusOf(review: ReviewRecord): { tone: string; icon: string } {
  if (review.decision === 'rejected') return { tone: 'error', icon: mdiCloseCircleOutline };
  if (review.decision === 'referred') return { tone: 'warning', icon: mdiArrowRightCircleOutline };
  return { tone: 'success', icon: mdiCheckCircleOutline };
}

// everything a row shows is worked out once per load, so filtering only picks rows
const rows = computed<HistoryRow[]>(() => records.value.map((r) => {
  const review = r.latest_review ?? null;
  const p = r.prediction;
  const confidence = p ? describeConfidence(p) : null;
  // a meter only for a probability; a decision margin is not one and gets no bar
  const meter = p && confidence?.isProbability && typeof p.confidence === 'number' ? Math.min(100, Math.max(0, p.confidence * 100)) : null;
  const label = r.complaint.location?.label ?? null;
  // every row here has been decided, so no suggestion is withheld: the search may look at it
  const haystack = [
    r.complaint.complaint_id, r.complaint.raw_text, label ?? '', p?.predicted_category ?? '', p?.predicted_department ?? '',
    review?.final_category ?? '', review?.final_department ?? '',
  ].join('\n').toLowerCase();
  return {
    r, id: r.complaint.complaint_id, text: excerpt(r.complaint.raw_text, 80), review, status: review ? statusOf(review) : null, confidence, meter,
    place: label ? excerpt(label, 60) : null, haystack,
  };
}));

const needle = computed(() => filterText.value.trim().toLowerCase());
const filtered = computed(() => rows.value.filter((row) => {
  const latest = row.review;
  if (!latest) return false;
  if (decisionFilter.value !== 'all' && latest.decision !== decisionFilter.value) return false;
  return !needle.value || row.haystack.includes(needle.value);
}));
const filtersActive = computed(() => needle.value !== '' || decisionFilter.value !== 'all');
function clearFilters(): void {
  filterText.value = '';
  decisionFilter.value = 'all';
}

/** exactly one of these shows; 'failed' is the error alert alone */
const view = computed<'loading' | 'failed' | 'none' | 'nomatch' | 'table'>(() => {
  if (!records.value.length) {
    if (loading.value || !answered.value) return 'loading';
    return error.value ? 'failed' : 'none';
  }
  return filtered.value.length ? 'table' : 'nomatch';
});

// the backend scopes the list: office staff see their own office's decisions, the super administrator every office's
const subtitle = computed(() => `The complaints ${auth.user?.department_name ?? 'every office'} has decided, newest first, with the model's suggestion beside the final decision.`);

/** "You", the account's name (super administrator, when the accounts loaded), or the first 8 characters of the id */
function reviewerName(reviewerId: string): string {
  if (reviewerId === auth.user?.user_id) return 'You';
  return names.value.get(reviewerId) ?? reviewerLabel(reviewerId, auth.user?.user_id);
}

/** only the latest request may set the rows: a slower, earlier answer is dropped */
let loadSeq = 0;
async function load(): Promise<void> {
  const seq = ++loadSeq;
  const withNames = superadmin.value;
  loading.value = true;
  error.value = null;
  const [list, users] = await Promise.allSettled([api.listComplaints('reviewed', LIMIT), withNames ? api.listUsers() : Promise.resolve(null)]);
  if (seq !== loadSeq) return;
  if (list.status === 'fulfilled') records.value = list.value;
  else error.value = isApiError(list.reason) ? list.reason : { status: 0, messages: ['Could not load the history.'] };
  // the names are a nicety: when the accounts cannot be listed the short ids stay, and no error is shown
  if (withNames) names.value = new Map(users.status === 'fulfilled' && users.value ? users.value.map((u): [string, string] => [u.user_id, u.display_name]) : []);
  answered.value = true;
  loading.value = false;
}
const open = (id: string) => navigateTo(`/review/${id}?from=history`);
onMounted(load);
</script>

<style scoped>
/* ---- header */
.history-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px 24px;
  margin-bottom: 16px;
}

.history-head__text {
  min-width: 0;
}

.history-title {
  margin: 0;
  font-size: 2rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
}

.history-lead {
  margin: 4px 0 0;
  color: rgba(var(--v-theme-on-background), 0.72);
}

.history-refresh {
  font-weight: 600;
}

/* ---- toolbar */
.history-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 24px;
  margin-bottom: 16px;
  padding: 12px 16px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 1px 2px rgba(var(--v-theme-on-surface), 0.04);
}

.history-toolbar__search {
  flex: 1 1 280px;
  min-width: 220px;
  max-width: 420px;
}

.history-toolbar__select {
  flex: 0 1 280px;
  min-width: 220px;
}

.history-toolbar__end {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.history-count {
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

/* filters narrow the list: the count says so in the accent colour */
.history-count--filtered {
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.history-progress {
  margin-bottom: 16px;
  border-radius: 4px;
}

/* ---- loading and empty */
.history-skeleton {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-skeleton__row {
  height: 72px;
  border-radius: 12px;
  background: rgba(var(--v-theme-on-background), 0.06);
}

.history-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 48px 24px;
  border: 1px dashed rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  text-align: center;
}

.history-empty__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.history-empty__text {
  margin: 0;
  font-weight: 600;
}

.history-empty__hint {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

/* a link on its own: 44px high, like the other controls */
.history-empty__link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}

/* ---- the table, on the dashboard's card look */
.history .history-table {
  border-radius: 12px;
  box-shadow: 0 1px 2px rgba(var(--v-theme-on-surface), 0.04), 0 4px 12px rgba(var(--v-theme-on-surface), 0.04);
}

.v-theme--dark .history .history-table,
.v-theme--dark .history-toolbar {
  border-color: rgba(var(--v-theme-on-surface), 0.12);
  box-shadow: none;
}

.history .history-table thead th {
  padding-top: 12px;
  padding-bottom: 12px;
  background: rgba(var(--v-theme-on-surface), 0.03);
}

.history .history-table tbody tr {
  transition: background-color 0.15s ease;
}

/* only while it is a table: below 960px the rows stack and the cells carry no padding of their own */
@media (min-width: 960px) {
  .history .history-table tbody td {
    padding-top: 14px;
    padding-bottom: 14px;
  }
}

.history-complaint {
  line-height: 1.45;
}

.history-meta {
  margin-top: 4px;
}

.history-place {
  margin-top: 2px;
}

/*
  Two facts on one quiet line, separated by a middle dot (silent for screen readers). The line reaches 1.25em into
  the cell's left padding and that strip is clipped, so a fact that wraps to a new line starts without a dot.
*/
.history-facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin-left: -1.25em;
  clip-path: inset(0 0 0 1.25em);
}

.history-facts > :first-child {
  margin-left: 1.25em;
}

.history-facts > * + *::before {
  display: inline-block;
  width: 1.25em;
  content: '·';
  content: '·' / '';
  text-align: center;
}

.history-primary {
  font-weight: 600;
}

.history-confidence {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}

.history-confidence__track {
  flex: none;
  width: 64px;
  height: 6px;
  overflow: hidden;
  border-radius: 3px;
  background: rgba(var(--v-theme-on-surface), 0.12);
}

.history-confidence__fill {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: rgb(var(--v-theme-primary));
}

/* the decision: a badge whose icon and tint carry the status colour; the text stays in the body colour */
.history-decision-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}

.history-status {
  --tone: var(--v-theme-on-surface);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px 2px 8px;
  border-radius: 999px;
  background: rgba(var(--tone), 0.12);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.6;
}

.history-status .v-icon {
  flex: none;
  color: rgb(var(--tone));
}

.history-status--success { --tone: var(--v-theme-success); }
.history-status--error { --tone: var(--v-theme-error); }
.history-status--warning { --tone: var(--v-theme-warning); }

/* the tags beside the badge, as plain elements in the look of the earlier small chips */
.history-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 0.875rem;
  line-height: 1.6;
}

.history-tag--override {
  border-color: rgb(var(--v-theme-secondary));
  color: rgb(var(--v-theme-secondary));
}

.history-tag--excluded {
  background: rgb(var(--v-theme-error));
  color: rgb(var(--v-theme-surface));
}

/* the reviewer and the label quality, on one quiet line under the decided time */
.history-by {
  margin-top: 4px;
}

.history-reviewer {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}

.history-avatar {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: rgba(var(--v-theme-secondary), 0.14);
  color: rgb(var(--v-theme-secondary));
}

.history-avatar--you {
  background: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary));
}

/* from 1280px every badge has room for one line; narrower, a badge that wraps keeps a tidy shape */
@media (min-width: 1280px) {
  .history-status {
    white-space: nowrap;
  }
}

@media (max-width: 1279.98px) {
  .history-status {
    border-radius: 8px;
  }
}

@media (max-width: 599.98px) {
  .history-toolbar__search,
  .history-toolbar__select {
    flex: 1 1 100%;
    max-width: none;
  }

  .history-toolbar__end {
    margin-left: 0;
  }

  .history-title {
    font-size: 1.75rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .history .history-table tbody tr {
    transition: none;
  }
}
</style>
