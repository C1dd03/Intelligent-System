/**
 * The complaint location on the client: pure helpers, unit-tested. The backend
 * (src/complaints/location.ts) validates again and its messages win.
 *
 * Nothing here invents a value: a location is either the device's own fix
 * (source gps, with the accuracy the browser reported) or a point the
 * submitter placed or moved on the map (source map_pin, no accuracy). Moving a
 * GPS marker turns it into a pin.
 */
import type { ComplaintLocation } from '~/types';

export type LocationSource = 'gps' | 'map_pin';

export interface LatLng {
  lat: number;
  lng: number;
}

/** What the submitter picked, before the address lookup. */
export interface PickedLocation extends LatLng {
  source: LocationSource;
  /** metres as reported by the browser; only for an unmoved GPS fix */
  accuracyM: number | null;
}

export const MAX_ACCURACY_M = 100000;
/** Above this the fix is shown with a warning to check or adjust it. */
export const COARSE_ACCURACY_M = 100;
export const MAX_LABEL_CHARS = 300;

export const isValidLatLng = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
  && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

/** "lat,lng" from configuration; null when it is not a valid pair. */
export function parseLatLng(value: unknown): LatLng | null {
  if (typeof value !== 'string') return null;
  const parts = value.split(',').map((p) => p.trim());
  if (parts.length !== 2 || parts.some((p) => p === '')) return null;
  const [lat, lng] = parts.map(Number);
  return isValidLatLng(lat, lng) ? { lat, lng } : null;
}

/** Leaflet wraps longitudes past ±180 when the map is panned around the world; bring them back. */
export function normaliseLng(lng: number): number {
  if (lng >= -180 && lng <= 180) return lng;      // unchanged: the arithmetic below would add float noise
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lng > 0 ? 180 : wrapped;
}

export const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

export const formatLatLng = (p: LatLng): string => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;

export function formatAccuracy(metres: number): string {
  if (metres < 1000) return `± ${Math.round(metres)} m`;
  return `± ${(metres / 1000).toFixed(metres < 10000 ? 1 : 0)} km`;
}

export function describeSource(source: LocationSource): string {
  return source === 'gps' ? "Your device's location (GPS)" : 'Pinned on the map';
}

/** The body the API expects: accuracy only for GPS, label only when an address was found and confirmed. */
export function toSubmitLocation(picked: PickedLocation, label: string | null): ComplaintLocation {
  const location: ComplaintLocation = { latitude: round6(picked.lat), longitude: round6(normaliseLng(picked.lng)), source: picked.source };
  if (picked.source === 'gps' && picked.accuracyM !== null) location.accuracy_m = Math.round(picked.accuracyM * 10) / 10;
  const trimmed = label?.trim();
  if (trimmed) location.label = [...trimmed].slice(0, MAX_LABEL_CHARS).join('');
  return location;
}

/** OpenStreetMap link for staff to open the point in a full map. */
export const osmLink = (p: LatLng): string =>
  `https://www.openstreetmap.org/?mlat=${p.lat.toFixed(6)}&mlon=${p.lng.toFixed(6)}#map=18/${p.lat.toFixed(6)}/${p.lng.toFixed(6)}`;

export type GeoProblemKind = 'denied' | 'unavailable' | 'timeout' | 'insecure' | 'unsupported' | 'imprecise';

const GEO_MESSAGES: Record<GeoProblemKind, string> = {
  denied: 'Location access was not allowed. You can pin the place on the map instead, or allow location access for this site in your browser settings and try again.',
  unavailable: 'Your device could not determine its location. You can pin the place on the map instead.',
  timeout: 'Finding your location took too long. You can try again or pin the place on the map.',
  insecure: 'Your browser only shares your location with secure (https) sites. Pin the place on the map instead.',
  unsupported: 'This browser cannot share its location. Pin the place on the map instead.',
  imprecise: 'Your device reported a very imprecise location. Pin the place on the map instead.',
};

export const geoProblemMessage = (kind: GeoProblemKind): string => GEO_MESSAGES[kind];

/** GeolocationPositionError.code -> kind (1 denied, 2 unavailable, 3 timeout). */
export function geoProblemFromCode(code: number): GeoProblemKind {
  if (code === 1) return 'denied';
  if (code === 3) return 'timeout';
  return 'unavailable';
}

/**
 * A random UUID v4 for submission_key. crypto.randomUUID exists only in secure
 * contexts; getRandomValues works everywhere.
 */
export function newSubmissionKey(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
