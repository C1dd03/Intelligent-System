<!--
  The office queue, newest first, across the whole window width, in History's look. "Awaiting decision" lists the
  complaints that are with the office now: routed there by the model or forwarded there by another office. "Rejected"
  lists those rejected as not valid. A reviewer or department admin sees their office only (the backend filters); the
  super administrator sees every office, read-only. One request (GET /complaints?status={tab}&limit=100) on load, on
  Refresh and on each tab change; the rows are cleared first. The toolbar's search looks only at what is never hidden
  (the reference, the text and the location label), sends nothing, and says how many are shown. Each row: the
  complaint (submitted time, short reference, location), the suggestion with its confidence as text only (no meter
  before the office decides), the office the complaint is with now, and its status as a badge. One state at a time:
  placeholder rows, the error alone, an empty tab, "no match", or the table.
  The table and panels come from assets/styles/review-module.css; the History look is copied into this page's scoped style.
-->
<template>
  <div class="review-module">
    <div class="queue">
      <header class="queue-head">
        <div class="queue-head__text">
          <h1 class="queue-title">{{ isSuperadmin(auth.role) ? 'Complaints' : 'Office queue' }}</h1>
          <p v-if="auth.user?.department_name" class="queue-lead" data-testid="queue-scope">Complaints for <strong>{{ auth.user.department_name }}</strong>, newest first. The suggestion is the model's; the decision is the office's.</p>
          <p v-else class="queue-lead">Complaints for every office, newest first. The suggestion is the model's; the decision is the office's.</p>
        </div>
        <v-btn class="queue-refresh" color="primary" variant="tonal" :prepend-icon="mdiRefresh" :loading="loading" @click="load">Refresh</v-btn>
      </header>
      <v-alert v-if="isSuperadmin(auth.role)" type="info" color="primary" variant="tonal" density="compact" class="mb-4" data-testid="admin-readonly">
        You see every office's complaints read-only; the reviewers and department admins approve, forward or reject them.
      </v-alert>
      <v-tabs v-model="tab" class="mb-2" aria-label="Queue">
        <v-tab value="pending" data-testid="tab-pending">Awaiting decision</v-tab>
        <v-tab value="rejected" data-testid="tab-rejected">Rejected</v-tab>
      </v-tabs>

      <div v-if="records.length" class="queue-toolbar" role="group" aria-label="Search the queue">
        <v-text-field
          v-model="filterText" class="queue-toolbar__search" label="Find by reference or words" :prepend-inner-icon="mdiMagnify"
          autocomplete="off" hide-details data-testid="queue-filter"
        />
        <div class="queue-toolbar__end">
          <span class="queue-count" :class="{ 'queue-count--filtered': needle }" data-testid="queue-count">{{ countText }}</span>
          <v-btn v-if="filterText" variant="text" :prepend-icon="mdiFilterRemoveOutline" data-testid="queue-clear" @click="filterText = ''">Clear search</v-btn>
        </div>
      </div>

      <ApiErrorAlert :error="error" />
      <v-progress-linear v-if="loading" indeterminate class="queue-progress" aria-label="Loading" />
      <div v-if="view === 'loading'" class="queue-skeleton" aria-hidden="true">
        <span v-for="n in 6" :key="n" class="queue-skeleton__row" />
      </div>
      <div v-else-if="view === 'empty'" class="queue-empty" data-testid="queue-empty">
        <span class="queue-empty__icon" aria-hidden="true"><v-icon :icon="mdiInboxOutline" size="28" /></span>
        <p class="queue-empty__text">{{ tab === 'pending' ? 'Nothing is waiting for a decision.' : 'No complaints have been rejected.' }}</p>
        <p class="queue-empty__hint">{{ tab === 'pending' ? 'New complaints and those forwarded by another office appear here.' : 'Complaints rejected as not valid are listed here.' }}</p>
      </div>
      <div v-else-if="view === 'nomatch'" class="queue-empty">
        <span class="queue-empty__icon" aria-hidden="true"><v-icon :icon="mdiInboxOutline" size="28" /></span>
        <p class="queue-empty__text" data-testid="queue-no-match">No complaints match your search. <span class="queue-empty__hint">Only the complaints listed on this tab are searched.</span></p>
      </div>
      <div v-else-if="view === 'table'" class="review-table-wrap queue-table">
        <table class="review-table review-table--queue" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Complaint</th>
              <th scope="col" role="columnheader">Model suggestion</th>
              <th scope="col" role="columnheader">Office</th>
              <th scope="col" role="columnheader">Status</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            <tr
              v-for="r in shown" :key="r.complaint.complaint_id" class="queue-row review-table__row" role="row"
              :data-testid="`queue-row-${r.complaint.complaint_id}`" @click="open(r)"
            >
              <td role="cell">
                <NuxtLink :to="`/review/${r.complaint.complaint_id}`" class="review-link queue-complaint" @click.stop>{{ excerpt(r.complaint.raw_text) }}</NuxtLink>
                <div class="review-table__sub queue-meta queue-facts">
                  <span>Submitted <LocalTime :iso="r.complaint.submitted_at_utc" /></span>
                  <span class="mono" :title="r.complaint.complaint_id" data-testid="queue-ref">{{ shortRef(r.complaint.complaint_id) }}</span>
                </div>
                <div class="review-table__sub queue-place" :data-testid="`queue-location-${r.complaint.complaint_id}`">{{ where(r) }}</div>
              </td>
              <td role="cell" data-label="Model suggestion">
                <div class="queue-primary">{{ suggestion(r) }}</div>
                <div v-if="confidence(r) !== NO_VALUE" class="review-table__sub queue-meta">{{ confidence(r) }}</div>
              </td>
              <td role="cell" data-label="Office">{{ officeNow(r) }}</td>
              <td role="cell" data-label="Status">
                <span class="queue-status" :class="`queue-status--${status(r).tone}`" data-testid="queue-status">
                  <v-icon :icon="status(r).icon" aria-hidden="true" />{{ status(r).label }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!loading && records.length === 100" class="review-quiet review-caption" data-testid="queue-limit-note">
        Only the newest 100 are listed. Older complaints are not shown here.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  mdiAlertCircleOutline, mdiArrowDownCircleOutline, mdiArrowRightCircleOutline, mdiClockOutline, mdiCloseCircleOutline, mdiFilterRemoveOutline,
  mdiHelpCircleOutline, mdiInboxOutline, mdiMagnify, mdiRefresh,
} from '@mdi/js';
import '~/assets/styles/review-module.css';

