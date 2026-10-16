# components/location

- `LocationMap.vue` — Leaflet map with one pin. Editable: a click or tap places
  or moves the pin, the pin can be dragged, and "Place pin at map centre" (with
  a crosshair at the centre) is the keyboard way after moving the map with the
  arrow keys. Read-only for previews and staff (no editing, no wheel zoom). It
  only emits the point the person chose; the page decides what it means (a
  moved GPS marker becomes a pin). Tiles and attribution come from
  `runtimeConfig.public.mapTileUrl` / `mapAttribution`; the start view from
  `mapCenter` / `mapZoom` (see `frontend/.env.example`). Leaflet is loaded
  when a map is first shown, as its own chunk; the pin is an inline SVG (no
  image files).
- `LocationDetails.vue` — the staff view of a submitted location: read-only
  map, how it was given, the confirmed address (not verified), coordinates,
  device accuracy for GPS, and a link to open the point in OpenStreetMap.

The tests replace Leaflet with `tests/leaflet-fake.ts`; no test loads tiles.
