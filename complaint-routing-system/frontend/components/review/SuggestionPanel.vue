<!--
  The model's suggestion, presented as what it is: a suggestion, not a routing
  decision. The confidence label says what kind of number it is, the threshold
  comes from the prediction itself, and the manual-review reason is verbatim.
-->
<template>
  <v-card variant="outlined" class="mb-4" data-testid="suggestion-panel">
    <v-card-title class="text-subtitle-1 d-flex align-center ga-2">
      <v-icon :icon="mdiRobotOutline" aria-hidden="true" />
      Model suggestion (not yet routed)
    </v-card-title>
    <v-card-text v-if="withheld">
      <v-alert type="info" variant="tonal" density="compact" data-testid="blind-notice">
        The suggestion is hidden for blind labelling, so your label stays independent of the model. Choose the category
        yourself below; the suggestion is shown once a decision is saved.
      </v-alert>
    </v-card-text>
    <v-card-text v-else-if="!prediction">
      <v-alert type="warning" variant="tonal" density="compact">No prediction has been stored for this complaint.</v-alert>
    </v-card-text>
    <v-card-text v-else>
      <dl class="suggestion-grid">
        <dt>Suggested category</dt>
        <dd data-testid="suggested-category">{{ prediction.predicted_category ?? 'No category suggested' }}</dd>
        <dt>{{ confidence.label }}</dt>
        <dd data-testid="confidence-value">{{ confidence.value }}</dd>
        <dt>Suggested department</dt>
        <dd data-testid="suggested-department">{{ prediction.predicted_department }}</dd>
        <dt>Manual review</dt>
        <dd>
          <template v-if="prediction.needs_manual_review">
            <v-chip color="warning" size="small" variant="flat" :prepend-icon="mdiAlertOutline" data-testid="manual-review-chip">Needs manual review</v-chip>
            <div v-if="prediction.review_reason" class="mt-1" data-testid="review-reason">{{ prediction.review_reason }}</div>
          </template>
          <span v-else data-testid="confident-text">Confident suggestion (at or above the {{ prediction.threshold_used }} threshold)</span>
        </dd>
      </dl>
      <p class="text-caption text-medium-emphasis mt-3 mb-0" data-testid="model-version">Model {{ prediction.model_version }}</p>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import { mdiAlertOutline, mdiRobotOutline } from '@mdi/js';

import type { PredictionRecord } from '~/types';
import { describeConfidence } from '~/utils/confidence';

const props = defineProps<{ prediction: PredictionRecord | null; withheld: boolean }>();
const confidence = computed(() => describeConfidence(props.prediction));
</script>

<style scoped>
.suggestion-grid {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.35rem 1rem;
  margin: 0;
}
.suggestion-grid dt { font-weight: 600; }
.suggestion-grid dd { margin: 0; }
@media (max-width: 480px) {
  .suggestion-grid { grid-template-columns: 1fr; }
}
</style>
