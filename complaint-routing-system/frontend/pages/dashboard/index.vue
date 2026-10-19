<!-- Read-only figures from GET /api/dashboard/summary. No model-performance figure exists here (evaluation is a later step). -->
<template>
  <div>
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-4">
      <h1 class="text-h5">Dashboard</h1>
      <v-btn variant="text" :prepend-icon="mdiRefresh" :loading="loading" @click="load">Refresh</v-btn>
    </div>
    <ApiErrorAlert :error="error" />
    <template v-if="summary">
      <SummaryCards :summary="summary" class="mb-4" />
      <CategoryBars :rows="summary.by_category" class="mb-4" />
      <v-card variant="outlined" class="pa-4">
        <h2 class="text-subtitle-1 mb-2">Model versions seen</h2>
        <p v-if="!summary.model_versions_seen.length" class="text-medium-emphasis mb-0">No prediction stored yet.</p>
        <ul v-else class="pl-4 mb-2">
          <li v-for="v in summary.model_versions_seen" :key="v" class="mono">{{ v }}</li>
        </ul>
        <p class="text-caption text-medium-emphasis mb-0">Dataset versions exported: {{ summary.dataset_versions }}. These figures describe the queue and the reviewers' decisions; the model's quality is evaluated separately in a later step.</p>
      </v-card>
    </template>
  </div>
</template>

<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';

import type { DashboardSummary } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';

definePageMeta({ access: ['reviewer', 'superadmin'], title: 'Dashboard' });

const api = useApi();
const summary = ref<DashboardSummary | null>(null);
const loading = ref(false);
const error = ref<ApiError | null>(null);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    summary.value = await api.dashboardSummary();
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Could not load the dashboard.'] };
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>