import type { ComplaintRecord } from '~/types';
import { describeConfidence, NO_VALUE } from '~/utils/confidence';
import { isApiError, type ApiError } from '~/utils/errors';
import { formatLatLng } from '~/utils/location';
import { isSuperadmin } from '~/utils/policy';
import { excerpt } from '~/utils/text';

definePageMeta({ access: ['reviewer', 'department_admin', 'superadmin'], title: 'Review queue', fullWidth: true });

const api = useApi();
const auth = useAuthStore();
const tab = ref<'pending' | 'rejected'>('pending');
const records = ref<ComplaintRecord[]>([]);
const loading = ref(false);
const error = ref<ApiError | null>(null);
const filterText = ref('');
/** only the latest request may set the rows: a slower, earlier answer is dropped */
let loadSeq = 0;

async function load(): Promise<void> {
  const seq = ++loadSeq;
  loading.value = true;
  error.value = null;
  records.value = [];
  try {
    const rows = await api.listComplaints(tab.value, 100);
    if (seq === loadSeq) records.value = rows;
  } catch (e) {
    if (seq === loadSeq) error.value = isApiError(e) ? e : { status: 0, messages: ['Could not load the queue.'] };
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

const needle = computed(() => filterText.value.trim().toLowerCase());
// never the suggestion: it may be hidden by blind labelling
const shown = computed(() => (needle.value
  ? records.value.filter((r) => [r.complaint.complaint_id, r.complaint.raw_text, r.complaint.location?.label ?? ''].some((field) => field.toLowerCase().includes(needle.value)))
  : records.value));
const countText = computed(() => {
  const n = records.value.length;
  if (needle.value) return `${shown.value.length} of ${n} shown`;
  return tab.value === 'pending' ? `${n} waiting for a decision` : `${n} rejected`;
});

/** exactly one of these shows; 'failed' is the error alert alone (load() clears the rows first, so a load has none on screen) */
const view = computed<'loading' | 'failed' | 'empty' | 'nomatch' | 'table'>(() => {
  if (!records.value.length) {
    if (loading.value) return 'loading';
    return error.value ? 'failed' : 'empty';
  }
  return shown.value.length ? 'table' : 'nomatch';
});

const shortRef = (id: string): string => id.slice(0, 8);
const where = (r: ComplaintRecord): string => {
  const l = r.complaint.location;
  if (!l) return '—';
  return l.label ? excerpt(l.label, 60) : formatLatLng({ lat: l.latitude, lng: l.longitude });
};
const suggestion = (r: ComplaintRecord): string => {
  if (r.prediction_withheld) return 'Hidden (blind labelling)';
  if (!r.prediction) return 'No suggestion';
  return r.prediction.predicted_category ?? 'No suggestion';
};
/** the office the complaint is with: the latest decision's, else the model's suggestion */
const officeNow = (r: ComplaintRecord): string => r.latest_review?.final_department
  ?? (r.prediction_withheld || !r.prediction ? NO_VALUE : r.prediction.predicted_department);
const confidence = (r: ComplaintRecord): string => (r.prediction && !r.prediction_withheld ? describeConfidence(r.prediction).value : NO_VALUE);
/** the status badge: its label, the theme colour of its tint and icon, and the icon */
const status = (r: ComplaintRecord): { label: string; tone: string; icon: string } => {
  const latest = r.latest_review?.decision;
  if (latest === 'rejected') return { label: 'Rejected', tone: 'error', icon: mdiCloseCircleOutline };
  if (latest === 'forwarded') return { label: 'Forwarded here', tone: 'primary', icon: mdiArrowDownCircleOutline };
  if (latest === 'referred') return { label: 'Referred', tone: 'warning', icon: mdiArrowRightCircleOutline };
  if (r.prediction?.needs_manual_review) return { label: 'Needs manual review', tone: 'warning', icon: mdiAlertCircleOutline };
  if (!r.prediction && !r.prediction_withheld) return { label: 'No prediction yet', tone: 'secondary', icon: mdiHelpCircleOutline };
  return { label: 'Awaiting decision', tone: 'primary', icon: mdiClockOutline };
};
const open = (r: ComplaintRecord) => navigateTo(`/review/${r.complaint.complaint_id}`);

watch(tab, load);
onMounted(load);
</script>

<style scoped>
/* History's look (pages/history/index.vue), copied under queue-* names */

/* ---- header */
.queue-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px 24px;
  margin-bottom: 16px;
}

.queue-head__text {
  min-width: 0;
}

.queue-title {
  margin: 0;
  font-size: 2rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
}

.queue-lead {
  margin: 4px 0 0;
  color: rgba(var(--v-theme-on-background), 0.72);
}

.queue-refresh {
  font-weight: 600;
}

/* ---- toolbar */
.queue-toolbar {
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

.queue-toolbar__search {
  flex: 1 1 280px;
  min-width: 220px;
  max-width: 420px;
}

.queue-toolbar__end {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.queue-count {
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

/* a search narrows the list: the count says so in the accent colour */
.queue-count--filtered {
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.queue-progress {
  margin-bottom: 16px;
  border-radius: 4px;
}

/* ---- loading and empty */
.queue-skeleton {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.queue-skeleton__row {
  height: 72px;
  border-radius: 12px;
  background: rgba(var(--v-theme-on-background), 0.06);
}

.queue-empty {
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

.queue-empty__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.queue-empty__text {
  margin: 0;
  font-weight: 600;
}

.queue-empty__hint {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

/* "no match": both sentences in one paragraph, the second on its own line in the hint's look */
.queue-empty__text .queue-empty__hint {
  display: block;
  margin-top: 8px;
  font-weight: 400;
}

/* ---- the table, on the dashboard's card look */
.queue .queue-table {
  border-radius: 12px;
  box-shadow: 0 1px 2px rgba(var(--v-theme-on-surface), 0.04), 0 4px 12px rgba(var(--v-theme-on-surface), 0.04);
}

.v-theme--dark .queue .queue-table,
.v-theme--dark .queue-toolbar {
  border-color: rgba(var(--v-theme-on-surface), 0.12);
  box-shadow: none;
}

.queue .queue-table thead th {
  padding-top: 12px;
  padding-bottom: 12px;
  background: rgba(var(--v-theme-on-surface), 0.03);
}

.queue .queue-table tbody tr {
  transition: background-color 0.15s ease;
}

/* only while it is a table: below 960px the rows stack and the cells carry no padding of their own */
@media (min-width: 960px) {
  .queue .queue-table tbody td {
    padding-top: 14px;
    padding-bottom: 14px;
  }
}

.queue-complaint {
  line-height: 1.45;
}

.queue-meta {
  margin-top: 4px;
}

.queue-place {
  margin-top: 2px;
}

/*
  Two facts on one quiet line, separated by a middle dot (silent for screen readers). The line reaches 1.25em into
  the cell's left padding and that strip is clipped, so a fact that wraps to a new line starts without a dot.
*/
.queue-facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  margin-left: -1.25em;
  clip-path: inset(0 0 0 1.25em);
}

.queue-facts > :first-child {
  margin-left: 1.25em;
}

.queue-facts > * + *::before {
  display: inline-block;
  width: 1.25em;
  content: '·';
  content: '·' / '';
  text-align: center;
}

.queue-primary {
  font-weight: 600;
}

/* the status: a badge whose icon and tint carry the status colour; the text stays in the body colour */
.queue-status {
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

/* 16px here rather than size="16": the prop writes an inline width onto every row */
.queue-status .v-icon {
  flex: none;
  color: rgb(var(--tone));
  font-size: 16px;
}

.queue-status--primary { --tone: var(--v-theme-primary); }
.queue-status--secondary { --tone: var(--v-theme-secondary); }
.queue-status--warning { --tone: var(--v-theme-warning); }
.queue-status--error { --tone: var(--v-theme-error); }

/* from 1280px every badge has room for one line; narrower, a badge that wraps keeps a tidy shape */
@media (min-width: 1280px) {
  .queue-status {
    white-space: nowrap;
  }
}

@media (max-width: 1279.98px) {
  .queue-status {
    border-radius: 8px;
  }
}

@media (max-width: 599.98px) {
  .queue-toolbar__search {
    flex: 1 1 100%;
    max-width: none;
  }

  .queue-toolbar__end {
    margin-left: 0;
  }

  .queue-title {
    font-size: 1.75rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .queue .queue-table tbody tr {
    transition: none;
  }
}
</style>
