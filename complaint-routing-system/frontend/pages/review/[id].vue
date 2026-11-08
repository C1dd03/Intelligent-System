<!--
  The complaint screen: the complaint as typed, its location, the model's suggestion, and the office's decision
  (approve, forward to another office, or reject). Only a reviewer or department admin of the office the complaint is with now
  decides; the super administrator views everything read-only.
-->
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
      <v-alert v-if="forwardedHere" type="info" variant="tonal" class="mb-4" data-testid="forwarded-note">
        Forwarded to <strong>{{ forwardedHere.final_department }}</strong> on <LocalTime :iso="forwardedHere.reviewed_at_utc" />.
        <template v-if="forwardedHere.correction_note"><br>Note: {{ forwardedHere.correction_note }}</template>
      </v-alert>
      <v-alert v-if="rejected" type="error" variant="tonal" class="mb-4" data-testid="rejected-note">
        <strong>Rejected</strong> by {{ rejected.final_department }} as not a valid complaint
        (<LocalTime :iso="rejected.reviewed_at_utc" />). Reason: {{ rejected.correction_note }}
      </v-alert>

      <div v-if="isSuper" class="d-flex flex-wrap ga-2 mb-4">
        <v-btn v-if="record.prediction_withheld" variant="outlined" :loading="busy" :disabled="busy" data-testid="reveal" @click="reveal">
          Reveal suggestion
        </v-btn>
        <v-btn v-if="canAssignBlind" variant="outlined" color="info" :disabled="busy" data-testid="open-assign-blind" @click="assignOpen = true">
          Assign to blind labelling
        </v-btn>
      </div>
      <v-alert v-if="isSuper" type="info" variant="tonal" density="compact" class="mb-4" data-testid="admin-readonly">
        The super administrator views complaints and decisions; the reviewers and department admins decide. You can reveal a hidden suggestion, assign blind
        labelling and set label quality or exclusions below.
      </v-alert>
      <v-alert v-else-if="otherOffice" type="info" variant="tonal" density="compact" class="mb-4" data-testid="not-your-queue">
        This complaint is now with <strong>{{ currentOffice }}</strong>; only that office can decide it.
      </v-alert>

      <ApiErrorAlert :error="actionError" />

      <v-card v-if="justSaved" variant="tonal" color="success" class="pa-4 mb-4" role="status" data-testid="saved">
        <h2 class="text-h6 mb-2">{{ savedTitle }}</h2>
        <p v-if="isBlindLabel(justSaved)" class="mb-1" data-testid="blind-outcome">
          {{ justSaved.decision === 'confirmed' ? "Your label matched the model's suggestion." : "Your label differed from the model's suggestion." }}
        </p>
        <p class="mb-1"><strong>{{ reviewLabel(justSaved) }}</strong> · category: {{ justSaved.final_category ?? 'none' }} · office: {{ justSaved.final_department }}
          <v-chip v-if="justSaved.override && (justSaved.decision === 'confirmed' || justSaved.decision === 'corrected')" size="small" color="warning" variant="flat" class="ml-2">Override</v-chip>
        </p>
        <v-btn color="primary" variant="flat" to="/review" class="mt-2">Back to queue</v-btn>
      </v-card>

      <template v-else-if="canDecide">
        <v-alert v-if="decisions.length" type="warning" variant="tonal" class="mb-4" data-testid="repeat-warning">
          <p class="mb-1">
            <strong>This complaint already has {{ decisions.length }} {{ decisions.length === 1 ? 'decision' : 'decisions' }}.</strong>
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
          :departments="departments.map((d) => d.name)"
          :office="auth.user?.department_name ?? null"
          :current-office="currentOffice"
          :busy="busy"
          :existing-reviews="decisions.length"
          @submit="decide"
        />
      </template>

      <ReviewHistoryList
        :reviews="record.reviews"
        :current-user-id="auth.user?.user_id"
        :can-edit="isSuper"
        :busy="busy"
        @set-quality="setQuality"
        @exclude="exclude"
      />

      <v-dialog v-model="assignOpen" max-width="480">
        <v-card>
          <v-card-title>Assign to blind labelling?</v-card-title>
          <v-card-text>
            Reviewers and department admins will label this complaint without seeing the model's suggestion until the first decision is saved (forwarding
            it to another office is not a decision). An assignment cannot be undone.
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
import { isOfficeRole, isSuperadmin } from '~/utils/policy';

definePageMeta({ access: ['reviewer', 'department_admin', 'superadmin'], title: 'Review complaint' });

const route = useRoute();
const api = useApi();
const auth = useAuthStore();
const { categories, departments, fallbackDepartment, load: loadCategories } = useCategories();

const id = computed(() => String(route.params.id));
const record = ref<ComplaintRecord | null>(null);
const loading = ref(false);
const busy = ref(false);
const loadError = ref<ApiError | null>(null);
const actionError = ref<ApiError | null>(null);
const justSaved = ref<ReviewRecord | null>(null);
const assignOpen = ref(false);

// the super administrator views; office staff (reviewers, department admins) decide
const isSuper = computed(() => isSuperadmin(auth.role));
const canAssignBlind = computed(() => !!record.value && !record.value.blind && !!record.value.prediction && record.value.reviews.length === 0);
/** reviews that decided something: a forward only moves the complaint between offices */
const decisions = computed(() => (record.value?.reviews ?? []).filter((r) => r.decision !== 'forwarded'));
/** the office the complaint is with now (the backend decides who may act; this only shapes the page) */
const currentOffice = computed(() => record.value?.latest_review?.final_department
  ?? record.value?.prediction?.predicted_department ?? auth.user?.department_name ?? fallbackDepartment.value ?? '');
const otherOffice = computed(() => isOfficeRole(auth.role) && !!auth.user?.department_name && currentOffice.value !== auth.user.department_name);
const canDecide = computed(() => isOfficeRole(auth.role) && !otherOffice.value && !!record.value && (!!record.value.prediction || record.value.prediction_withheld));
const forwardedHere = computed(() => (record.value?.status === 'pending' && record.value.latest_review?.decision === 'forwarded' ? record.value.latest_review : null));
const rejected = computed(() => (record.value?.latest_review?.decision === 'rejected' ? record.value.latest_review : null));
const isBlindLabel = (r: ReviewRecord): boolean => !r.suggestion_shown && (r.decision === 'confirmed' || r.decision === 'corrected');
const savedTitle = computed(() => {
  const r = justSaved.value;
  if (!r) return '';
  if (r.decision === 'forwarded') return `Forwarded to ${r.final_department}`;
  if (r.decision === 'rejected') return 'Complaint rejected';
  return isBlindLabel(r) ? 'Label saved' : 'Approved';
});
const latestSummary = computed(() => {
  const r = decisions.value[decisions.value.length - 1];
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
      : err.status === 403 ? { status: 403, messages: ['This complaint was never routed or forwarded to your office.'] } : err;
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
