<!-- The review screen: the complaint as typed, its location, the model's suggestion, and the human decision (reviewers only; admins and superadmins supervise). -->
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
            <v-chip v-if="record.blind" size="x-small" color="info" variant="tonal" class="ml-1" data-testid="blind-chip">Blind labelling</v-chip>
          </p>
        </v-card-text>
      </v-card>

      <LocationDetails :location="record.complaint.location" />

      <SuggestionPanel :prediction="record.prediction" :withheld="record.prediction_withheld" />

      <v-alert v-if="!record.prediction && !record.prediction_withheld" type="warning" variant="tonal" class="mb-4">
        <div class="d-flex flex-wrap align-center ga-2 justify-space-between">
          <span>This complaint has no stored prediction. You can retry the classification; the complaint itself is saved.</span>
          <v-btn color="warning" variant="flat" :loading="busy" :disabled="busy" data-testid="retry" @click="retry">Retry classification</v-btn>
        </div>
      </v-alert>
      <div v-if="isAdmin" class="d-flex flex-wrap ga-2 mb-4">
        <v-btn v-if="record.prediction_withheld" variant="outlined" :loading="busy" :disabled="busy" data-testid="reveal" @click="reveal">
          Reveal suggestion (admin)
        </v-btn>
        <v-btn v-if="canAssignBlind" variant="outlined" color="info" :disabled="busy" data-testid="open-assign-blind" @click="assignOpen = true">
          Assign to blind labelling
        </v-btn>
      </div>
      <v-alert v-if="isAdmin" type="info" variant="tonal" density="compact" class="mb-4" data-testid="admin-readonly">
        Administrators do not record decisions; the department reviewers do. You can reveal a hidden suggestion, assign blind labelling and
        set label quality or exclusions below.
      </v-alert>

      <ApiErrorAlert :error="actionError" />

      <v-card v-if="justSaved" variant="tonal" color="success" class="pa-4 mb-4" role="status" data-testid="saved">
        <h2 class="text-h6 mb-2">{{ justSaved.suggestion_shown ? 'Decision saved' : 'Label saved' }}</h2>
        <p v-if="!justSaved.suggestion_shown && justSaved.decision !== 'referred'" class="mb-1" data-testid="blind-outcome">
          {{ justSaved.decision === 'confirmed' ? "Your label matched the model's suggestion." : "Your label differed from the model's suggestion." }}
        </p>
        <p class="mb-1"><strong>{{ reviewLabel(justSaved) }}</strong> · final category: {{ justSaved.final_category ?? 'none' }} · final department: {{ justSaved.final_department }}
          <v-chip v-if="justSaved.override" size="small" color="warning" variant="flat" class="ml-2">Override</v-chip>
        </p>
        <v-btn color="primary" variant="flat" to="/review" class="mt-2">Back to queue</v-btn>
      </v-card>

      <template v-else-if="!isAdmin && (record.prediction || record.prediction_withheld)">
        <v-alert v-if="record.reviews.length" type="warning" variant="tonal" class="mb-4" data-testid="repeat-warning">
          <p class="mb-1">
            <strong>This complaint already has {{ record.reviews.length }} {{ record.reviews.length === 1 ? 'review' : 'reviews' }}.</strong>
            The current outcome is the latest one:
            <span data-testid="current-outcome-summary">{{ latestSummary }}</span>.
          </p>
          <p class="mb-0">
            Saving another decision adds a new review record. Earlier reviews are kept unchanged in the history below, and the newest
            review becomes the current outcome.
          </p>
        </v-alert>
        <DecisionForm
          class="mb-4"
          :prediction="record.prediction"
          :withheld="record.prediction_withheld"
          :categories="categories"
          :fallback-department="fallbackDepartment"
          :busy="busy"
          :existing-reviews="record.reviews.length"
          @submit="decide"
        />
      </template>

      <ReviewHistoryList
        :reviews="record.reviews"
        :current-user-id="auth.user?.user_id"
        :can-edit="isAdmin"
        :busy="busy"
        @set-quality="setQuality"
        @exclude="exclude"
      />

      <v-dialog v-model="assignOpen" max-width="480">
        <v-card>
          <v-card-title>Assign to blind labelling?</v-card-title>
          <v-card-text>
            Reviewers will label this complaint without seeing the model's suggestion until the first decision is saved. An assignment
            cannot be undone.
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn variant="text" @click="assignOpen = false">Cancel</v-btn>
            <v-btn color="info" variant="flat" :disabled="busy" data-testid="send-assign-blind" @click="assignBlind">Assign</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { mdiArrowLeft } from '@mdi/js';

