<!--
  Where every complaint stands, as one bar: awaiting a decision, approved, rejected and (when there are any)
  referred, each as its share of all complaints, in the same colours as the figures above it. The bar is
  decoration (aria-hidden); the legend below it carries the numbers. It is drawn only when the parts add up to
  the whole; this is the page's only arithmetic.
-->
<template>
  <div class="status">
    <p v-if="summary.complaints === 0" class="status__empty" data-testid="status-empty">No complaints yet.</p>
    <template v-else-if="consistent">
      <p class="status__share" data-testid="decided-share">{{ fmt(summary.reviewed) }} of {{ fmt(summary.complaints) }} decided</p>
      <div class="status__bar" aria-hidden="true" data-testid="status-bar">
        <span
          v-for="s in segments.filter((x) => x.value > 0)" :key="s.key" class="status__segment" :class="`status--${s.key}`"
          :style="{ flexGrow: s.value }" :data-testid="`segment-${s.key}`"
        />
      </div>
      <ul class="status__legend">
        <li v-for="s in segments" :key="s.key" class="status__item">
          <span class="status__swatch" :class="`status--${s.key}`" aria-hidden="true" />
          <span class="status__name">{{ s.label }}</span>
          <span class="status__count" :data-testid="`legend-${s.key}`">{{ fmt(s.value) }}</span>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { DashboardSummary } from '~/types';

const props = defineProps<{ summary: DashboardSummary }>();
const fmt = (n: number): string => n.toLocaleString();

const segments = computed(() => {
  const s = props.summary;
  return [
    { key: 'pending', label: 'Awaiting a decision', value: s.pending },
    { key: 'approved', label: 'Approved', value: s.decisions.confirmed + s.decisions.corrected },
    { key: 'rejected', label: 'Rejected', value: s.rejected },
    ...(s.decisions.referred > 0 ? [{ key: 'referred', label: 'Referred', value: s.decisions.referred }] : []),
  ];
});
/** the parts must make up the whole, or no bar is drawn */
const consistent = computed(() => {
  const s = props.summary;
  return s.pending + s.reviewed === s.complaints && segments.value.reduce((sum, x) => sum + x.value, 0) === s.reviewed + s.pending;
});
watch(() => props.summary, () => {
  if (props.summary.complaints > 0 && !consistent.value) console.warn('dashboard: the status figures do not add up; no bar is drawn', props.summary);
}, { immediate: true });
</script>

<style scoped>
.status__empty {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.status__share {
  margin: 0 0 12px;
  font-size: 1rem;
  font-weight: 700;
}

/* the gap shows the card's surface between segments, so colour is never the only separator */
.status__bar {
  display: flex;
  gap: 2px;
  height: 16px;
  overflow: hidden;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
}

.status__segment {
  flex: 0 1 0%;
  min-width: 4px;
}

.status__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  margin: 16px 0 0;
  padding: 0;
  list-style: none;
}

.status__item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 0.875rem;
}

.status__swatch {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 4px;
}

.status__count {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

/* the same colours as the figures: awaiting warning, approved success, rejected error, referred secondary */
.status--pending { background: rgb(var(--v-theme-warning)); }
.status--approved { background: rgb(var(--v-theme-success)); }
.status--rejected { background: rgb(var(--v-theme-error)); }
.status--referred { background: rgb(var(--v-theme-secondary)); }
</style>
