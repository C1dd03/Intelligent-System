<!--
  The location a submitter attached, for staff: a read-only map, the address
  the submitter confirmed (from the map lookup, not verified), how it was
  given, the device accuracy for a GPS fix, the coordinates, and a link to
  open the point in OpenStreetMap.
-->
<template>
  <section class="review-panel" aria-labelledby="location-heading" data-testid="location-card">
    <h2 id="location-heading" class="review-section-title">Location</h2>
    <p v-if="!location" class="review-lead" data-testid="location-none">
      The submitter did not attach a location (not about a specific place). Check the description for where it is.
    </p>
    <template v-else>
      <LocationMap readonly :model-value="point" :accuracy-m="location.accuracy_m ?? null" height="260px" aria-label="Map of the complaint location" />
      <dl class="review-details mt-4">
        <dt>Approximate address</dt>
        <dd class="review-details__strong" data-testid="location-label">{{ location.label ?? 'None was found when it was submitted' }}</dd>
        <dt>Given by</dt>
        <dd data-testid="location-source">{{ describeSource(location.source) }}</dd>
        <template v-if="location.accuracy_m">
          <dt>Device accuracy</dt>
          <dd data-testid="location-accuracy">{{ formatAccuracy(location.accuracy_m) }}</dd>
        </template>
        <dt>Coordinates</dt>
        <dd class="review-details__quiet" data-testid="location-coordinates">{{ formatLatLng(point!) }}</dd>
      </dl>
      <p class="review-quiet mt-2 mb-2">
        A GPS position is where the submitter's device was; a pin is where they placed it. Neither is verified.
      </p>
      <a :href="osmLink(point!)" target="_blank" rel="noopener noreferrer" class="review-link" data-testid="location-osm-link">Open in OpenStreetMap</a>
    </template>
  </section>
</template>

<script setup lang="ts">
import type { ComplaintLocation } from '~/types';
import { describeSource, formatAccuracy, formatLatLng, osmLink } from '~/utils/location';

const props = defineProps<{ location: ComplaintLocation | null | undefined }>();
const point = computed(() => (props.location ? { lat: props.location.latitude, lng: props.location.longitude } : null));
</script>
