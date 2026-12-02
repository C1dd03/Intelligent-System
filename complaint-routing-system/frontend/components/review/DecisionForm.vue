<!--
  A reviewer's or department admin's decision on a complaint that is with their office:
    Approve  - "this complaint is ours": the suggested category if it belongs to
               the office, or another of the office's own categories (sent as
               confirmed / corrected). While the suggestion is hidden for blind
               labelling, the reviewer or department admin picks the category themselves (blind_label).
    Forward  - "this belongs to another office": pick the office; it chooses the
               category when it approves. An optional note goes with it.
    Reject   - "not a valid complaint" (false, a joke, spam): a reason is required.
               The complaint is kept, never deleted.
  The office whose categories are offered is the account's office; an account
  without an office (from before offices were required) may pick any category.
  The payload is { decision, final_category?, forward_to?, correction_note? };
  the reviewer comes from the token. One decision is sent at most once: the
  buttons stay disabled from the click until the parent's save has finished.
-->
<template>
  <section class="review-panel" aria-labelledby="decision-heading" data-testid="decision-form">
    <h2 id="decision-heading" class="review-section-title">Your decision</h2>
    <p v-if="!ownCategories.length" class="review-quiet mb-2" data-testid="no-own-categories">
      No category belongs to {{ office }}: forward the complaint to the office it belongs to, or reject it.
    </p>
    <v-radio-group v-model="action" label="What should happen with this complaint?" hide-details class="decision-options">
      <v-radio :value="approveValue" :disabled="!ownCategories.length" :data-testid="`radio-${approveValue}`">
        <template #label>
          <span>{{ withheld ? 'Approve: choose the category yourself' : `Approve: it is for ${office ?? 'this office'}` }}</span>
        </template>
      </v-radio>
      <v-radio value="forwarded" label="Forward to another office" data-testid="radio-forwarded" />
      <v-radio value="rejected" label="Reject: not a valid complaint (false, a joke, spam)" data-testid="radio-rejected" />
    </v-radio-group>

    <v-select
      v-if="action === approveValue"
      v-model="category"
      class="decision-field"
      :items="ownCategories"
      label="Category"
      :hint="withheld ? BLIND_HINT : categoryHint"
      persistent-hint
      :menu-props="{ contentClass: 'review-module' }"
      data-testid="category-select"
    />
    <v-select
      v-if="action === 'forwarded'"
      v-model="target"
      class="decision-field"
      :items="forwardTargets"
      label="Office to send it to"
      hint="That office decides the category when it approves the complaint."
      persistent-hint
      :menu-props="{ contentClass: 'review-module' }"
      data-testid="office-select"
    />

    <p v-if="outcome" class="decision-result" data-testid="will-go-to">
      <strong>Result:</strong> {{ outcome }}
    </p>

    <v-textarea
      v-if="action"
      v-model="note"
      class="decision-field"
      :label="noteLabel"
      rows="2"
      auto-grow
      counter="1000"
      maxlength="1000"
      :error-messages="action === 'rejected' && noteTouched && !note.trim() ? ['A reason is required to reject a complaint.'] : []"
      data-testid="note"
      @blur="noteTouched = true"
    />

    <div class="decision-actions">
      <p v-if="!action" class="review-quiet" data-testid="decision-help">Choose what should happen to continue.</p>
      <v-btn :color="actionColor" variant="flat" :disabled="!canSubmit || locked" :loading="locked" data-testid="open-confirm" @click="dialog = true">
        {{ buttonLabel }}
      </v-btn>
    </div>

    <v-dialog v-model="dialog" max-width="520" content-class="review-module">
      <v-card>
        <v-card-title>Confirm your decision</v-card-title>
        <v-card-text>
          <v-alert v-if="existingReviews > 0" type="warning" variant="tonal" density="compact" class="mb-4" data-testid="dialog-repeat-warning">
            This complaint already has {{ existingReviews }} {{ existingReviews === 1 ? 'review' : 'reviews' }}. Saving adds another review
            record; earlier reviews stay unchanged, and this one becomes the current outcome.
          </v-alert>
          <p class="mb-2"><strong>Decision:</strong> {{ actionLabel }}</p>
          <p v-if="action === approveValue" class="mb-2"><strong>Category:</strong> {{ category ?? '—' }}</p>
          <p v-if="action === 'forwarded'" class="mb-2"><strong>To:</strong> {{ target ?? '—' }}</p>
          <p class="mb-2"><strong>Result:</strong> {{ outcome ?? '—' }}</p>
          <p v-if="note.trim()" class="mb-0"><strong>{{ action === 'rejected' ? 'Reason' : 'Note' }}:</strong> {{ note }}</p>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">Back</v-btn>
          <v-btn :color="actionColor" variant="flat" :disabled="locked" data-testid="send-decision" @click="send">{{ buttonLabel }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<script setup lang="ts">
import type { CategoryEntry, PredictionRecord, ReviewRequest } from '~/types';

const BLIND_HINT = "Choose the category yourself; the model's suggestion is hidden so your label stays independent.";

type Action = 'approve' | 'blind_label' | 'forwarded' | 'rejected';

const props = withDefaults(defineProps<{
  prediction: PredictionRecord | null;
  withheld: boolean;
  categories: CategoryEntry[];
  /** every office (department) name, for forwarding */
  departments: string[];
  /** the signed-in staff member's office; null for an account without one */
  office: string | null;
  /** the office the complaint is with now */
  currentOffice: string;
  busy?: boolean;
  /** reviews already stored for this complaint (Issue C: a new one is added, not replaced) */
  existingReviews?: number;
}>(), { busy: false, existingReviews: 0 });
const emit = defineEmits<{ submit: [payload: ReviewRequest] }>();

const approveValue = computed<Action>(() => (props.withheld ? 'blind_label' : 'approve'));
const action = ref<Action | null>(null);
const category = ref<string | null>(null);
const target = ref<string | null>(null);
const note = ref('');
const noteTouched = ref(false);
const dialog = ref(false);
/** set on Save, cleared when the parent's save finishes: one click, one request */
const sending = ref(false);
const locked = computed(() => props.busy || sending.value);
watch(() => props.busy, (busy, wasBusy) => { if (wasBusy && !busy) sending.value = false; });

const suggested = computed(() => (props.withheld ? null : props.prediction?.predicted_category ?? null));
/** the office's own categories; every category for an account without an office */
const ownCategories = computed(() => props.categories.filter((c) => !props.office || c.department === props.office).map((c) => c.category));
const forwardTargets = computed(() => props.departments.filter((d) => d !== props.currentOffice));
const departmentOf = (name: string | null): string | null => props.categories.find((c) => c.category === name)?.department ?? null;

// approving starts from the suggestion when it is one of the office's categories
watch(action, (a) => {
  if (a === 'approve' && category.value === null && suggested.value && ownCategories.value.includes(suggested.value)) category.value = suggested.value;
});

const categoryHint = computed(() => {
  if (!suggested.value) return 'The model suggested no category.';
  return ownCategories.value.includes(suggested.value)
    ? `The model suggested ${suggested.value}.`
    : `The model suggested ${suggested.value}, which belongs to ${departmentOf(suggested.value)}; forward it there if that is right.`;
});
const noteLabel = computed(() => ({
  rejected: 'Reason (required): why this is not a valid complaint',
  forwarded: 'Note for the receiving office (optional)',
}[action.value as string] ?? 'Note (optional)'));
const actionLabel = computed(() => ({
  approve: 'Approve', blind_label: 'Approve (your own category)', forwarded: 'Forward to another office', rejected: 'Reject',
}[action.value as string] ?? '—'));
const buttonLabel = computed(() => ({
  approve: 'Approve', forwarded: 'Forward', rejected: 'Reject complaint', blind_label: 'Save label',
}[action.value as string] ?? 'Save decision'));
const actionColor = computed(() => (action.value === 'rejected' ? 'error' : 'primary'));
const outcome = computed(() => {
  if ((action.value === 'approve' || action.value === 'blind_label') && category.value) {
    return `Approved for ${departmentOf(category.value) ?? props.office}, category ${category.value}.`;
  }
  if (action.value === 'forwarded' && target.value) return `Moves to the queue of ${target.value}.`;
  if (action.value === 'rejected') return `Marked as rejected. It stays on record with ${props.currentOffice}; nothing is deleted.`;
  return null;
});
const canSubmit = computed(() => {
  if (action.value === 'approve' || action.value === 'blind_label') return !!category.value && ownCategories.value.includes(category.value);
  if (action.value === 'forwarded') return !!target.value && target.value !== props.currentOffice;
  if (action.value === 'rejected') return !!note.value.trim();
  return false;
});

function send(): void {
  if (!action.value || !canSubmit.value || locked.value) return;
  sending.value = true;
  let payload: ReviewRequest;
  if (action.value === 'approve') {
    payload = category.value === suggested.value ? { decision: 'confirmed' } : { decision: 'corrected', final_category: category.value };
  } else if (action.value === 'blind_label') {
    payload = { decision: 'blind_label', final_category: category.value };
  } else if (action.value === 'forwarded') {
    payload = { decision: 'forwarded', forward_to: target.value };
  } else {
    payload = { decision: 'rejected' };
  }
  if (note.value.trim()) payload.correction_note = note.value;
  dialog.value = false;
  emit('submit', payload);
}
</script>
