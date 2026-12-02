<!--
  Every review of a complaint, oldest first, as stored; the latest is marked
  as the current outcome. Blind labels are shown as such, never as
  "Confirmed". A forward shows the office it went to, a rejection its reason.
  Notes and titles wrap and are always shown in full.
  The super administrator also gets the data-quality controls (label quality,
  and a one-way exclusion with a required reason); everyone sees their state.
-->
<template>
  <section class="review-panel" aria-labelledby="reviews-heading" data-testid="review-history">
    <h2 id="reviews-heading" class="review-section-title">Reviews ({{ reviews.length }})</h2>
    <p v-if="!reviews.length" class="review-quiet">No review yet.</p>
    <ol v-else class="review-route">
      <li v-for="(r, i) in reviews" :key="r.review_id" class="review-route__item" :data-testid="`review-${r.review_id}`">
        <div class="review-route__head">
          <v-chip size="small" :color="chipColor(r)" variant="flat" data-testid="review-label">{{ reviewLabel(r) }}</v-chip>
          <span>
            <template v-if="r.decision === 'forwarded'">Sent to {{ r.final_department }}</template>
            <template v-else-if="r.decision === 'rejected'">Not a valid complaint ({{ r.final_department }})</template>
            <template v-else>{{ r.final_category ?? 'No category' }} → {{ r.final_department }}</template>
          </span>
          <v-chip v-if="r.override && (r.decision === 'confirmed' || r.decision === 'corrected')" size="small" color="warning" variant="outlined">Override</v-chip>
          <v-chip v-if="i === reviews.length - 1" size="small" color="primary" variant="outlined" data-testid="current-outcome">Current outcome</v-chip>
        </div>
        <p class="review-quiet mt-2">
          <LocalTime :iso="r.reviewed_at_utc" /> · by <span :title="r.reviewer_id">{{ reviewerLabel(r.reviewer_id, currentUserId) }}</span>
        </p>
        <p v-if="r.correction_note" class="review-route__note" data-testid="review-note"><strong>{{ r.decision === 'rejected' ? 'Reason:' : 'Note:' }}</strong> {{ r.correction_note }}</p>
        <div class="review-route__meta">
          <v-chip size="small" variant="tonal" data-testid="label-quality-chip">{{ labelQualityLabel(r.label_quality) }}</v-chip>
          <v-chip v-if="r.excluded" size="small" color="error" variant="flat" data-testid="excluded-chip">Excluded: {{ r.exclusion_reason }}</v-chip>
          <template v-if="canEdit">
            <v-select
              class="review-route__quality"
              :model-value="r.label_quality"
              :items="LABEL_QUALITIES"
              item-title="title"
              item-value="value"
              label="Label quality"
              hide-details
              :menu-props="{ contentClass: 'review-module' }"
              :disabled="busy"
              :data-testid="`label-quality-${r.review_id}`"
              @update:model-value="(q: LabelQuality) => q !== r.label_quality && emit('setQuality', r.review_id, q)"
            />
            <v-btn v-if="!r.excluded" variant="text" color="error" :disabled="busy" :data-testid="`open-exclude-${r.review_id}`" @click="openExclude(r)">
              Exclude from datasets
            </v-btn>
          </template>
        </div>
      </li>
    </ol>

    <v-dialog v-model="excludeOpen" max-width="480" content-class="review-module">
      <v-card v-if="excluding">
        <v-card-title>Exclude this review from datasets</v-card-title>
        <v-card-text>
          <v-alert type="warning" variant="tonal" density="compact" class="mb-4" data-testid="exclude-warning">Exclusion cannot be undone.</v-alert>
          <v-textarea
            v-model="reason"
            label="Reason (required)"
            rows="2"
            auto-grow
            counter="500"
            maxlength="500"
            :error-messages="reasonTouched && !reasonValid ? ['A reason is required.'] : []"
            data-testid="exclude-reason"
            @blur="reasonTouched = true"
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="excludeOpen = false">Cancel</v-btn>
          <v-btn color="error" variant="flat" :disabled="!reasonValid || busy" data-testid="send-exclude" @click="sendExclude">Exclude</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<script setup lang="ts">
import type { LabelQuality, ReviewRecord } from '~/types';
import { LABEL_QUALITIES, labelQualityLabel, reviewerLabel, reviewLabel } from '~/utils/format';

withDefaults(defineProps<{ reviews: ReviewRecord[]; currentUserId: string | null | undefined; canEdit?: boolean; busy?: boolean }>(), {
  canEdit: false, busy: false,
});
const emit = defineEmits<{ setQuality: [reviewId: string, quality: LabelQuality]; exclude: [reviewId: string, reason: string] }>();

const chipColor = (r: ReviewRecord): string => {
  if (!r.suggestion_shown) return 'primary';
  return ({ confirmed: 'success', corrected: 'primary', referred: 'secondary', forwarded: 'primary', rejected: 'error' } as Record<string, string>)[r.decision] ?? 'default';
};

const excludeOpen = ref(false);
const excluding = ref<ReviewRecord | null>(null);
const reason = ref('');
const reasonTouched = ref(false);
const reasonValid = computed(() => /\S/.test(reason.value));

function openExclude(r: ReviewRecord): void {
  excluding.value = r;
  reason.value = '';
  reasonTouched.value = false;
  excludeOpen.value = true;
}
function sendExclude(): void {
  if (!excluding.value || !reasonValid.value) return;
  emit('exclude', excluding.value.review_id, reason.value);
  excludeOpen.value = false;
}
</script>
