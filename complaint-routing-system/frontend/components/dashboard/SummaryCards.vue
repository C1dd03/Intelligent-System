<!-- Queue and decision figures. The override rate is labelled for what it is; no model-performance figure exists here. -->
<template>
  <v-row dense>
    <v-col v-for="card in cards" :key="card.label" cols="6" sm="4" md="3">
      <v-card variant="tonal" :color="card.color" class="pa-3 h-100">
        <div class="text-caption text-medium-emphasis">{{ card.label }}</div>
        <div class="text-h5" :data-testid="card.testId">{{ card.value }}</div>
      </v-card>
    </v-col>
    <v-col cols="12">
      <v-card variant="outlined" class="pa-3">
        <div class="text-caption text-medium-emphasis">
          Override rate: share of reviewed complaints where the reviewer changed the category or department
        </div>
        <div class="text-h5" data-testid="override-rate">{{ overrideRate }}</div>
      </v-card>
    </v-col>
  </v-row>
</template>

<script setup lang="ts">
import type { DashboardSummary } from '~/types';
import { NO_VALUE } from '~/utils/confidence';

const props = defineProps<{ summary: DashboardSummary }>();

const cards = computed(() => [
  { label: 'Complaints', value: props.summary.complaints, color: 'primary', testId: 'complaints' },
  { label: 'Pending review', value: props.summary.pending, color: 'warning', testId: 'pending' },
  { label: 'Reviewed', value: props.summary.reviewed, color: 'success', testId: 'reviewed' },
  { label: 'Confirmed', value: props.summary.decisions.confirmed, color: 'success', testId: 'confirmed' },
  { label: 'Corrected', value: props.summary.decisions.corrected, color: 'primary', testId: 'corrected' },
  { label: 'Referred', value: props.summary.decisions.referred, color: 'secondary', testId: 'referred' },
  { label: 'Blind-assigned', value: props.summary.blind_assigned, color: 'secondary', testId: 'blind' },
  { label: 'Excluded reviews', value: props.summary.excluded, color: 'secondary', testId: 'excluded' },
]);

const overrideRate = computed(() =>
  props.summary.override_rate === null || props.summary.override_rate === undefined ? NO_VALUE : `${(props.summary.override_rate * 100).toFixed(1)} %`,
);
</script>
