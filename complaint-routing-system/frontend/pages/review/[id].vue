<!--
  The complaint screen: the complaint as typed, its location, the model's suggestion, and the office's decision
  (approve, forward to another office, or reject). Only a reviewer or department admin of the office the complaint is with now
  decides; the super administrator views everything read-only.
  From 960px the decision sits in a sticky column beside the complaint, so both are on screen together. The DOM order
  (complaint, decision, reviews) is the keyboard order at every width.
-->
<template>
  <div class="review-module">
    <div class="review-page-head">
      <h1 class="review-title">Review complaint</h1>
      <v-btn variant="text" :to="back.to" :prepend-icon="mdiArrowLeft" data-testid="back-link">{{ back.label }}</v-btn>
    </div>

    <ApiErrorAlert :error="loadError" />
    <v-progress-linear v-if="loading" indeterminate class="mb-4" aria-label="Loading" />

    <div v-if="record" class="review-screen">
      <div class="review-screen__main">
        <section class="review-panel" aria-labelledby="complaint-heading">
          <div class="review-panel__head">
            <h2 id="complaint-heading" class="review-section-title">Complaint</h2>
            <v-chip v-if="record.blind" size="small" color="primary" variant="tonal" data-testid="blind-chip">Blind labelling</v-chip>
          </div>
          <p class="pre-wrap review-text" data-testid="raw-text">{{ record.complaint.raw_text }}</p>
          <dl class="review-details">
            <dt>Reference</dt>
            <dd class="mono">{{ record.complaint.complaint_id }}</dd>
            <dt>Submitted</dt>
            <dd><LocalTime :iso="record.complaint.submitted_at_utc" /></dd>
            <dt>Channel</dt>
            <dd>{{ record.complaint.channel }}</dd>
          </dl>
        </section>

        <LocationDetails :location="record.complaint.location" />
      </div>

      <div class="review-screen__side">
        <v-alert v-if="rejected" type="error" variant="tonal" data-testid="rejected-note">
          <strong>Rejected</strong> by {{ rejected.final_department }} as not a valid complaint
          (<LocalTime :iso="rejected.reviewed_at_utc" />). Reason: {{ rejected.correction_note }}
        </v-alert>
        <v-alert v-if="forwardedHere" type="info" color="primary" variant="tonal" data-testid="forwarded-note">
          Forwarded to <strong>{{ forwardedHere.final_department }}</strong> on <LocalTime :iso="forwardedHere.reviewed_at_utc" />.
          <template v-if="forwardedHere.correction_note"><br>Note: {{ forwardedHere.correction_note }}</template>
        </v-alert>

        <v-alert v-if="isSuper" type="info" color="primary" variant="tonal" density="compact" data-testid="admin-readonly">
          The super administrator views complaints and decisions; the reviewers and department admins decide. You can reveal a hidden suggestion, assign blind
          labelling and set label quality or exclusions below.
        </v-alert>
        <v-alert v-else-if="otherOffice" type="info" color="primary" variant="tonal" density="compact" data-testid="not-your-queue">
          This complaint is now with <strong>{{ currentOffice }}</strong>; only that office can decide it.
        </v-alert>

        <SuggestionPanel :prediction="record.prediction" :withheld="record.prediction_withheld" />

        <v-alert v-if="!record.prediction && !record.prediction_withheld" type="warning" variant="tonal">
          <div class="review-retry">
            <span>This complaint has no stored prediction. You can retry the classification; the complaint itself is saved.</span>
            <v-btn color="warning" variant="flat" :loading="busy" :disabled="busy" data-testid="retry" @click="retry">Retry classification</v-btn>
          </div>
        </v-alert>

        <div v-if="isSuper && (record.prediction_withheld || canAssignBlind)" class="review-actions-row">
          <v-btn v-if="record.prediction_withheld" variant="outlined" :loading="busy" :disabled="busy" data-testid="reveal" @click="reveal">
            Reveal suggestion
          </v-btn>
          <v-btn v-if="canAssignBlind" variant="outlined" color="primary" :disabled="busy" data-testid="open-assign-blind" @click="assignOpen = true">
            Assign to blind labelling
          </v-btn>
        </div>

        <ApiErrorAlert :error="actionError" />

        <section v-if="justSaved" class="review-panel review-panel--saved" role="status" data-testid="saved">
          <h2 ref="savedHeading" class="review-section-title" tabindex="-1">{{ savedTitle }}</h2>
          <p v-if="isBlindLabel(justSaved)" class="mb-2" data-testid="blind-outcome">
            {{ justSaved.decision === 'confirmed' ? "Your label matched the model's suggestion." : "Your label differed from the model's suggestion." }}
          </p>
          <p class="mb-2"><strong>{{ reviewLabel(justSaved) }}</strong> · category: {{ justSaved.final_category ?? 'none' }} · office: {{ justSaved.final_department }}
            <v-chip v-if="justSaved.override && (justSaved.decision === 'confirmed' || justSaved.decision === 'corrected')" size="small" color="warning" variant="flat" class="ml-2">Override</v-chip>
          </p>
          <v-btn color="primary" variant="flat" :to="back.to" class="mt-2">{{ back.label }}</v-btn>
        </section>

        <template v-else-if="canDecide">
          <v-alert v-if="decisions.length" type="warning" variant="tonal" data-testid="repeat-warning">
            <p class="mb-2">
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
      </div>

      <div class="review-screen__history">
        <ReviewHistoryList
          :reviews="record.reviews"
          :current-user-id="auth.user?.user_id"
          :can-edit="isSuper"
          :busy="busy"
          @set-quality="setQuality"
          @exclude="exclude"
        />
      </div>

      <v-dialog v-model="assignOpen" max-width="480" content-class="review-module">
        <v-card>
          <v-card-title>Assign to blind labelling?</v-card-title>
          <v-card-text>
            Reviewers and department admins will label this complaint without seeing the model's suggestion until the first decision is saved (forwarding
            it to another office is not a decision). An assignment cannot be undone.
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn variant="text" @click="assignOpen = false">Cancel</v-btn>
            <v-btn color="primary" variant="flat" :disabled="busy" data-testid="send-assign-blind" @click="assignBlind">Assign</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </div>
  </div>
</template>

<script setup lang="ts">
import { mdiArrowLeft } from '@mdi/js';
import '~/assets/styles/review-module.css';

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
const savedHeading = ref<HTMLElement | null>(null);
const back = computed(() => (route.query.from === 'history' ? { to: '/history', label: 'Back to history' } : { to: '/review', label: 'Back to queue' }));

// saving closes the dialog and removes the form that had focus: move it to the result
watch(justSaved, (saved) => {
  if (!saved) return;
  savedHeading.value?.focus({ preventScroll: true });
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  savedHeading.value?.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
}, { flush: 'post' });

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
