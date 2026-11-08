<!--
  The office queue, newest first. "Awaiting decision" lists the complaints that
  are with the office now: routed there by the model or forwarded there by
  another office. "Rejected" lists those rejected as not valid. A reviewer or department admin
  sees their office only (the backend filters); the super administrator sees
  every office, read-only.
-->
<template>
  <div>
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-4">
      <div>
        <h1 class="text-h5">{{ isSuperadmin(auth.role) ? 'Complaints' : 'Office queue' }}</h1>
        <p v-if="auth.user?.department_name" class="text-body-2 text-medium-emphasis mb-0" data-testid="queue-scope">
          Complaints for <strong>{{ auth.user.department_name }}</strong>
        </p>
      </div>
      <v-btn variant="text" :prepend-icon="mdiRefresh" :loading="loading" @click="load">Refresh</v-btn>
    </div>
    <v-alert v-if="isSuperadmin(auth.role)" type="info" variant="tonal" density="compact" class="mb-4" data-testid="admin-readonly">
      You see every office's complaints read-only; the reviewers and department admins approve, forward or reject them.
    </v-alert>
    <v-tabs v-model="tab" class="mb-3" aria-label="Queue">
      <v-tab value="pending" data-testid="tab-pending">Awaiting decision</v-tab>
      <v-tab value="rejected" data-testid="tab-rejected">Rejected</v-tab>
    </v-tabs>
    <ApiErrorAlert :error="error" />
    <v-card v-if="!loading && !records.length && !error" variant="tonal" class="pa-6 text-center" data-testid="queue-empty">
      {{ tab === 'pending' ? 'Nothing is waiting for a decision.' : 'No complaints have been rejected.' }}
    </v-card>
    <v-card v-else variant="outlined" class="table-scroll">
      <v-table density="comfortable" hover>
        <thead>
          <tr>
            <th scope="col">Reference</th>
            <th scope="col">Submitted</th>
            <th scope="col">Complaint</th>
            <th scope="col">Location</th>
            <th scope="col">Suggested category</th>
            <th scope="col">Office now</th>
            <th scope="col">Confidence</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in records" :key="r.complaint.complaint_id" class="queue-row" tabindex="0"
            :data-testid="`queue-row-${r.complaint.complaint_id}`" @click="open(r)" @keydown.enter="open(r)"
          >
            <td class="mono text-no-wrap" :title="r.complaint.complaint_id">{{ shortRef(r.complaint.complaint_id) }}</td>
            <td class="text-no-wrap"><LocalTime :iso="r.complaint.submitted_at_utc" /></td>
            <td>{{ excerpt(r.complaint.raw_text) }}</td>
            <td :data-testid="`queue-location-${r.complaint.complaint_id}`">{{ where(r) }}</td>
            <td>{{ suggestion(r) }}</td>
            <td>{{ officeNow(r) }}</td>
            <td>{{ confidence(r) }}</td>
            <td><v-chip size="small" variant="flat" :color="status(r).color">{{ status(r).label }}</v-chip></td>
          </tr>
        </tbody>
      </v-table>
    </v-card>
    <p class="text-caption text-medium-emphasis mt-2">
      Showing up to 100 complaints, newest first. Select a row to open it. The suggestion is the model's; the decision is the office's.
    </p>
  </div>
</template>

<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';

import type { ComplaintRecord } from '~/types';
import { describeConfidence, NO_VALUE } from '~/utils/confidence';
import { isApiError, type ApiError } from '~/utils/errors';
import { formatLatLng } from '~/utils/location';
import { isSuperadmin } from '~/utils/policy';
import { excerpt } from '~/utils/text';

definePageMeta({ access: ['reviewer', 'department_admin', 'superadmin'], title: 'Review queue' });

const api = useApi();
const auth = useAuthStore();
const tab = ref<'pending' | 'rejected'>('pending');
const records = ref<ComplaintRecord[]>([]);
const loading = ref(false);
const error = ref<ApiError | null>(null);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    records.value = await api.listComplaints(tab.value, 100);
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Could not load the queue.'] };
  } finally {
    loading.value = false;
  }
}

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
const status = (r: ComplaintRecord): { label: string; color: string } => {
  const latest = r.latest_review?.decision;
  if (latest === 'rejected') return { label: 'Rejected', color: 'error' };
  if (latest === 'forwarded') return { label: 'Forwarded here', color: 'info' };
  if (latest === 'referred') return { label: 'Referred', color: 'warning' };
  if (r.prediction?.needs_manual_review) return { label: 'Needs manual review', color: 'warning' };
  if (!r.prediction && !r.prediction_withheld) return { label: 'No prediction yet', color: 'secondary' };
  return { label: 'Awaiting decision', color: 'primary' };
};
const open = (r: ComplaintRecord) => navigateTo(`/review/${r.complaint.complaint_id}`);

watch(tab, load);
onMounted(load);
</script>

<style scoped>
.queue-row { cursor: pointer; }
</style>
