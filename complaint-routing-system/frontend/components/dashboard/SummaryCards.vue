<!--
  Queue and decision figures. The override rate is labelled for what it is; no
  model-performance figure exists here. Approved (confirmed / corrected),
  Rejected and Referred count every latest decision by its stored value; a
  complaint forwarded to another office is still awaiting a decision; the
  breakdown below separates decisions made with the model's suggestion visible
  from blind labels, which are independent human labels and never a
  confirmation of a visible suggestion.
-->
<template>
  <v-row dense>
    <v-col v-for="card in cards" :key="card.label" cols="6" sm="4" md="3">
      <v-card variant="tonal" :color="card.color" class="pa-3 h-100">
        <div class="text-caption text-medium-emphasis">{{ card.label }}</div>
        <div class="text-h5" :data-testid="card.testId">{{ card.value }}</div>
        <div v-if="card.note" class="text-caption text-medium-emphasis" :data-testid="`${card.testId}-note`">{{ card.note }}</div>
      </v-card>
    </v-col>
    <v-col cols="12">
      <v-card variant="outlined" class="pa-3" data-testid="decision-breakdown">
        <h2 class="text-subtitle-1 mb-2">How the decisions were made (latest review per complaint)</h2>
        <dl class="breakdown">
          <dt>With the model's suggestion visible</dt>
          <dd data-testid="with-suggestion">
            Confirmed {{ summary.with_suggestion_shown.confirmed }} · Corrected {{ summary.with_suggestion_shown.corrected }} · Referred {{ summary.with_suggestion_shown.referred }}
          </dd>
          <dt>Blind labels (suggestion hidden; independent human labels)</dt>
          <dd data-testid="blind-labels">
            Matched the model {{ summary.blind_labels.matched }} · Differed from the model {{ summary.blind_labels.differed }} · Referred {{ summary.blind_labels.referred }}
          </dd>
        </dl>
        <p class="text-caption text-medium-emphasis mt-2 mb-0">
          A blind label that matched the model is stored as "confirmed" and is included in Confirmed above, but the reviewer did not see
          the suggestion: it is an independent agreement, not an acceptance of the suggestion.
        </p>
      </v-card>
    </v-col>
    <v-col cols="12">
      <v-card variant="outlined" class="pa-3">
        <div class="text-caption text-medium-emphasis">
          Override rate: share of approved or referred complaints where the office changed the category or department (rejections not counted)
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

const blindNote = (n: number, what: string): string | null => (n > 0 ? `incl. ${n} blind ${n === 1 ? 'label' : 'labels'} that ${what}` : null);
const cards = computed(() => [
  { label: 'Complaints', value: props.summary.complaints, color: 'primary', testId: 'complaints', note: null },
  {
    label: 'Awaiting a decision', value: props.summary.pending, color: 'warning', testId: 'pending',
    // for an office: forwarded to it by another office; for every office: forwarded and waiting at the receiving office
    note: props.summary.forwarded > 0
      ? `incl. ${props.summary.forwarded} ${props.summary.department ? 'forwarded here by another office' : 'forwarded to another office'}`
      : null,
  },
  { label: 'Decided', value: props.summary.reviewed, color: 'success', testId: 'reviewed', note: null },
  { label: 'Approved: suggested category', value: props.summary.decisions.confirmed, color: 'success', testId: 'confirmed', note: blindNote(props.summary.blind_labels.matched, 'matched the model') },
  { label: 'Approved: other category', value: props.summary.decisions.corrected, color: 'primary', testId: 'corrected', note: blindNote(props.summary.blind_labels.differed, 'differed from the model') },
  { label: 'Rejected (not valid)', value: props.summary.rejected, color: 'error', testId: 'rejected', note: null },
  { label: 'Referred', value: props.summary.decisions.referred, color: 'secondary', testId: 'referred', note: props.summary.blind_labels.referred > 0 ? `incl. ${props.summary.blind_labels.referred} blind` : null },
  { label: 'Blind-assigned', value: props.summary.blind_assigned, color: 'secondary', testId: 'blind', note: null },
  { label: 'Excluded reviews', value: props.summary.excluded, color: 'secondary', testId: 'excluded', note: null },
]);

const overrideRate = computed(() =>
  props.summary.override_rate === null || props.summary.override_rate === undefined ? NO_VALUE : `${(props.summary.override_rate * 100).toFixed(1)} %`,
);
</script>

<style scoped>
.breakdown {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.25rem 1rem;
  margin: 0;
}
.breakdown dt { font-weight: 600; }
.breakdown dd { margin: 0; }
@media (max-width: 600px) {
  .breakdown { grid-template-columns: 1fr; }
}
</style>
