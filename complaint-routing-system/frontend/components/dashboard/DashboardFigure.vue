<!--
  One figure inside a <dl>, drawn as a card: an optional icon in the figure's tone, the label, then the number
  alone in a dd that carries the test id (formatted with the browser's separators), an optional note on its own
  line, and anything in the slot (an action leading to the complaints behind it, placed beside the number).
  The tone is a theme colour name.
-->
<template>
  <div class="figure" :class="`figure--${tone}`">
    <dt class="figure__label">
      <span v-if="icon" class="figure__icon" aria-hidden="true"><v-icon :icon="icon" size="20" /></span>
      <span>{{ label }}</span>
    </dt>
    <dd class="figure__value" :data-testid="testid">{{ shown }}</dd>
    <dd v-if="note" class="figure__note" :data-testid="`${testid}-note`">{{ note }}</dd>
    <slot />
  </div>
</template>

<script setup lang="ts">
const props = withDefaults(defineProps<{
  label: string;
  value: number | string;
  testid: string;
  note?: string | null;
  icon?: string | null;
  tone?: 'primary' | 'secondary' | 'success' | 'warning' | 'error' | 'neutral';
}>(), { note: null, icon: null, tone: 'neutral' });
const shown = computed(() => (typeof props.value === 'number' ? props.value.toLocaleString() : props.value));
</script>

<style scoped>
.figure {
  --tone: var(--v-theme-on-surface);
  display: grid;
  grid-template-areas:
    "label label"
    "value action"
    "note note";
  grid-template-rows: auto auto 1fr;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
  min-width: 0;
  padding: 16px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}

.figure--primary { --tone: var(--v-theme-primary); }
.figure--secondary { --tone: var(--v-theme-secondary); }
.figure--success { --tone: var(--v-theme-success); }
.figure--warning { --tone: var(--v-theme-warning); }
.figure--error { --tone: var(--v-theme-error); }

.figure__label {
  grid-area: label;
  display: flex;
  align-items: center;
  gap: 8px;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.3;
}

.figure__icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: rgba(var(--tone), 0.14);
  color: rgb(var(--tone));
}

.figure__value {
  grid-area: value;
  margin: 8px 0 0;
  font-size: var(--figure-number, 2rem);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.15;
}

.figure__note {
  grid-area: note;
  align-self: start;
  margin: 4px 0 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
  line-height: 1.4;
}
</style>
