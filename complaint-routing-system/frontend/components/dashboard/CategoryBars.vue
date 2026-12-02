<!--
  Suggested (latest prediction) and final (latest review) counts per category, largest first: a table with one
  line per category, each number followed by a bar on one shared scale (suggested outlined, final solid). The
  column headers carry the legend's swatches; the bars are aria-hidden, the numbers are the data. Plain elements,
  no chart library. Categories with nothing in either column are named in one line below the chart. Below 600px
  each row stacks: the category, then its two labelled bars.
-->
<template>
  <section class="dashboard-card dashboard-area--category category">
    <h2 class="dashboard-h2">Per category</h2>
    <p v-if="!shown.length" class="category__empty" data-testid="category-empty">No complaints yet.</p>
    <template v-else>
      <table class="category-table" role="table" aria-label="Suggested and final counts per category">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">Category</th>
            <th scope="col" role="columnheader">
              <span class="category-swatch category-bar--suggested" aria-hidden="true" />Suggested (latest prediction)
            </th>
            <th scope="col" role="columnheader">
              <span class="category-swatch category-bar--final" aria-hidden="true" />Final (latest review)
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <tr v-for="row in shown" :key="row.category" role="row">
            <th scope="row" role="rowheader">{{ row.category }}</th>
            <td v-for="col in COLUMNS" :key="col.key" role="cell" :data-label="col.label">
              <div class="category-cell">
                <span class="category-count">{{ fmt(row[col.key]) }}</span>
                <span class="category-track" aria-hidden="true">
                  <span v-if="row[col.key] > 0" class="category-bar" :class="`category-bar--${col.style}`" :style="{ width: share(row[col.key]) }" />
                </span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="empty.length" class="category__zero" data-testid="category-zero">No complaints in: {{ empty.join(', ') }}.</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import type { CategoryCounts } from '~/types';

const COLUMNS = [
  { key: 'predicted', label: 'Suggested', style: 'suggested' },
  { key: 'final', label: 'Final', style: 'final' },
] as const;

const props = defineProps<{ rows: CategoryCounts[] }>();
const fmt = (n: number): string => n.toLocaleString();

/** the categories with something in either column, largest suggestion first, then final, then name */
const shown = computed(() => props.rows.filter((r) => r.predicted > 0 || r.final > 0)
  .sort((a, b) => b.predicted - a.predicted || b.final - a.final || a.category.localeCompare(b.category)));
const empty = computed(() => props.rows.filter((r) => r.predicted === 0 && r.final === 0).map((r) => r.category));
/** one scale for both columns: the largest value is the full width */
const max = computed(() => Math.max(1, ...shown.value.flatMap((r) => [r.predicted, r.final])));
const share = (n: number): string => `${(n / max.value) * 100}%`;
</script>

<style scoped>
.category__empty {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
}

.category-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.category-table th,
.category-table td {
  padding: 6px 8px;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  text-align: left;
  vertical-align: middle;
}

.category-table thead th {
  padding-top: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.3;
}

.category-table thead th:first-child {
  width: 36%;
}

.category-table tbody tr:last-child th,
.category-table tbody tr:last-child td {
  border-bottom: 0;
}

.category-table tbody tr {
  transition: background-color 0.15s ease;
}

.category-table tbody tr:hover {
  background: rgba(var(--v-theme-on-surface), 0.03);
}

.category-table tbody th {
  font-size: 0.9375rem;
  font-weight: 500;
  line-height: 1.3;
}

.category-swatch {
  display: inline-block;
  width: 18px;
  height: 10px;
  margin-right: 8px;
  border-radius: 3px;
  vertical-align: 0;
}

.category-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.category-count {
  flex: none;
  min-width: 4.5ch;
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  text-align: right;
}

.category-track {
  flex: 1 1 auto;
  min-width: 0;
  height: 10px;
}

/* a small count still reads as a bar, never as a "0" */
.category-bar {
  display: block;
  box-sizing: border-box;
  min-width: 8px;
  height: 100%;
  border-radius: 4px;
  transition: width 0.2s ease;
}

.category-bar--suggested {
  border: 2px solid rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.18);
}

.category-bar--final {
  background: rgb(var(--v-theme-primary));
}

.category__zero {
  margin: 12px 0 0;
  padding-top: 12px;
  border-top: 1px dashed rgba(var(--v-border-color), var(--v-border-opacity));
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

/* phones: the name on its own line, then the two labelled bars; the roles keep the table semantics */
@media (max-width: 599.98px) {
  .category-table,
  .category-table tbody,
  .category-table tr,
  .category-table th,
  .category-table td {
    display: block;
  }

  .category-table thead {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .category-table tr {
    padding: 8px 0;
    border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  }

  .category-table tbody th,
  .category-table td {
    padding: 4px 0;
    border-bottom: 0;
  }

  .category-table tbody th {
    font-weight: 600;
  }

  .category-table td[data-label] {
    display: grid;
    grid-template-columns: 80px minmax(0, 1fr);
    align-items: center;
  }

  .category-table td[data-label]::before {
    color: rgba(var(--v-theme-on-surface), 0.72);
    content: attr(data-label);
    font-size: 0.875rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .category-bar,
  .category-table tbody tr {
    transition: none;
  }
}
</style>