import type { ComplaintRecord, LabelQuality, ReviewRecord, ReviewRequest } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';
import { formatLocal, reviewLabel } from '~/utils/format';
import { isAdministrator } from '~/utils/policy';

definePageMeta({ access: ['reviewer', 'admin'], title: 'Review complaint' });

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
const assignOpen = ref(false);

// admins and superadmins supervise; only reviewers decide
const isAdmin = computed(() => isAdministrator(auth.role));
const canAssignBlind = computed(() => !!record.value && !record.value.blind && !!record.value.prediction && record.value.reviews.length === 0);
const latestSummary = computed(() => {
  const r = record.value?.latest_review;
  if (!r) return '';
  return `${reviewLabel(r)}, ${r.final_category ?? 'no category'} → ${r.final_department}, ${formatLocal(r.reviewed_at_utc)}`;
});

const asError = (e: unknown, fallback: string): ApiError => (isApiError(e) ? e : { status: 0, messages: [fallback] });

async function load(): Promise<void> {
  loading.value = true;
  loadError.value = null;
  try {
    const [rec] = await Promise.all([api.getComplaint(id.value), loadCategories()]);
    record.value = rec;
  } catch (e) {
    const err = asError(e, 'Could not load the complaint.');
    loadError.value = err.status === 404 ? { status: 404, messages: ['Complaint not found.'] }
      : err.status === 403 ? { status: 403, messages: ['This complaint is not routed to your department.'] } : err;
  } finally {
    loading.value = false;
  }
}

/** Runs one action at a time: a second click while one is saving does nothing (Issue C). */
async function act(fallback: string, action: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  actionError.value = null;
  busy.value = true;
  try {
    await action();
  } catch (e) {
    const err = asError(e, fallback);
    actionError.value = err.status === 404 ? { status: 404, messages: ['Not found.'] } : err;
  } finally {
    busy.value = false;
  }
}

const decide = (payload: ReviewRequest) => act('Saving the decision failed.', async () => {
  record.value = await api.review(id.value, payload);
  justSaved.value = record.value.latest_review ?? null;
});

async function retry(): Promise<void> {
  await act('Retry failed.', async () => {
    record.value = await api.retryPrediction(id.value);
  });
  const status = actionError.value?.status;
  if (status === 503) actionError.value = { status: 503, messages: ['The classification service is unavailable. The complaint is saved; try again later.'] };
  else if (status === 502) actionError.value = { status: 502, messages: ["The classification service's answer failed the consistency checks. The complaint is saved; try again later."] };
}

const reveal = () => act('Reveal failed.', async () => {
  record.value = await api.getComplaint(id.value, true);
});

const assignBlind = () => {
  assignOpen.value = false;
  return act('Assigning to blind labelling failed.', async () => {
    record.value = await api.assignBlind(id.value);
  });
};

const replaceReview = (updated: ReviewRecord): void => {
  if (!record.value) return;
  const reviews = record.value.reviews.map((r) => (r.review_id === updated.review_id ? updated : r));
  record.value = { ...record.value, reviews, latest_review: reviews[reviews.length - 1] ?? null };
};
const setQuality = (reviewId: string, quality: LabelQuality) => act('Setting the label quality failed.', async () => {
  replaceReview(await api.setLabelQuality(reviewId, quality));
});
const exclude = (reviewId: string, reason: string) => act('Excluding the review failed.', async () => {
  replaceReview(await api.excludeReview(reviewId, reason));
});

onMounted(load);
</script>
