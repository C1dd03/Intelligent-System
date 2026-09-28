<!--
  Confirm / Correct / Refer. The department shown under "Will go to" is read
  from the categories map (GET /api/categories) and the fallback department;
  the backend decides and stores it. The payload is exactly
  { decision, final_category?, correction_note? }: the reviewer comes from the token.
-->
<template>
  <v-card variant="outlined" data-testid="decision-form">
    <v-card-title class="text-subtitle-1">Your decision</v-card-title>
    <v-card-text>
      <v-radio-group v-model="decision" label="Decision" hide-details class="mb-3">
        <v-radio value="confirmed" :disabled="!canConfirm" data-testid="radio-confirmed">
          <template #label>
            <span>Confirm the suggested category<span v-if="suggested"> ({{ suggested }})</span></span>
          </template>
        </v-radio>
        <v-radio value="corrected" :disabled="withheld" label="Correct to another category" data-testid="radio-corrected" />
        <v-radio value="referred" label="Refer for manual handling (no category)" data-testid="radio-referred" />
      </v-radio-group>

      <v-select
        v-if="decision === 'corrected'"
        v-model="finalCategory"
        :items="selectableCategories"
        label="Corrected category"
        clearable
        data-testid="category-select"
      />

      <p v-if="willGoTo" class="mb-3" data-testid="will-go-to">
        <strong>Will go to:</strong> {{ willGoTo }}
        <span class="text-medium-emphasis">(from the routing table; the backend records this)</span>
      </p>

      <v-textarea v-model="note" label="Correction note (optional)" rows="2" auto-grow counter="1000" maxlength="1000" data-testid="note" />

      <div class="d-flex flex-wrap ga-2">
        <v-btn color="primary" variant="flat" :disabled="!canSubmit || busy" :loading="busy" data-testid="open-confirm" @click="dialog = true">
          Save decision
        </v-btn>
      </div>
    </v-card-text>

    <v-dialog v-model="dialog" max-width="480">
      <v-card>
        <v-card-title>Confirm your decision</v-card-title>
        <v-card-text>
          <p class="mb-1"><strong>Decision:</strong> {{ decisionLabel(decision ?? '') }}</p>
          <p class="mb-1"><strong>Final category:</strong> {{ summaryCategory }}</p>
          <p class="mb-1"><strong>Will go to:</strong> {{ willGoTo ?? '—' }}</p>
          <p v-if="note" class="mb-0"><strong>Note:</strong> {{ note }}</p>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">Back</v-btn>
          <v-btn color="primary" variant="flat" data-testid="send-decision" @click="send">Save</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<script setup lang="ts">
import type { CategoryEntry, Decision, PredictionRecord, ReviewRequest } from '~/types';
import { decisionLabel } from '~/utils/format';

const props = defineProps<{
  prediction: PredictionRecord | null;
  withheld: boolean;
  categories: CategoryEntry[];
  fallbackDepartment: string | null;
  busy?: boolean;
}>();
const emit = defineEmits<{ submit: [payload: ReviewRequest] }>();

const decision = ref<Decision | null>(null);
const finalCategory = ref<string | null>(null);
const note = ref('');
const dialog = ref(false);

const suggested = computed(() => (props.withheld ? null : props.prediction?.predicted_category ?? null));
const canConfirm = computed(() => !props.withheld && !!suggested.value);
const selectableCategories = computed(() => props.categories.map((c) => c.category).filter((c) => c !== suggested.value));

const willGoTo = computed(() => {
  if (decision.value === 'confirmed' && suggested.value) return props.categories.find((c) => c.category === suggested.value)?.department ?? null;
  if (decision.value === 'corrected' && finalCategory.value) return props.categories.find((c) => c.category === finalCategory.value)?.department ?? null;
  if (decision.value === 'referred') return props.fallbackDepartment ?? 'Needs Manual Review';
  return null;
});
const summaryCategory = computed(() => {
  if (decision.value === 'confirmed') return suggested.value ?? '—';
  if (decision.value === 'corrected') return finalCategory.value ?? '—';
  return 'none (referred)';
});
const canSubmit = computed(() => {
  if (decision.value === 'confirmed') return canConfirm.value;
  if (decision.value === 'corrected') return !props.withheld && !!finalCategory.value;
  return decision.value === 'referred';
});

function send(): void {
  if (!decision.value || !canSubmit.value) return;
  const payload: ReviewRequest = { decision: decision.value };
  if (decision.value === 'corrected' && finalCategory.value) payload.final_category = finalCategory.value;
  if (note.value.trim()) payload.correction_note = note.value;
  dialog.value = false;
  emit('submit', payload);
}
</script>
