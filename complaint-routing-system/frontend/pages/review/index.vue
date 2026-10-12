<!-- The review queue: pending complaints, newest first. -->
<template>
  <div>
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-4">
      <h1 class="text-h5">Review queue</h1>
      <v-btn variant="text" :prepend-icon="mdiRefresh" :loading="loading" @click="load">Refresh</v-btn>
    </div>
    <ApiErrorAlert :error="error" />
    <v-card v-if="!loading && !records.length && !error" variant="tonal" class="pa-6 text-center">
      Nothing is waiting for review.
    </v-card>
    <v-card v-else variant="outlined" class="table-scroll">
      <v-table density="comfortable" hover>
        <thead>
          <tr>
            <th scope="col">Submitted</th>
            <th scope="col">Complaint</th>
            <th scope="col">Suggested category</th>
            <th scope="col">Confidence</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in records" :key="r.complaint.complaint_id" class="queue-row" tabindex="0" @click="open(r)" @keydown.enter="open(r)">
            <td class="text-no-wrap"><LocalTime :iso="r.complaint.submitted_at_utc" /></td>
            <td>{{ excerpt(r.complaint.raw_text) }}</td>
            <td>{{ suggestion(r) }}</td>
            <td>{{ confidence(r) }}</td>
            <td><v-chip size="small" variant="flat" :color="status(r).color">{{ status(r).label }}</v-chip></td>
          </tr>
        </tbody>
      </v-table>
    </v-card>
    <p class="text-caption text-medium-emphasis mt-2">Showing up to 100 pending complaints, newest first. Select a row to review it.</p>
  </div>
</template>

<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';

import type { ComplaintRecord } from '~/types';
import { describeConfidence, NO_VALUE } from '~/utils/confidence';
import { isApiError, type ApiError } from '~/utils/errors';
import { excerpt } from '~/utils/text';

definePageMeta({ access: ['reviewer', 'admin'], title: 'Review queue' });

const api = useApi();
const records = ref<ComplaintRecord[]>([]);
const loading = ref(false);
const error = ref<ApiError | null>(null);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    records.value = await api.listComplaints('pending', 100);
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Could not load the queue.'] };
  } finally {
    loading.value = false;
  }
}

const suggestion = (r: ComplaintRecord): string => {
  if (r.prediction_withheld) return 'Hidden (blind labelling)';
  if (!r.prediction) return 'No suggestion';
  return r.prediction.predicted_category ?? 'No suggestion';
};
const confidence = (r: ComplaintRecord): string => (r.prediction && !r.prediction_withheld ? describeConfidence(r.prediction).value : NO_VALUE);
const status = (r: ComplaintRecord): { label: string; color: string } => {
  if (r.prediction?.needs_manual_review) return { label: 'Needs manual review', color: 'warning' };
  if (!r.prediction && !r.prediction_withheld) return { label: 'No prediction yet', color: 'secondary' };
  return { label: 'Awaiting review', color: 'primary' };
};
const open = (r: ComplaintRecord) => navigateTo(`/review/${r.complaint.complaint_id}`);

onMounted(load);
</script>

<style scoped>
.queue-row { cursor: pointer; }
</style>
