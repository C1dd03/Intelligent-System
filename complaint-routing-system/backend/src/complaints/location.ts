/**
 * The complaint location (migration 005): validated here, before anything is
 * stored, with explicit messages. Pure; unit-tested without a database. The
 * database CHECKs repeat the same rules.
 *
 *   { latitude, longitude, source: 'gps' | 'map_pin', accuracy_m?, label? }
 *
 * - latitude -90..90 and longitude -180..180, finite numbers (stored to 6
 *   decimals, about 0.1 m)
 * - accuracy_m only with source 'gps': the browser's reported radius; a pin the
 *   submitter placed or moved has no measured accuracy, so none is accepted
 * - label: the approximate address the submitter saw and confirmed (from the
 *   map lookup), at most 300 characters; it is display text, not verified
 *
 * The location is not proof of where the submitter is, and it is never sent to
 * the model.
 */
import { ValidationError } from '../common/errors';

export const LOCATION_SOURCES = ['gps', 'map_pin'] as const;
export type LocationSource = (typeof LOCATION_SOURCES)[number];
export const MAX_LOCATION_LABEL_CHARS = 300;
export const MAX_ACCURACY_M = 100000;

export interface ComplaintLocation {
  latitude: number;
  longitude: number;
  source: LocationSource;
  accuracy_m: number | null;
  label: string | null;
}

const ALLOWED_KEYS = new Set(['latitude', 'longitude', 'source', 'accuracy_m', 'label']);
const round = (value: number, decimals: number): number => Math.round(value * 10 ** decimals) / 10 ** decimals;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** null / undefined -> no location; otherwise a normalised location or a ValidationError. */
export function parseLocation(value: unknown): ComplaintLocation | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('location must be an object or null');
  const input = value as Record<string, unknown>;
  const unknownKeys = Object.keys(input).filter((k) => !ALLOWED_KEYS.has(k));
  if (unknownKeys.length) throw new ValidationError(`location has unknown field(s): ${unknownKeys.join(', ')}`);

  if (!isNumber(input.latitude) || input.latitude < -90 || input.latitude > 90) {
    throw new ValidationError('location.latitude must be a number between -90 and 90');
  }
  if (!isNumber(input.longitude) || input.longitude < -180 || input.longitude > 180) {
    throw new ValidationError('location.longitude must be a number between -180 and 180');
  }
  if (typeof input.source !== 'string' || !(LOCATION_SOURCES as readonly string[]).includes(input.source)) {
    throw new ValidationError(`location.source must be one of ${LOCATION_SOURCES.join(', ')}`);
  }
  const source = input.source as LocationSource;

  let accuracy: number | null = null;
  if (input.accuracy_m !== undefined && input.accuracy_m !== null) {
    if (source !== 'gps') throw new ValidationError('location.accuracy_m is only accepted with source gps (a placed pin has no measured accuracy)');
    if (!isNumber(input.accuracy_m) || input.accuracy_m <= 0 || input.accuracy_m > MAX_ACCURACY_M) {
      throw new ValidationError(`location.accuracy_m must be a number above 0 and at most ${MAX_ACCURACY_M}`);
    }
    accuracy = round(input.accuracy_m, 1);
  }

  let label: string | null = null;
  if (input.label !== undefined && input.label !== null) {
    if (typeof input.label !== 'string' || !/\S/.test(input.label)) throw new ValidationError('location.label must be a non-blank string or null');
    label = input.label.trim();
    if ([...label].length > MAX_LOCATION_LABEL_CHARS) {
      throw new ValidationError(`location.label may have at most ${MAX_LOCATION_LABEL_CHARS} characters`);
    }
  }

  return { latitude: round(input.latitude, 6), longitude: round(input.longitude, 6), source, accuracy_m: accuracy, label };
}

/** Two locations describe the same submission (used to recognise a retried request). */
export function sameLocation(a: ComplaintLocation | null, b: ComplaintLocation | null): boolean {
  if (a === null || b === null) return a === b;
  return a.latitude === b.latitude && a.longitude === b.longitude && a.source === b.source;
}
