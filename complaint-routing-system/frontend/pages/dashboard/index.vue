<!--
  Read-only figures from GET /api/dashboard/summary, in four sections: where complaints stand, decisions, per category,
  and data quality and model. No model-performance figure exists here (evaluation is a later step).
  The backend decides the scope: a department account gets its own office's figures, the super administrator every office's.
  The page uses the whole window width (fullWidth). From 1280px the sections form a 12-column grid that fills the window
  height (overview on top, decisions beside per category, then data quality and model); below that they stack and the
  page scrolls. The first load shows placeholders, a refresh says "Refreshing…", and a failed refresh keeps the figures
  and their time. The cards' shared styles are here, reaching the dashboard components with :deep().
-->
<template>
  <div class="dashboard-page">
    <header class="dashboard-head">
      <div class="dashboard-head__text">
        <h1 class="dashboard-title">Dashboard</h1>
        <p v-if="summary" class="dashboard-lead" data-testid="dashboard-scope">
          {{ summary.department ? `Figures for ${summary.department}: the complaints that are with your office now.` : 'Figures for every office.' }}
        </p>
      </div>
      <div class="dashboard-head__actions">
        <p v-if="loadedAt" class="dashboard-updated" role="status" data-testid="dashboard-updated">
          <v-icon :icon="mdiClockOutline" size="16" aria-hidden="true" />
          <span>{{ loading ? 'Refreshing…' : `Updated ${formatLocal(loadedAt)}` }}</span>
        </p>
        <v-btn class="dashboard-refresh" color="primary" variant="tonal" :prepend-icon="mdiRefresh" :loading="loading" @click="load">Refresh</v-btn>
      </div>
    </header>

    <ApiErrorAlert :error="error" />

    <div v-if="!summary && loading" class="dashboard-loading">
      <p class="dashboard-note" role="status" data-testid="dashboard-loading">Loading the figures…</p>
      <div class="dashboard-skeleton" aria-hidden="true">
        <span v-for="n in 4" :key="n" class="dashboard-skeleton__block" />
      </div>
    </div>

    <div v-if="summary" class="dashboard-panels" :aria-busy="loading ? 'true' : 'false'">
      <SummaryCards :summary="summary" />
      <CategoryBars :rows="summary.by_category" />
      <section class="dashboard-section dashboard-area--quality">
        <h2 class="dashboard-h2">Data quality and model</h2>
        <div class="quality" :class="{ 'quality--with-datasets': summary.dataset_versions !== null }">
          <dl class="quality__figures">
            <DashboardFigure label="Blind-assigned" :value="summary.blind_assigned" testid="blind" :icon="mdiEyeOffOutline" tone="secondary" />
            <DashboardFigure label="Excluded reviews" :value="summary.excluded" testid="excluded" :icon="mdiFilterRemoveOutline" tone="secondary" />
          </dl>
          <div v-if="summary.dataset_versions !== null" class="dashboard-card quality__datasets">
            <span class="quality__icon" aria-hidden="true"><v-icon :icon="mdiDatabaseExportOutline" size="20" /></span>
            <p data-testid="dataset-versions">Dataset versions exported: {{ summary.dataset_versions.toLocaleString() }}.</p>
          </div>
          <div class="dashboard-card quality__model">
            <h3 class="dashboard-h3">
              <v-icon :icon="mdiRobotOutline" size="20" aria-hidden="true" class="quality__model-icon" />
              Model versions seen
            </h3>
            <p v-if="!summary.model_versions_seen.length" class="mb-0">No prediction stored yet.</p>
            <ul v-else class="dashboard-versions">
              <li v-for="v in summary.model_versions_seen" :key="v" class="dashboard-version">{{ v }}</li>
            </ul>
            <p class="dashboard-note quality__closing">
              These figures describe the queue and the reviewers' decisions; the model's quality is evaluated separately in a later step.
            </p>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { mdiClockOutline, mdiDatabaseExportOutline, mdiEyeOffOutline, mdiFilterRemoveOutline, mdiRefresh, mdiRobotOutline } from '@mdi/js';

