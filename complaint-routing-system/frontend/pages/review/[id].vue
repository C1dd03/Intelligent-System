<!-- The review screen: the complaint as typed, the model's suggestion, and the human decision. -->
<template>
  <div>
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-4">
      <h1 class="text-h5">Review complaint</h1>
      <v-btn variant="text" to="/review" :prepend-icon="mdiArrowLeft">Back to queue</v-btn>
    </div>

    <ApiErrorAlert :error="loadError" />
    <v-progress-linear v-if="loading" indeterminate class="mb-4" aria-label="Loading" />

    <template v-if="record">
      <v-card variant="outlined" class="mb-4">
        <v-card-title class="text-subtitle-1">Complaint</v-card-title>
        <v-card-text>
          <p class="pre-wrap mb-3" data-testid="raw-text">{{ record.complaint.raw_text }}</p>
          <p class="text-caption text-medium-emphasis mb-0">
            Channel {{ record.complaint.channel }} · submitted <LocalTime :iso="record.complaint.submitted_at_utc" /> · reference
            <span class="mono">{{ record.complaint.complaint_id }}</span>
          </p>
        </v-card-text>
      </v-card>

      <SuggestionPanel :prediction="record.prediction" :withheld="record.prediction_withheld" />

      <v-alert v-if="!record.prediction && !record.prediction_withheld" type="warning" variant="tonal" class="mb-4">
        <div class="d-flex flex-wrap align-center ga-2 justify-space-between">
          <span>This complaint has no stored prediction. You can retry the classification; the complaint itself is saved.</span>
          <v-btn color="warning" variant="flat" :loading="busy" :disabled="busy" data-testid="retry" @click="retry">Retry classification</v-btn>
        </div>
      </v-alert>
      <v-btn v-if="record.prediction_withheld && auth.role === 'admin'" variant="outlined" class="mb-4" :loading="busy" data-testid="reveal" @click="reveal">
        Reveal suggestion (admin)
      </v-btn>

      <ApiErrorAlert :error="actionError" />

      <v-card v-if="justSaved" variant="tonal" color="success" class="pa-4 mb-4" role="status" data-testid="saved">
        <h2 class="text-h6 mb-2">Decision saved</h2>
        <p class="mb-1"><strong>{{ decisionLabel(justSaved.decision) }}</strong> · final category: {{ justSaved.final_category ?? 'none' }} · final department: {{ justSaved.final_department }}
          <v-chip v-if="justSaved.override" size="small" color="warning" variant="flat" class="ml-2">Override</v-chip>
        </p>
        <v-btn color="primary" variant="flat" to="/review" class="mt-2">Back to queue</v-btn>
      </v-card>

      <DecisionForm
        v-else-if="record.prediction || record.prediction_withheld"
        class="mb-4"
        :prediction="record.prediction"
        :withheld="record.prediction_withheld"
        :categories="categories"
        :fallback-department="fallbackDepartment"
        :busy="busy"
        @submit="decide"
      />

      <ReviewHistoryList :reviews="record.reviews" :current-user-id="auth.user?.user_id" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { mdiArrowLeft } from '@mdi/js';

import type { ComplaintRecord, ReviewRecord, ReviewRequest } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';
import { decisionLabel } from '~/utils/format';

definePageMeta({ access: ['reviewer', 'admin'] });

const route = useRoute();
const api = useApi();
const auth = useAuthStore();
const { categories, fallbackDepartment, load: loadCategories } = useCategories();

const id = computed(() => String(route.params.id));
const record = ref<ComplaintRecord | null>(null);
const loading = ref(false);
const busy = ref(false);
const loadError = ref<ApiError | null>(null);
const actionError = ref<ApiError | null>(null);
const justSaved = ref<ReviewRecord | null>(null);

const asError = (e: unknown, fallback: string): ApiError => (isApiError(e) ? e : { status: 0, messages: [fallback] });

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = null;
  try {
    const [rec] = await Promise.all([api.getComplaint(id.value), loadCategories()]);
    record.value = rec;
  } catch (e) {
    const err = asError(e, 'Could not load the complaint.');
    loadError.value = err.status === 404 ? { status: 404, messages: ['Complaint not found.'] } : err;
  } finally {
    loading.value = false;
  }
}

async function decide(payload: ReviewRequest): Promise<void> {
  actionError.value = null;
  busy.value = true;
  try {
    record.value = await api.review(id.value, payload);
    justSaved.value = record.value.latest_review ?? null;
  } catch (e) {
    const err = asError(e, 'Saving the decision failed.');
    actionError.value = err.status === 404 ? { status: 404, messages: ['Complaint not found.'] } : err;
  } finally {
    busy.value = false;
  }
}

async function retry(): Promise<void> {
  actionError.value = null;
  busy.value = true;
  try {
    record.value = await api.retryPrediction(id.value);
  } catch (e) {
    const err = asError(e, 'Retry failed.');
    if (err.status === 503) actionError.value = { status: 503, messages: ['The classification service is unavailable. The complaint is saved; try again later.'] };
    else if (err.status === 502) actionError.value = { status: 502, messages: ["The classification service's answer failed the consistency checks. The complaint is saved; try again later."] };
    else actionError.value = err;
  } finally {
    busy.value = false;
  }
}

async function reveal(): Promise<void> {
  actionError.value = null;
  busy.value = true;
  try {
    record.value = await api.getComplaint(id.value, true);
  } catch (e) {
    actionError.value = asError(e, 'Reveal failed.');
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>
