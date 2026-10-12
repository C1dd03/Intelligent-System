<!--
  Confirm / Correct / Refer, or -- while the suggestion is hidden for blind
  labelling -- the reviewer's own category (blind_label) / Refer. The
  department shown under "Will go to" is read from the categories map
  (GET /api/categories) and the fallback department; the backend decides and
  stores it. The payload is exactly { decision, final_category?, correction_note? }:
  the reviewer comes from the token. One decision is sent at most once: the
  buttons stay disabled from the click until the parent's save has finished.
-->
<template>
  <v-card variant="outlined" data-testid="decision-form">
    <v-card-title class="text-subtitle-1">{{ withheld ? 'Your label' : 'Your decision' }}</v-card-title>
    <v-card-text>
      <v-radio-group v-model="decision" :label="withheld ? 'Label' : 'Decision'" hide-details class="mb-3">
        <template v-if="withheld">
          <v-radio value="blind_label" label="Choose the category yourself" data-testid="radio-blind_label" />
        </template>
        <template v-else>
          <v-radio value="confirmed" :disabled="!canConfirm" data-testid="radio-confirmed">
            <template #label>
              <span>Confirm the suggested category<span v-if="suggested"> ({{ suggested }})</span></span>
            </template>
          </v-radio>
          <v-radio value="corrected" label="Correct to another category" data-testid="radio-corrected" />
        </template>
        <v-radio value="referred" label="Refer for manual handling (no category)" data-testid="radio-referred" />
      </v-radio-group>

      <v-select
        v-if="decision === 'corrected' || decision === 'blind_label'"
        v-model="finalCategory"
        :items="selectableCategories"
        :label="decision === 'blind_label' ? 'Category' : 'Corrected category'"
        :hint="decision === 'blind_label' ? BLIND_HINT : undefined"
        :persistent-hint="decision === 'blind_label'"
        clearable
        data-testid="category-select"
      />

      <p v-if="willGoTo" class="mb-3 mt-2" data-testid="will-go-to">
        <strong>Will go to:</strong> {{ willGoTo }}
        <span class="text-medium-emphasis">(from the routing table; the backend records this)</span>
      </p>

      <v-textarea v-model="note" label="Correction note (optional)" rows="2" auto-grow counter="1000" maxlength="1000" data-testid="note" />

      <div class="d-flex flex-wrap ga-2">
        <v-btn color="primary" variant="flat" :disabled="!canSubmit || locked" :loading="locked" data-testid="open-confirm" @click="dialog = true">
          {{ decision === 'blind_label' ? 'Save label' : 'Save decision' }}
        </v-btn>
      </div>
    </v-card-text>

    <v-dialog v-model="dialog" max-width="520">
      <v-card>
        <v-card-title>Confirm your {{ decision === 'blind_label' ? 'label' : 'decision' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="existingReviews > 0" type="warning" variant="tonal" density="compact" class="mb-3" data-testid="dialog-repeat-warning">
            This complaint already has {{ existingReviews }} {{ existingReviews === 1 ? 'review' : 'reviews' }}. Saving adds another review
            record; earlier reviews stay unchanged, and this one becomes the current outcome.
          </v-alert>
          <p class="mb-1"><strong>{{ decision === 'blind_label' ? 'Label' : 'Decision' }}:</strong> {{ decisionLabel(decision ?? '') }}</p>
          <p class="mb-1"><strong>Final category:</strong> {{ summaryCategory }}</p>
          <p class="mb-1"><strong>Will go to:</strong> {{ willGoTo ?? '—' }}</p>
          <p v-if="note" class="mb-0"><strong>Note:</strong> {{ note }}</p>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">Back</v-btn>
          <v-btn color="primary" variant="flat" :disabled="locked" data-testid="send-decision" @click="send">Save</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<script setup lang="ts">
import type { CategoryEntry, Decision, PredictionRecord, ReviewRequest } from '~/types';
import { decisionLabel } from '~/utils/format';

const BLIND_HINT = "Choose the category yourself; the model's suggestion is hidden so your label stays independent.";

const props = withDefaults(defineProps<{
  prediction: PredictionRecord | null;
  withheld: boolean;
  categories: CategoryEntry[];
  fallbackDepartment: string | null;
  busy?: boolean;
  /** reviews already stored for this complaint (Issue C: a new one is added, not replaced) */
  existingReviews?: number;
}>(), { busy: false, existingReviews: 0 });
const emit = defineEmits<{ submit: [payload: ReviewRequest] }>();

const decision = ref<Decision | null>(null);
const finalCategory = ref<string | null>(null);
const note = ref('');
const dialog = ref(false);
/** set on Save, cleared when the parent's save finishes: one click, one request */
const sending = ref(false);
const locked = computed(() => props.busy || sending.value);
watch(() => props.busy, (busy, wasBusy) => { if (wasBusy && !busy) sending.value = false; });

const suggested = computed(() => (props.withheld ? null : props.prediction?.predicted_category ?? null));
const canConfirm = computed(() => !props.withheld && !!suggested.value);
/** blind labelling offers all ten categories; correcting offers the nine others */
const selectableCategories = computed(() => props.categories.map((c) => c.category).filter((c) => props.withheld || c !== suggested.value));

const departmentOf = (category: string | null): string | null => props.categories.find((c) => c.category === category)?.department ?? null;
const willGoTo = computed(() => {
  if (decision.value === 'confirmed' && suggested.value) return departmentOf(suggested.value);
  if ((decision.value === 'corrected' || decision.value === 'blind_label') && finalCategory.value) return departmentOf(finalCategory.value);
  if (decision.value === 'referred') return props.fallbackDepartment ?? 'Needs Manual Review';
  return null;
});
const summaryCategory = computed(() => {
  if (decision.value === 'confirmed') return suggested.value ?? '—';
  if (decision.value === 'corrected' || decision.value === 'blind_label') return finalCategory.value ?? '—';
  return 'none (referred)';
});
const canSubmit = computed(() => {
  if (decision.value === 'confirmed') return canConfirm.value;
  if (decision.value === 'corrected') return !props.withheld && !!finalCategory.value;
  if (decision.value === 'blind_label') return props.withheld && !!finalCategory.value;
  return decision.value === 'referred';
});

function send(): void {
  if (!decision.value || !canSubmit.value || locked.value) return;
  sending.value = true;
  const payload: ReviewRequest = { decision: decision.value };
  if ((decision.value === 'corrected' || decision.value === 'blind_label') && finalCategory.value) payload.final_category = finalCategory.value;
  if (note.value.trim()) payload.correction_note = note.value;
  dialog.value = false;
  emit('submit', payload);
}
</script>