import type { DashboardSummary } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';
import { formatLocal } from '~/utils/format';

definePageMeta({ access: ['reviewer', 'department_admin', 'superadmin'], title: 'Dashboard', fullWidth: true });

const api = useApi();
const summary = ref<DashboardSummary | null>(null);
const loading = ref(false);
const error = ref<ApiError | null>(null);
/** when the figures on screen were loaded; a failed refresh keeps them, and this time */
const loadedAt = ref<string | null>(null);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    summary.value = await api.dashboardSummary();
    loadedAt.value = new Date().toISOString();
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Could not load the dashboard.'] };
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>

<style scoped>
.dashboard-page {
  --dash-gap: 16px;
  --dash-radius: 12px;
  display: flex;
  flex-direction: column;
  font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
  font-size: 1rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* ---- header */
.dashboard-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px 24px;
  margin-bottom: 16px;
}

.dashboard-head__text {
  min-width: 0;
}

.dashboard-title {
  margin: 0;
  font-size: 2rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
}

.dashboard-lead {
  margin: 4px 0 0;
  color: rgba(var(--v-theme-on-background), 0.72);
}

.dashboard-head__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.dashboard-updated {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: rgba(var(--v-theme-on-background), 0.72);
  font-size: 0.875rem;
}

.dashboard-refresh {
  font-weight: 600;
}

/* ---- loading: placeholders until the first figures arrive */
.dashboard-loading .dashboard-note {
  margin: 0 0 16px;
}

.dashboard-skeleton {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--dash-gap);
}

.dashboard-skeleton__block {
  height: 140px;
  border-radius: var(--dash-radius);
  background: rgba(var(--v-theme-on-background), 0.06);
}

/* ---- shared by the dashboard components */
.dashboard-page :deep(.dashboard-note) {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

.dashboard-page :deep(.dashboard-panels) {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.dashboard-page :deep(.dashboard-card),
.dashboard-page :deep(.figure) {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--dash-radius);
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 1px 2px rgba(var(--v-theme-on-surface), 0.04), 0 4px 12px rgba(var(--v-theme-on-surface), 0.04);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.dashboard-page :deep(.dashboard-card) {
  padding: 20px;
}

/* in dark a shadow would glow: the border and the lighter surface carry the depth instead */
.v-theme--dark .dashboard-page :deep(.dashboard-card),
.v-theme--dark .dashboard-page :deep(.figure) {
  border-color: rgba(var(--v-theme-on-surface), 0.12);
  box-shadow: none;
}

/* cards that lead somewhere answer the pointer */
.dashboard-page :deep(.figure:has(.dashboard-link):hover) {
  border-color: rgba(var(--v-theme-primary), 0.6);
  box-shadow: 0 2px 4px rgba(var(--v-theme-on-surface), 0.06), 0 8px 20px rgba(var(--v-theme-on-surface), 0.06);
}

.dashboard-page :deep(.dashboard-h2) {
  margin: 0 0 16px;
  font-size: 1.125rem;
  font-weight: 700;
  line-height: 1.3;
}

.dashboard-page :deep(.dashboard-section > .dashboard-h2) {
  margin-bottom: 8px;
  color: rgb(var(--v-theme-on-background));
}

.dashboard-page :deep(.dashboard-h3) {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  font-size: 1rem;
  font-weight: 700;
}

.dashboard-page :deep(.dashboard-link) {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding: 0 12px;
  margin-left: -12px;
  border-radius: 8px;
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
  text-decoration: none;
  transition: background-color 0.15s ease;
}

.dashboard-page :deep(.dashboard-link:hover) {
  background: rgba(var(--v-theme-primary), 0.1);
  text-decoration: underline;
}

.dashboard-page :deep(.dashboard-link:focus-visible) {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.dashboard-page :deep(.dashboard-callout) {
  display: flex;
  gap: 8px;
  margin: 16px 0 0;
  padding: 12px 16px;
  border-left: 3px solid rgb(var(--v-theme-primary));
  border-radius: 0 8px 8px 0;
  background: rgba(var(--v-theme-primary), 0.08);
  font-size: 0.875rem;
  line-height: 1.5;
}

.dashboard-page :deep(.dashboard-callout__icon) {
  flex: none;
  margin-top: 1px;
  color: rgb(var(--v-theme-primary));
}

/* ---- data quality and model */
.quality {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--dash-gap);
}

.quality__figures {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--dash-gap);
  margin: 0;
}

.quality__datasets {
  display: flex;
  align-items: center;
  gap: 12px;
}

.quality__datasets p {
  margin: 0;
  font-weight: 600;
}

.quality__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: rgba(var(--v-theme-secondary), 0.14);
  color: rgb(var(--v-theme-secondary));
}

