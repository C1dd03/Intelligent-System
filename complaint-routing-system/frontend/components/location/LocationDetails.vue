<!--
  The location a submitter attached, for staff: a read-only map, how it was
  given, the address the submitter confirmed (from the map lookup, not
  verified), the coordinates, the device accuracy for a GPS fix, and a link to
  open the point in OpenStreetMap.
-->
<template>
  <v-card variant="outlined" class="mb-4" data-testid="location-card">
    <v-card-title class="text-subtitle-1">Location</v-card-title>
    <v-card-text>
      <p v-if="!location" class="mb-0 text-medium-emphasis" data-testid="location-none">
        The submitter did not attach a location (not about a specific place). Check the description for where it is.
      </p>
      <template v-else>
        <LocationMap readonly :model-value="point" :accuracy-m="location.accuracy_m ?? null" height="260px" aria-label="Map of the complaint location" />
        <dl class="details mt-3">
          <dt>Given by</dt>
          <dd data-testid="location-source">{{ describeSource(location.source) }}</dd>
          <dt>Approximate address</dt>
          <dd data-testid="location-label">{{ location.label ?? 'None was found when it was submitted' }}</dd>
          <dt>Coordinates</dt>
          <dd class="mono" data-testid="location-coordinates">{{ formatLatLng(point!) }}</dd>
          <template v-if="location.accuracy_m">
            <dt>Device accuracy</dt>
            <dd data-testid="location-accuracy">{{ formatAccuracy(location.accuracy_m) }}</dd>
          </template>
        </dl>
        <p class="text-caption text-medium-emphasis mt-2 mb-1">
          A GPS position is where the submitter's device was; a pin is where they placed it. Neither is verified.
        </p>
        <a :href="osmLink(point!)" target="_blank" rel="noopener noreferrer" class="text-body-2" data-testid="location-osm-link">Open in OpenStreetMap</a>
      </template>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import type { ComplaintLocation } from '~/types';
import { describeSource, formatAccuracy, formatLatLng, osmLink } from '~/utils/location';

const props = defineProps<{ location: ComplaintLocation | null | undefined }>();
const point = computed(() => (props.location ? { lat: props.location.latitude, lng: props.location.longitude } : null));
</script>

<style scoped>
.details {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
}
.details dt {
  font-weight: 600;
}
.details dd {
  margin: 0;
}
@media (max-width: 600px) {
  .details {
    grid-template-columns: 1fr;
  }
}
</style>
