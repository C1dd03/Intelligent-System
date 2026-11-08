<!-- Reviewed complaints: the prediction and the human decision side by side. -->
<template>
  <div>
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-4">
      <h1 class="text-h5">History</h1>
      <v-btn variant="text" :prepend-icon="mdiRefresh" :loading="loading" @click="load">Refresh</v-btn>
    </div>
    <ApiErrorAlert :error="error" />

    <div class="d-flex flex-wrap ga-4 align-center mb-3">
      <v-select v-model="decisionFilter" :items="decisionItems" label="Decision" density="compact" hide-details style="max-width: 220px" />
      <v-checkbox v-model="overrideOnly" label="Override only" density="compact" hide-details />
      <span class="text-caption text-medium-emphasis">{{ filtered.length }} of {{ records.length }} shown</span>
    </div>

    <v-card variant="outlined" class="table-scroll">
      <v-table density="compact" hover>
        <thead>
          <tr>
            <th scope="col">Submitted</th>
            <th scope="col">Complaint</th>
            <th scope="col">Suggested category</th>
            <th scope="col">Suggested department</th>
            <th scope="col">Confidence</th>
            <th scope="col">Decision</th>
            <th scope="col">Final category</th>
            <th scope="col">Final department</th>
            <th scope="col">Override</th>
            <th scope="col">Reviewer</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!loading && !filtered.length"><td colspan="10" class="text-center text-medium-emphasis py-6">No reviewed complaints match.</td></tr>
          <tr v-for="r in filtered" :key="r.complaint.complaint_id" class="history-row" tabindex="0" @click="open(r)" @keydown.enter="open(r)">
            <td class="text-no-wrap"><LocalTime :iso="r.complaint.submitted_at_utc" /></td>
            <td>{{ excerpt(r.complaint.raw_text, 80) }}</td>
            <td>{{ r.prediction?.predicted_category ?? 'No suggestion' }}</td>
            <td>{{ r.prediction?.predicted_department ?? '—' }}</td>
            <td>{{ r.prediction ? describeConfidence(r.prediction).value : '—' }}</td>
            <td>
              <template v-if="r.latest_review">
                <span data-testid="history-decision">{{ reviewLabel(r.latest_review) }}</span>
                <div class="d-flex flex-wrap ga-1 mt-1">
                  <v-chip size="x-small" variant="tonal" data-testid="history-label-quality">{{ labelQualityLabel(r.latest_review.label_quality) }}</v-chip>
                  <v-chip v-if="r.latest_review.excluded" size="x-small" color="error" variant="flat" :title="r.latest_review.exclusion_reason ?? ''" data-testid="history-excluded">Excluded</v-chip>
                </div>
              </template>
              <span v-else>—</span>
            </td>
            <td>{{ r.latest_review?.final_category ?? 'none' }}</td>
            <td>{{ r.latest_review?.final_department ?? '—' }}</td>
            <td><v-chip v-if="r.latest_review?.override" size="x-small" color="warning" variant="flat">Override</v-chip><span v-else class="text-medium-emphasis">no</span></td>
            <td><span v-if="r.latest_review" :title="r.latest_review.reviewer_id">{{ reviewerLabel(r.latest_review.reviewer_id, auth.user?.user_id) }}</span></td>
          </tr>
        </tbody>
      </v-table>
    </v-card>
    <p class="text-caption text-medium-emphasis mt-2">Showing the 500 most recent reviewed complaints.</p>
  </div>
</template>

<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';

import type { ComplaintRecord } from '~/types';
import { describeConfidence } from '~/utils/confidence';
import { isApiError, type ApiError } from '~/utils/errors';
import { labelQualityLabel, reviewerLabel, reviewLabel } from '~/utils/format';
import { excerpt } from '~/utils/text';

definePageMeta({ access: ['reviewer', 'department_admin', 'superadmin'], title: 'History' });

const api = useApi();
const auth = useAuthStore();
const records = ref<ComplaintRecord[]>([]);
const loading = ref(false);
const error = ref<ApiError | null>(null);
const decisionFilter = ref<'all' | 'confirmed' | 'corrected' | 'rejected' | 'referred'>('all');
const overrideOnly = ref(false);
const decisionItems = [
  { title: 'All decisions', value: 'all' }, { title: 'Approved', value: 'confirmed' }, { title: 'Approved (category changed)', value: 'corrected' },
  { title: 'Rejected', value: 'rejected' }, { title: 'Referred', value: 'referred' },
];

const filtered = computed(() => records.value.filter((r) => {
  const latest = r.latest_review;
  if (!latest) return false;
  if (decisionFilter.value !== 'all' && latest.decision !== decisionFilter.value) return false;
  if (overrideOnly.value && !latest.override) return false;
  return true;
}));

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    records.value = await api.listComplaints('reviewed', 500);
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Could not load the history.'] };
  } finally {
    loading.value = false;
  }
}
const open = (r: ComplaintRecord) => navigateTo(`/review/${r.complaint.complaint_id}`);
onMounted(load);
</script>

<style scoped>
.history-row { cursor: pointer; }
</style>
