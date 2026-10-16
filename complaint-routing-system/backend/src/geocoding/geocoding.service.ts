/**
 * Address lookup for the complaint form, proxied so the browser talks to the
 * backend only (tiles excepted). Default upstream: OpenStreetMap Nominatim,
 * whose usage policy asks for at most 1 request per second, an identifying
 * User-Agent, no bulk or autocomplete use, and attribution. Hence:
 *
 *   - every upstream call is serialised and spaced at least MIN_INTERVAL_MS apart;
 *     a request that would wait longer than MAX_QUEUE_MS is refused (429)
 *   - answers are cached (CACHE_TTL_MS, CACHE_MAX entries), and identical
 *     questions in flight share one upstream call
 *   - the User-Agent comes from GEOCODER_USER_AGENT (set a contact address there)
 *   - GEOCODER_URL=off disables lookups (503); the form then works without them
 *
 * A failed lookup never blocks a submission: the selected coordinates are kept.
 * Nothing here stores anything.
 */
import { Inject, Injectable } from '@nestjs/common';

import { DomainError, TooManyRequestsError, ValidationError } from '../common/errors';

export const GEOCODER_SETTINGS = 'GEOCODER_SETTINGS';
export interface GeocoderSettings {
  /** upstream base URL, or null when lookups are disabled */
  baseUrl: string | null;
  userAgent: string;
}

export const MIN_INTERVAL_MS = 1100;
export const MAX_QUEUE_MS = 8000;
export const TIMEOUT_MS = 6000;
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const CACHE_MAX = 500;
export const MAX_LABEL_CHARS = 300;

export const LOOKUP_DISABLED = 'address lookup is not configured on this server';
export const LOOKUP_FAILED = 'address lookup failed; the selected coordinates are kept';
export const LOOKUP_BUSY = 'address lookup is busy; try again in a few seconds';

export interface PlaceResult {
  label: string;
  latitude: number;
  longitude: number;
}

class LookupUnavailableError extends DomainError {
  constructor(message: string) { super(503, message); }
}
class LookupFailedError extends DomainError {
  constructor() { super(502, LOOKUP_FAILED); }
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const label = (text: unknown): string | null =>
  (typeof text === 'string' && /\S/.test(text) ? [...text.trim()].slice(0, MAX_LABEL_CHARS).join('') : null);

/** Parses and checks a coordinate pair from query strings. */
export function parseCoordinates(lat: unknown, lng: unknown): { lat: number; lng: number } {
  const la = typeof lat === 'string' && lat.trim() !== '' ? Number(lat) : NaN;
  const ln = typeof lng === 'string' && lng.trim() !== '' ? Number(lng) : NaN;
  if (!isFiniteNumber(la) || la < -90 || la > 90) throw new ValidationError('lat must be a number between -90 and 90');
  if (!isFiniteNumber(ln) || ln < -180 || ln > 180) throw new ValidationError('lng must be a number between -180 and 180');
  return { lat: la, lng: ln };
}

@Injectable()
export class GeocodingService {
  private chain: Promise<unknown> = Promise.resolve();
  private nextSlot = 0;
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  /** injectable clock for tests */
  now: () => number = () => Date.now();

  constructor(@Inject(GEOCODER_SETTINGS) private readonly settings: GeocoderSettings) {}

  get enabled(): boolean {
    return this.settings.baseUrl !== null;
  }

  /** Places matching `query`, optionally biased towards (lat, lng); at most 5. */
  async search(query: unknown, near?: { lat: number; lng: number }): Promise<PlaceResult[]> {
    if (typeof query !== 'string' || [...query.trim()].length < 3 || [...query].length > 200) {
      throw new ValidationError('q must be 3 to 200 characters');
    }
    const params = new URLSearchParams({ format: 'jsonv2', q: query.trim(), limit: '5', addressdetails: '0' });
    if (near) {
      params.set('viewbox', [near.lng - 0.5, near.lat + 0.5, near.lng + 0.5, near.lat - 0.5].map((n) => n.toFixed(5)).join(','));
      params.set('bounded', '0');
    }
    const body = await this.fetchJson('/search', params);
    if (!Array.isArray(body)) throw new LookupFailedError();
    return body
      .map((item: { display_name?: unknown; lat?: unknown; lon?: unknown }) => ({
        label: label(item.display_name), latitude: Number(item.lat), longitude: Number(item.lon),
      }))
      .filter((p): p is PlaceResult => p.label !== null && isFiniteNumber(p.latitude) && isFiniteNumber(p.longitude)
        && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180)
      .slice(0, 5);
  }

  /** The approximate address of a point, or null when the service knows none. */
  async reverse(lat: number, lng: number): Promise<{ label: string | null }> {
    const params = new URLSearchParams({ format: 'jsonv2', lat: lat.toFixed(6), lon: lng.toFixed(6), zoom: '18', addressdetails: '0' });
    const body = (await this.fetchJson('/reverse', params)) as { display_name?: unknown; error?: unknown } | null;
    if (!body || typeof body !== 'object') throw new LookupFailedError();
    return { label: label(body.display_name) };
  }

  // ------------------------------------------------------------ internals
  private async fetchJson(path: string, params: URLSearchParams): Promise<unknown> {
    if (!this.settings.baseUrl) throw new LookupUnavailableError(LOOKUP_DISABLED);
    const url = `${this.settings.baseUrl}${path}?${params.toString()}`;
    const cached = this.cache.get(url);
    if (cached && this.now() - cached.at < CACHE_TTL_MS) return cached.value;
    // the same question asked again while the first is still waiting shares its answer
    const pending = this.inflight.get(url);
    if (pending) return pending;
    const lookup = this.lookup(url).finally(() => this.inflight.delete(url));
    this.inflight.set(url, lookup);
    return lookup;
  }

  private async lookup(url: string): Promise<unknown> {
    const value = await this.throttled(async () => {
      let response: Response;
      try {
        response = await fetch(url, {
          headers: { 'User-Agent': this.settings.userAgent, Accept: 'application/json', 'Accept-Language': 'en' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw new LookupFailedError();
      }
      if (response.status === 429) throw new TooManyRequestsError(LOOKUP_BUSY);
      if (!response.ok) throw new LookupFailedError();
      try {
        return (await response.json()) as unknown;
      } catch {
        throw new LookupFailedError();
      }
    });
    this.cache.set(url, { at: this.now(), value });
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    return value;
  }

  /** Runs `task` in the single upstream lane, at least MIN_INTERVAL_MS after the previous one started. */
  private throttled<T>(task: () => Promise<T>): Promise<T> {
    const now = this.now();
    const slot = Math.max(now, this.nextSlot);
    if (slot - now > MAX_QUEUE_MS) return Promise.reject(new TooManyRequestsError(LOOKUP_BUSY));
    this.nextSlot = slot + MIN_INTERVAL_MS;
    const run = this.chain.then(async () => {
      const wait = slot - this.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      return task();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
