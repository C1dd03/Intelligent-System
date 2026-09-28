<!-- Suggested vs final counts per category, drawn with v-progress-linear (no chart library). -->
<template>
  <v-card variant="outlined">
    <v-card-title class="text-subtitle-1">Per category</v-card-title>
    <v-card-text class="table-scroll">
      <table class="category-table" aria-label="Suggested and final counts per category">
        <thead>
          <tr><th scope="col">Category</th><th scope="col">Suggested (latest prediction)</th><th scope="col">Final (latest review)</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.category">
            <th scope="row">{{ row.category }}</th>
            <td>
              <div class="d-flex align-center ga-2">
                <v-progress-linear :model-value="pct(row.predicted)" color="primary" height="10" rounded :aria-label="`${row.category}: ${row.predicted} suggested`" />
                <span class="count">{{ row.predicted }}</span>
              </div>
            </td>
            <td>
              <div class="d-flex align-center ga-2">
                <v-progress-linear :model-value="pct(row.final)" color="success" height="10" rounded :aria-label="`${row.category}: ${row.final} final`" />
                <span class="count">{{ row.final }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import type { CategoryCounts } from '~/types';

const props = defineProps<{ rows: CategoryCounts[] }>();
const max = computed(() => Math.max(1, ...props.rows.flatMap((r) => [r.predicted, r.final])));
const pct = (n: number): number => (n / max.value) * 100;
</script>

<style scoped>
.category-table { width: 100%; border-collapse: collapse; min-width: 560px; }
.category-table th, .category-table td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid rgba(128, 128, 128, 0.25); }
.category-table td { width: 40%; }
.count { min-width: 2.5ch; text-align: right; font-variant-numeric: tabular-nums; }
</style>
