<!--
  Leaflet map with one pin. Editable: a click or tap places (or moves) the pin,
  the pin can be dragged, and "Place pin at map centre" is the keyboard way
  (move the map with the arrow keys first; a crosshair marks the centre).
  Read-only: shows the pin (and the GPS accuracy circle) without editing.
  The parent owns the value: this only emits the point the person chose.
  Tiles come from runtimeConfig.public.mapTileUrl with its attribution;
  Leaflet is loaded when the map is first shown.
-->
<template>
  <div class="location-map">
    <div class="location-map__frame" :style="{ height }">
      <div ref="el" class="location-map__canvas" role="application" :aria-label="ariaLabel" data-testid="map" />
      <div v-if="!readonly && ready" class="location-map__crosshair" aria-hidden="true" />
    </div>
    <v-alert v-if="failed" type="warning" variant="tonal" density="compact" class="mt-2" data-testid="map-failed">
      The map could not be loaded.
      <template v-if="!readonly">You can go back and use your current location, or continue without a location.</template>
    </v-alert>
    <div v-if="!readonly && ready" class="d-flex flex-wrap align-center ga-2 mt-2">
      <v-btn variant="outlined" :prepend-icon="mdiCrosshairs" data-testid="pin-centre" @click="pinCentre">Place pin at map centre</v-btn>
      <span class="location-map__help">Click or tap the map to place the pin, and drag it to adjust. With a keyboard, move the map with the arrow keys and place the pin at the centre.</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { mdiCrosshairs, mdiMapMarker } from '@mdi/js';
import type { Circle, Map as LeafletMap, Marker } from 'leaflet';
import 'leaflet/dist/leaflet.css';

import { type LatLng, normaliseLng, parseLatLng } from '~/utils/location';

const props = withDefaults(defineProps<{
  modelValue: LatLng | null;
  /** GPS accuracy radius in metres, drawn as a circle; null for a pin */
  accuracyM?: number | null;
  readonly?: boolean;
  height?: string;
  ariaLabel?: string;
}>(), { accuracyM: null, readonly: false, height: '320px', ariaLabel: 'Map for choosing the location of the problem' });
const emit = defineEmits<{ 'update:modelValue': [LatLng] }>();

const config = useRuntimeConfig().public;
const el = ref<HTMLElement | null>(null);
const ready = ref(false);
const failed = ref(false);

type LeafletModule = typeof import('leaflet');
let L: LeafletModule | null = null;
let map: LeafletMap | null = null;
let marker: Marker | null = null;
let circle: Circle | null = null;
let resizer: ResizeObserver | null = null;

const DEFAULT_CENTER: LatLng = { lat: 40.7128, lng: -74.006 };
const PIN_ICON_HTML = `<svg viewBox="0 0 24 24" width="40" height="40" aria-hidden="true" focusable="false"><path d="${mdiMapMarker}" /></svg>`;

const configuredCenter = (): LatLng => parseLatLng(config.mapCenter) ?? DEFAULT_CENTER;
const configuredZoom = (): number => {
  const z = Number(config.mapZoom);
  return Number.isInteger(z) && z >= 1 && z <= 19 ? z : 11;
};
/** Closer for a precise point; wide enough to show a coarse GPS circle. */
const zoomFor = (accuracy: number | null): number => (accuracy && accuracy > 300 ? 14 : accuracy && accuracy > 80 ? 16 : 17);

function choose(lat: number, lng: number): void {
  emit('update:modelValue', { lat, lng: normaliseLng(lng) });
}

function sync(): void {
  if (!L || !map) return;
  const p = props.modelValue;
  if (!p) {
    marker?.remove();
    circle?.remove();
    marker = null;
    circle = null;
    return;
  }
  if (marker) {
    marker.setLatLng([p.lat, p.lng]);
  } else {
    marker = L.marker([p.lat, p.lng], {
      draggable: !props.readonly,
      keyboard: false,
      title: 'Selected location',
      alt: 'Selected location',
      // the marker path's tip is at y = 22 of 24, i.e. 36.7 px of 40: anchor there so the tip sits on the point
      icon: L.divIcon({ className: 'location-pin', html: PIN_ICON_HTML, iconSize: [40, 40], iconAnchor: [20, 37] }),
    }).addTo(map);
    if (!props.readonly) {
      marker.on('dragend', () => {
        const at = marker!.getLatLng();
        choose(at.lat, at.lng);
      });
    }
  }
  if (props.accuracyM && props.accuracyM > 0) {
    if (circle) circle.setLatLng([p.lat, p.lng]).setRadius(props.accuracyM);
    else circle = L.circle([p.lat, p.lng], { radius: props.accuracyM, interactive: false, weight: 1, fillOpacity: 0.12 }).addTo(map);
  } else {
    circle?.remove();
    circle = null;
  }
}

/** Centre the map on a point (after a search or a GPS fix). */
function focus(p: LatLng, zoom?: number): void {
  map?.setView([p.lat, p.lng], zoom ?? Math.max(map.getZoom(), 16));
}

function pinCentre(): void {
  if (!map) return;
  const c = map.getCenter();
  choose(c.lat, c.lng);
}

onMounted(async () => {
  try {
    const mod = (await import('leaflet')) as LeafletModule & { default?: LeafletModule };
    L = mod.default ?? mod;
    if (!el.value) return;
    const start = props.modelValue ?? configuredCenter();
    map = L.map(el.value, { keyboard: true, scrollWheelZoom: !props.readonly, attributionControl: true })
      .setView([start.lat, start.lng], props.modelValue ? zoomFor(props.accuracyM) : configuredZoom());
    L.tileLayer(String(config.mapTileUrl), { maxZoom: 19, attribution: String(config.mapAttribution) }).addTo(map);
    if (!props.readonly) map.on('click', (e: { latlng: { lat: number; lng: number } }) => choose(e.latlng.lat, e.latlng.lng));
    sync();
    // the map may appear inside a step that was just shown: let Leaflet measure again
    if (typeof ResizeObserver !== 'undefined') {
      resizer = new ResizeObserver(() => map?.invalidateSize());
      resizer.observe(el.value);
    }
    ready.value = true;
  } catch {
    failed.value = true;
  }
});

watch(() => [props.modelValue?.lat, props.modelValue?.lng, props.accuracyM], sync);

onBeforeUnmount(() => {
  resizer?.disconnect();
  map?.remove();
  map = null;
  marker = null;
  circle = null;
});

defineExpose({ focus });
</script>

<style scoped>
.location-map__frame {
  position: relative;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 4px;
  overflow: hidden;
}
.location-map__canvas {
  position: absolute;
  inset: 0;
}
.location-map__canvas:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: -3px;
}
.location-map__crosshair {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 22px;
  height: 22px;
  margin: -11px 0 0 -11px;
  pointer-events: none;
  z-index: 500;
  background:
    linear-gradient(rgb(var(--v-theme-on-surface)), rgb(var(--v-theme-on-surface))) center / 2px 100% no-repeat,
    linear-gradient(rgb(var(--v-theme-on-surface)), rgb(var(--v-theme-on-surface))) center / 100% 2px no-repeat;
  opacity: 0.55;
}
.location-map__help {
  font-size: 0.875rem;
}
:deep(.location-pin) {
  color: rgb(var(--v-theme-error));
  background: none;
  border: none;
}
:deep(.location-pin svg) {
  fill: currentColor;
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.45));
}
</style>