.quality__model-icon {
  color: rgb(var(--v-theme-secondary));
}

.dashboard-versions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dashboard-version {
  padding: 4px 8px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.04);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.875rem;
}

.quality__closing {
  margin: 12px 0 0;
}

@media (min-width: 960px) {
  .quality {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }

  .quality--with-datasets {
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.8fr) minmax(0, 1.4fr);
  }
}

@media (max-width: 599.98px) {
  .dashboard-page :deep(.dashboard-card) {
    padding: 16px;
  }

  .dashboard-title {
    font-size: 1.75rem;
  }

  .quality__figures {
    grid-template-columns: minmax(0, 1fr);
  }
}

/*
  From 1280px: a 12-column grid that fills the window below the app bar, so large screens have no empty band at
  the bottom: the overview across the top, decisions (7 columns) beside per category (5), data quality and model
  below. The middle row takes the remaining height.
*/
@media (min-width: 1280px) {
  .dashboard-page {
    min-height: calc(100vh - var(--v-layout-top, 56px) - 32px);
  }

  .dashboard-page :deep(.dashboard-panels) {
    display: grid;
    flex: 1 1 auto;
    grid-template-areas:
      "stand stand stand stand stand stand stand stand stand stand stand stand"
      "decisions decisions decisions decisions decisions decisions decisions category category category category category"
      "quality quality quality quality quality quality quality quality quality quality quality quality";
    grid-template-rows: auto minmax(0, 1fr) auto;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    gap: 20px var(--dash-gap);
  }

  .dashboard-page :deep(.dashboard-area--stand) { grid-area: stand; }
  .dashboard-page :deep(.dashboard-area--decisions) { grid-area: decisions; }
  .dashboard-page :deep(.dashboard-area--category) { grid-area: category; }
  .dashboard-page :deep(.dashboard-area--quality) { grid-area: quality; }
}

@media (prefers-reduced-motion: reduce) {
  .dashboard-page :deep(.dashboard-card),
  .dashboard-page :deep(.figure),
  .dashboard-page :deep(.dashboard-link) {
    transition: none;
  }
}

/* ---- Vuetify's defaults, as fixed on the earlier pages */
.dashboard-page :deep(.v-btn) {
  min-height: 44px;
  font-size: 1rem;
  letter-spacing: normal;
  text-indent: 0;
  text-transform: none;
}

/* .v-btn sets outline: none, so the global :focus-visible rule never reaches a button */
.dashboard-page :deep(.v-btn:focus-visible) {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

/* the outline shows the focus; the overlay would lower the text contrast */
.dashboard-page :deep(.v-btn:focus-visible > .v-btn__overlay) {
  opacity: 0;
}

.dashboard-page :deep(.v-alert--variant-tonal .v-alert__content) {
  color: rgb(var(--v-theme-on-surface));
}
</style>

<style>
/* Vuetify keeps an empty scrollbar on every page; the dashboard shows one only when it really scrolls */
html:has(.dashboard-page) {
  overflow-y: auto;
}
</style>
