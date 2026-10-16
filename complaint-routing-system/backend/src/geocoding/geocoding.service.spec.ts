import { DomainError, ValidationError } from '../common/errors';
import {
  CACHE_TTL_MS, GeocodingService, LOOKUP_BUSY, LOOKUP_DISABLED, LOOKUP_FAILED, MIN_INTERVAL_MS, parseCoordinates,
} from './geocoding.service';

const BASE = 'https://geocoder.test';
const UA = 'complaint-routing-system/test (tests@example.invalid)';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function statusOf(promise: Promise<unknown>): Promise<[number, string]> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return [error.status, error.message];
    throw error;
  }
  throw new Error('expected a DomainError');
}

describe('parseCoordinates', () => {
  it('parses query strings within range', () => {
    expect(parseCoordinates('14.5995', '-120.98')).toEqual({ lat: 14.5995, lng: -120.98 });
    expect(parseCoordinates('90', '180')).toEqual({ lat: 90, lng: 180 });
  });

  it.each([
    [undefined, '1', /lat must be/], ['', '1', /lat must be/], ['abc', '1', /lat must be/], ['90.1', '1', /lat must be/],
    ['1', undefined, /lng must be/], ['1', '-180.01', /lng must be/], ['1', 'Infinity', /lng must be/],
  ])('rejects lat=%p lng=%p', (lat, lng, message) => {
    expect(() => parseCoordinates(lat, lng)).toThrow(ValidationError);
    expect(() => parseCoordinates(lat, lng)).toThrow(message);
  });
});

describe('GeocodingService', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
    jest.useRealTimers();
  });

  it('answers 503 without calling anything when lookups are disabled', async () => {
    const service = new GeocodingService({ baseUrl: null, userAgent: UA });
    expect(service.enabled).toBe(false);
    expect(await statusOf(service.search('Rizal Park'))).toEqual([503, LOOKUP_DISABLED]);
    expect(await statusOf(service.reverse(14.58, 120.98))).toEqual([503, LOOKUP_DISABLED]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([[42], ['ab'], ['   ab  '], ['x'.repeat(201)]])('refuses the search text %p before any lookup', async (q) => {
    const service = new GeocodingService({ baseUrl: BASE, userAgent: UA });
    expect(await statusOf(service.search(q))).toEqual([400, 'q must be 3 to 200 characters']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('searches with the identifying User-Agent and keeps only well-formed places (at most 5)', async () => {
    fetchMock.mockResolvedValue(json([
      { display_name: '  Rizal Park, Manila  ', lat: '14.5826', lon: '120.9787' },
      { display_name: '', lat: '1', lon: '1' },
      { display_name: 'No coordinates' },
      { display_name: 'Out of range', lat: '91', lon: '1' },
      ...Array.from({ length: 6 }, (_, i) => ({ display_name: `Place ${i}`, lat: `${i}`, lon: `${i}` })),
    ]));
    const service = new GeocodingService({ baseUrl: BASE, userAgent: UA });
    const places = await service.search('Rizal Park', { lat: 14.6, lng: 121 });

    expect(places).toHaveLength(5);
    expect(places[0]).toEqual({ label: 'Rizal Park, Manila', latitude: 14.5826, longitude: 120.9787 });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(`${BASE}/search`);
    expect(Object.fromEntries(parsed.searchParams)).toMatchObject({
      format: 'jsonv2', q: 'Rizal Park', limit: '5', viewbox: '120.50000,15.10000,121.50000,14.10000', bounded: '0',
    });
    expect(init.headers).toMatchObject({ 'User-Agent': UA });
  });

  it('reverse-geocodes a point, and answers null when the service knows no address', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ display_name: 'Roxas Boulevard, Manila' }))
      .mockResolvedValueOnce(json({ error: 'Unable to geocode' }));
    const service = new GeocodingService({ baseUrl: BASE, userAgent: UA });
    expect(await service.reverse(14.5786, 120.9772)).toEqual({ label: 'Roxas Boulevard, Manila' });
    expect(new URL(fetchMock.mock.calls[0][0] as string).searchParams.get('lat')).toBe('14.578600');
    service.now = () => Date.now() + MIN_INTERVAL_MS;    // skip the spacing wait for the second call
    expect(await service.reverse(0, -160)).toEqual({ label: null });
  });

  it.each([
    ['an upstream error', () => fetchMock.mockResolvedValue(json({}, 500)), 502, LOOKUP_FAILED],
    ['an unreachable upstream', () => fetchMock.mockRejectedValue(new TypeError('fetch failed')), 502, LOOKUP_FAILED],
    ['a non-JSON answer', () => fetchMock.mockResolvedValue(new Response('<html>', { status: 200 })), 502, LOOKUP_FAILED],
    ['the upstream rate limit', () => fetchMock.mockResolvedValue(json({}, 429)), 429, LOOKUP_BUSY],
  ])('maps %s to a clear status (502 failed / 429 busy)', async (_name, arrange, status, message) => {
    arrange();
    const service = new GeocodingService({ baseUrl: BASE, userAgent: UA });
    expect(await statusOf(service.reverse(1, 1))).toEqual([status, message]);
  });

  it('caches answers for 24 hours and does not cache failures', async () => {
    let now = 1_700_000_000_000;
    const service = new GeocodingService({ baseUrl: BASE, userAgent: UA });
    service.now = () => now;
    fetchMock.mockResolvedValueOnce(json({}, 500)).mockImplementation(async () => json({ display_name: 'A street' }));

    expect((await statusOf(service.reverse(1, 1)))[0]).toBe(502);
    now += MIN_INTERVAL_MS;
    expect(await service.reverse(1, 1)).toEqual({ label: 'A street' });
    expect(await service.reverse(1, 1)).toEqual({ label: 'A street' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    now += CACHE_TTL_MS;
    expect(await service.reverse(1, 1)).toEqual({ label: 'A street' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('shares one upstream call between identical questions in flight', async () => {
    fetchMock.mockResolvedValue(json({ display_name: 'Shared' }));
    const service = new GeocodingService({ baseUrl: BASE, userAgent: UA });
    const answers = await Promise.all([service.reverse(2, 2), service.reverse(2, 2), service.reverse(2, 2)]);
    expect(answers).toEqual([{ label: 'Shared' }, { label: 'Shared' }, { label: 'Shared' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('spaces upstream calls at least MIN_INTERVAL_MS apart and refuses a queue longer than 8 s', async () => {
    jest.useFakeTimers({ now: 1_700_000_000_000 });
    const started: number[] = [];
    fetchMock.mockImplementation(async () => {
      started.push(Date.now());
      return json({ display_name: 'Somewhere' });
    });
    const service = new GeocodingService({ baseUrl: BASE, userAgent: UA });

    const queued = Array.from({ length: 8 }, (_, i) => service.reverse(10 + i, 10));
    expect(await statusOf(service.reverse(50, 50))).toEqual([429, LOOKUP_BUSY]);    // 9th would start 8.8 s from now
    await jest.advanceTimersByTimeAsync(8 * MIN_INTERVAL_MS);
    await Promise.all(queued);

    expect(started).toHaveLength(8);
    for (let i = 1; i < started.length; i++) expect(started[i] - started[i - 1]).toBeGreaterThanOrEqual(MIN_INTERVAL_MS);
  });
});
