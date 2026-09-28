<!-- Every review of a complaint, oldest first, as stored. -->
<template>
  <v-card variant="outlined" data-testid="review-history">
    <v-card-title class="text-subtitle-1">Reviews ({{ reviews.length }})</v-card-title>
    <v-card-text v-if="!reviews.length" class="text-medium-emphasis">No review yet.</v-card-text>
    <v-list v-else density="compact" lines="two">
      <v-list-item v-for="r in reviews" :key="r.review_id">
        <template #prepend>
          <v-chip size="small" :color="chipColor(r.decision)" variant="flat" class="mr-2">{{ decisionLabel(r.decision) }}</v-chip>
        </template>
        <v-list-item-title>
          {{ r.final_category ?? 'No category' }} → {{ r.final_department }}
          <v-chip v-if="r.override" size="x-small" color="warning" variant="outlined" class="ml-1">Override</v-chip>
        </v-list-item-title>
        <v-list-item-subtitle>
          <LocalTime :iso="r.reviewed_at_utc" /> · by <span :title="r.reviewer_id">{{ reviewerLabel(r.reviewer_id, currentUserId) }}</span>
          <span v-if="r.correction_note"> · “{{ r.correction_note }}”</span>
        </v-list-item-subtitle>
      </v-list-item>
    </v-list>
  </v-card>
</template>

<script setup lang="ts">
import type { ReviewRecord } from '~/types';
import { decisionLabel, reviewerLabel } from '~/utils/format';

defineProps<{ reviews: ReviewRecord[]; currentUserId: string | null | undefined }>();

const chipColor = (decision: string): string => ({ confirmed: 'success', corrected: 'primary', referred: 'secondary' } as Record<string, string>)[decision] ?? 'default';
</script>
