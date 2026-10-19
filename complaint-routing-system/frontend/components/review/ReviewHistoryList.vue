<!--
  Every review of a complaint, oldest first, as stored; the latest is marked
  as the current outcome. Blind labels are shown as such, never as
  "Confirmed". A forward shows the office it went to, a rejection its reason.
  The super administrator also gets the data-quality controls (label quality,
  and a one-way exclusion with a required reason); everyone sees their state.
-->
<template>
  <v-card variant="outlined" data-testid="review-history">
    <v-card-title class="text-subtitle-1">Reviews ({{ reviews.length }})</v-card-title>
    <v-card-text v-if="!reviews.length" class="text-medium-emphasis">No review yet.</v-card-text>
    <v-list v-else density="compact" lines="three">
      <v-list-item v-for="(r, i) in reviews" :key="r.review_id" :data-testid="`review-${r.review_id}`">
        <template #prepend>
          <v-chip size="small" :color="chipColor(r)" variant="flat" class="mr-2" data-testid="review-label">{{ reviewLabel(r) }}</v-chip>
        </template>
        <v-list-item-title>
          <template v-if="r.decision === 'forwarded'">Sent to {{ r.final_department }}</template>
          <template v-else-if="r.decision === 'rejected'">Not a valid complaint ({{ r.final_department }})</template>
          <template v-else>{{ r.final_category ?? 'No category' }} → {{ r.final_department }}</template>
          <v-chip v-if="r.override && (r.decision === 'confirmed' || r.decision === 'corrected')" size="x-small" color="warning" variant="outlined" class="ml-1">Override</v-chip>
          <v-chip v-if="i === reviews.length - 1" size="x-small" color="primary" variant="outlined" class="ml-1" data-testid="current-outcome">Current outcome</v-chip>
        </v-list-item-title>
        <v-list-item-subtitle>
          <LocalTime :iso="r.reviewed_at_utc" /> · by <span :title="r.reviewer_id">{{ reviewerLabel(r.reviewer_id, currentUserId) }}</span>
          <span v-if="r.correction_note"> · “{{ r.correction_note }}”</span>
        </v-list-item-subtitle>
        <div class="d-flex flex-wrap align-center ga-2 mt-1">
          <v-chip size="x-small" variant="tonal" data-testid="label-quality-chip">{{ labelQualityLabel(r.label_quality) }}</v-chip>
          <v-chip v-if="r.excluded" size="x-small" color="error" variant="flat" data-testid="excluded-chip">Excluded: {{ r.exclusion_reason }}</v-chip>
          <template v-if="canEdit">
            <v-select
              :model-value="r.label_quality"
              :items="LABEL_QUALITIES"
              item-title="title"
              item-value="value"
              label="Label quality"
              density="compact"
              hide-details
              style="max-width: 320px"
              :disabled="busy"
              :data-testid="`label-quality-${r.review_id}`"
              @update:model-value="(q: LabelQuality) => q !== r.label_quality && emit('setQuality', r.review_id, q)"
            />
            <v-btn v-if="!r.excluded" size="small" variant="text" color="error" :disabled="busy" :data-testid="`open-exclude-${r.review_id}`" @click="openExclude(r)">
              Exclude from datasets
            </v-btn>
          </template>
        </div>
      </v-list-item>
    </v-list>

    <v-dialog v-model="excludeOpen" max-width="480">
      <v-card v-if="excluding">
        <v-card-title>Exclude this review from datasets</v-card-title>
        <v-card-text>
          <v-alert type="warning" variant="tonal" density="compact" class="mb-3" data-testid="exclude-warning">Exclusion cannot be undone.</v-alert>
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
  </v-card>
</template>

<script setup lang="ts">
import type { LabelQuality, ReviewRecord } from '~/types';
import { LABEL_QUALITIES, labelQualityLabel, reviewerLabel, reviewLabel } from '~/utils/format';

withDefaults(defineProps<{ reviews: ReviewRecord[]; currentUserId: string | null | undefined; canEdit?: boolean; busy?: boolean }>(), {
  canEdit: false, busy: false,
});
const emit = defineEmits<{ setQuality: [reviewId: string, quality: LabelQuality]; exclude: [reviewId: string, reason: string] }>();

const chipColor = (r: ReviewRecord): string => {
  if (!r.suggestion_shown) return 'info';
  return ({ confirmed: 'success', corrected: 'primary', referred: 'secondary', forwarded: 'info', rejected: 'error' } as Record<string, string>)[r.decision] ?? 'default';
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
