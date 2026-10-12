<!--
  Submit a complaint (decision G4). The text is sent exactly as typed, with
  channel 'web'. The receipt shows a reference and the time only: nothing is
  routed until a staff member decides, so no suggestion is shown here.
-->
<template>
  <div>
    <h1 class="text-h5 mb-4">Submit a complaint</h1>

    <v-card v-if="receipt" variant="tonal" color="success" class="pa-4" data-testid="receipt" role="status">
      <h2 class="text-h6 mb-2">Received — a staff member will review it.</h2>
      <p class="mb-1">Reference: <span class="receipt-ref" data-testid="receipt-ref">{{ receipt.complaint.complaint_id }}</span></p>
      <p class="mb-3">Submitted: <LocalTime :iso="receipt.complaint.submitted_at_utc" /></p>
      <v-btn color="primary" variant="flat" data-testid="submit-another" @click="reset">Submit another</v-btn>
    </v-card>

    <form v-else @submit.prevent="submit">
      <ApiErrorAlert :error="error" />
      <v-textarea
        v-model="text"
        label="Describe the problem"
        rows="6"
        auto-grow
        :error="overLimit"
        :hint="counter"
        persistent-hint
        data-testid="complaint-text"
      />
      <div class="d-flex justify-space-between align-center flex-wrap ga-2 mt-3">
        <span class="text-caption" :class="{ 'text-error': overLimit }" data-testid="counter">{{ counter }}</span>
        <v-btn type="submit" color="primary" variant="flat" :disabled="!canSubmit || busy" :loading="busy" data-testid="submit">Submit</v-btn>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
import type { SubmitResult } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';
import { codePointLength, isBlank, MAX_COMPLAINT_TEXT_CHARS } from '~/utils/text';

definePageMeta({ access: 'public', title: 'Submit a complaint' });

const api = useApi();
const text = ref('');
const busy = ref(false);
const error = ref<ApiError | null>(null);
const receipt = ref<SubmitResult | null>(null);

const length = computed(() => codePointLength(text.value));
const overLimit = computed(() => length.value > MAX_COMPLAINT_TEXT_CHARS);
const counter = computed(() => `${length.value} / ${MAX_COMPLAINT_TEXT_CHARS} characters`);
const canSubmit = computed(() => !isBlank(text.value) && !overLimit.value);

async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  error.value = null;
  busy.value = true;
  try {
    // exactly as typed: never trimmed
    receipt.value = await api.submitComplaint({ text: text.value, channel: 'web' });
  } catch (e) {
    error.value = isApiError(e) ? e : { status: 0, messages: ['Submission failed.'] };
  } finally {
    busy.value = false;
  }
}

function reset(): void {
  receipt.value = null;
  text.value = '';
  error.value = null;
}
</script>
