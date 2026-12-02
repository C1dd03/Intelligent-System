<!--
  The model's suggestion, presented as what it is: a suggestion, not a routing
  decision. The confidence label says what kind of number it is, the threshold
  comes from the prediction itself, and the manual-review reason is verbatim.
-->
<template>
  <section class="review-panel" aria-labelledby="suggestion-heading" data-testid="suggestion-panel">
    <h2 id="suggestion-heading" class="review-section-title">
      <v-icon :icon="mdiRobotOutline" aria-hidden="true" class="mr-2" />
      Model suggestion (not yet routed)
    </h2>
    <v-alert v-if="withheld" type="info" color="primary" variant="tonal" density="compact" data-testid="blind-notice">
      The suggestion is hidden for blind labelling, so your label stays independent of the model. Choose the category
      yourself below; the suggestion is shown once a decision is saved.
    </v-alert>
    <v-alert v-else-if="!prediction" type="warning" variant="tonal" density="compact">No prediction has been stored for this complaint.</v-alert>
    <template v-else>
      <dl class="review-details">
        <dt>Suggested category</dt>
        <dd data-testid="suggested-category">{{ prediction.predicted_category ?? 'No category suggested' }}</dd>
        <dt>{{ confidence.label }}</dt>
        <dd data-testid="confidence-value">{{ confidence.value }}</dd>
        <dt>Suggested office</dt>
        <dd data-testid="suggested-department">{{ prediction.predicted_department }}</dd>
        <dt>Manual review</dt>
        <dd>
          <template v-if="prediction.needs_manual_review">
            <v-chip color="warning" size="small" variant="flat" :prepend-icon="mdiAlertOutline" data-testid="manual-review-chip">Needs manual review</v-chip>
            <div v-if="prediction.review_reason" class="mt-2" data-testid="review-reason">{{ prediction.review_reason }}</div>
          </template>
          <span v-else data-testid="confident-text">Confident suggestion (at or above the {{ prediction.threshold_used }} threshold)</span>
        </dd>
      </dl>
      <p class="review-quiet mt-2" data-testid="model-version">Model {{ prediction.model_version }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { mdiAlertOutline, mdiRobotOutline } from '@mdi/js';

import type { PredictionRecord } from '~/types';
import { describeConfidence } from '~/utils/confidence';

const props = defineProps<{ prediction: PredictionRecord | null; withheld: boolean }>();
const confidence = computed(() => describeConfidence(props.prediction));
</script>
