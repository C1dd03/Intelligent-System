/**
 * The complaint location on the client: pure helpers, the geolocation
 * composable (the browser API is faked: no test asks for a real position),
 * and the map component (Leaflet is faked: no tiles are loaded).
 */
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LocationMap from '~/components/location/LocationMap.vue';
import LocationDetails from '~/components/location/LocationDetails.vue';
import {
  formatAccuracy, formatLatLng, geoProblemFromCode, isValidLatLng, newSubmissionKey, normaliseLng, osmLink, parseLatLng, toSubmitLocation,
} from '~/utils/location';
import { flush } from './helpers';
import { created } from './leaflet-fake';

vi.mock('leaflet', async () => (await import('./leaflet-fake')).leafletModule());

describe('location helpers', () => {
  it('validates coordinates and parses the configured centre', () => {
    expect(isValidLatLng(40.7, -74)).toBe(true);
    expect(isValidLatLng(90.1, 0)).toBe(false);
    expect(isValidLatLng(0, -180.5)).toBe(false);
    expect(isValidLatLng(Number.NaN, 0)).toBe(false);
    expect(isValidLatLng('1' as unknown as number, 0)).toBe(false);
    expect(parseLatLng(' 40.7128 , -74.0060 ')).toEqual({ lat: 40.7128, lng: -74.006 });
    for (const bad of ['', '40.7', '40.7,', 'a,b', '95,1', '1,2,3', undefined]) expect(parseLatLng(bad)).toBeNull();
  });

  it('wraps longitudes from a panned world map back into -180..180', () => {
    expect(normaliseLng(-74)).toBe(-74);
    expect(normaliseLng(286)).toBe(-74);
    expect(normaliseLng(-434)).toBe(-74);
    expect(normaliseLng(180)).toBe(180);
  });

  it('formats coordinates, accuracy and the OpenStreetMap link', () => {
    expect(formatLatLng({ lat: 40.7128, lng: -74.006 })).toBe('40.712800, -74.006000');
    expect(formatAccuracy(12.4)).toBe('± 12 m');
    expect(formatAccuracy(1460)).toBe('± 1.5 km');
    expect(formatAccuracy(25000)).toBe('± 25 km');
    expect(osmLink({ lat: 40.7128, lng: -74.006 })).toBe('https://www.openstreetmap.org/?mlat=40.712800&mlon=-74.006000#map=18/40.712800/-74.006000');
  });

  it('builds the API body: accuracy only for GPS, label only when found, 6 decimals', () => {
    expect(toSubmitLocation({ lat: 40.71281234, lng: -74.00601234, source: 'gps', accuracyM: 18.26 }, null))
      .toEqual({ latitude: 40.712812, longitude: -74.006012, source: 'gps', accuracy_m: 18.3 });
    expect(toSubmitLocation({ lat: 40.7, lng: -74, source: 'map_pin', accuracyM: null }, '  Broadway, Manhattan  '))
      .toEqual({ latitude: 40.7, longitude: -74, source: 'map_pin', label: 'Broadway, Manhattan' });
    // a pin never carries an accuracy, even if one was left over
    expect(toSubmitLocation({ lat: 1, lng: 2, source: 'map_pin', accuracyM: 30 }, '   ')).toEqual({ latitude: 1, longitude: 2, source: 'map_pin' });
  });

  it('maps GeolocationPositionError codes and makes RFC 4122 v4 keys without randomUUID', () => {
    expect([1, 2, 3, 99].map(geoProblemFromCode)).toEqual(['denied', 'unavailable', 'timeout', 'unavailable']);
    const original = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const keys = new Set(Array.from({ length: 50 }, () => newSubmissionKey()));
      expect(keys.size).toBe(50);
      for (const k of keys) expect(k).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      Object.defineProperty(globalThis.crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});

describe('useGeolocation', () => {
  const realGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
  const setGeo = (value: unknown) => Object.defineProperty(navigator, 'geolocation', { value, configurable: true });
  const fix = (coords: Partial<GeolocationCoordinates>) => ({
    getCurrentPosition: (ok: PositionCallback, _fail: PositionErrorCallback, options: PositionOptions) => {
      expect(options).toEqual({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      ok({ coords: { latitude: 40.7, longitude: -74, accuracy: 12, ...coords } } as GeolocationPosition);
    },
  });
  const failing = (code: number) => ({
    getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code, message: 'x' } as GeolocationPositionError),
  });

  afterEach(() => {
    if (realGeo) Object.defineProperty(navigator, 'geolocation', realGeo);
    else delete (navigator as unknown as Record<string, unknown>).geolocation;
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  });

  it("returns the browser's own fix, with its accuracy", async () => {
    setGeo(fix({}));
    const { locate, locating } = useGeolocation();
    const pending = locate();
    expect(await pending).toEqual({ ok: true, fix: { lat: 40.7, lng: -74, accuracyM: 12 } });
    expect(locating.value).toBe(false);
  });

  it.each([[1, 'denied'], [2, 'unavailable'], [3, 'timeout']])('error code %i -> %s', async (code, kind) => {
    setGeo(failing(code));
    expect(await useGeolocation().locate()).toEqual({ ok: false, kind });
  });

  it('refuses out-of-range positions and useless accuracy instead of passing them on', async () => {
    setGeo(fix({ latitude: 91 }));
    expect(await useGeolocation().locate()).toEqual({ ok: false, kind: 'unavailable' });
    setGeo(fix({ accuracy: 250000 }));
    expect(await useGeolocation().locate()).toEqual({ ok: false, kind: 'imprecise' });
    setGeo(fix({ accuracy: Number.NaN }));
    expect(await useGeolocation().locate()).toEqual({ ok: false, kind: 'imprecise' });
  });

  it('reports an insecure page and a browser without geolocation without asking', async () => {
    const spy = vi.fn();
    setGeo({ getCurrentPosition: spy });
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    expect(await useGeolocation().locate()).toEqual({ ok: false, kind: 'insecure' });
    expect(spy).not.toHaveBeenCalled();
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    setGeo(undefined);
    expect(await useGeolocation().locate()).toEqual({ ok: false, kind: 'unsupported' });
  });
});

describe('LocationMap', () => {
  beforeEach(() => created.reset());

  it('opens on the configured centre with the configured tiles and attribution, then a click chooses a point', async () => {
    const w = await mountSuspended(LocationMap, { props: { modelValue: null } });
    await flush(10);
    const map = created.map!;
    expect(map.center).toEqual({ lat: 40.7128, lng: -74.006 });
    expect(map.zoom).toBe(11);
    expect(created.tiles[0].url).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
    expect(String(created.tiles[0].options.attribution)).toContain('OpenStreetMap');
    expect(created.markers).toHaveLength(0);

    map.click({ lat: 40.75, lng: 286.01 });
    expect(w.emitted('update:modelValue')?.[0]).toEqual([{ lat: 40.75, lng: expect.closeTo(-73.99, 6) }]);
  });

  it('shows the pin and the accuracy circle, emits a drag, and places the pin at the centre from the keyboard button', async () => {
    const w = await mountSuspended(LocationMap, { props: { modelValue: { lat: 40.7, lng: -74 }, accuracyM: 25 } });
    await flush(10);
    const map = created.map!;
    expect(map.center).toEqual({ lat: 40.7, lng: -74 });
    expect(created.markers[0].latlng).toEqual({ lat: 40.7, lng: -74 });
    expect(created.markers[0].options.draggable).toBe(true);
    expect(created.circles[0].radius).toBe(25);

    created.markers[0].dragTo({ lat: 40.71, lng: -74.01 });
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([{ lat: 40.71, lng: -74.01 }]);

    map.center = { lat: 40.8, lng: -73.9 };
    await w.find('[data-testid="pin-centre"]').trigger('click');
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([{ lat: 40.8, lng: -73.9 }]);

    // a pin without accuracy removes the circle
    await w.setProps({ modelValue: { lat: 40.8, lng: -73.9 }, accuracyM: null });
    expect(created.markers[0].latlng).toEqual({ lat: 40.8, lng: -73.9 });
    expect(created.circles[0].map).toBeNull();
  });

  it('read-only: no click handler, a fixed pin and no keyboard button', async () => {
    const w = await mountSuspended(LocationMap, { props: { modelValue: { lat: 40.7, lng: -74 }, readonly: true } });
    await flush(10);
    expect(created.map!.handlers.has('click')).toBe(false);
    expect(created.markers[0].options.draggable).toBe(false);
    expect(created.map!.options.scrollWheelZoom).toBe(false);
    expect(w.find('[data-testid="pin-centre"]').exists()).toBe(false);
  });

  it('removes the map when it leaves the page', async () => {
    const w = await mountSuspended(LocationMap, { props: { modelValue: null } });
    await flush(10);
    w.unmount();
    expect(created.maps[0].removed).toBe(true);
  });
});

describe('LocationDetails (staff view)', () => {
  beforeEach(() => created.reset());

  it('shows how the location was given, the confirmed address, coordinates, device accuracy and the map link', async () => {
    const w = await mountSuspended(LocationDetails, {
      props: { location: { latitude: 40.7128, longitude: -74.006, source: 'gps', accuracy_m: 18.3, label: 'City Hall Park, Manhattan' } },
    });
    await flush(10);
    expect(w.find('[data-testid="location-source"]').text()).toBe("Your device's location (GPS)");
    expect(w.find('[data-testid="location-label"]').text()).toBe('City Hall Park, Manhattan');
    expect(w.find('[data-testid="location-coordinates"]').text()).toBe('40.712800, -74.006000');
    expect(w.find('[data-testid="location-accuracy"]').text()).toBe('± 18 m');
    expect(w.find('[data-testid="location-osm-link"]').attributes('href')).toContain('mlat=40.712800&mlon=-74.006000');
    expect(w.find('[data-testid="location-osm-link"]').attributes('rel')).toBe('noopener noreferrer');
    expect(created.markers[0].options.draggable).toBe(false);
  });

  it('a pin has no accuracy line; no location says so', async () => {
    const pin = await mountSuspended(LocationDetails, { props: { location: { latitude: 1, longitude: 2, source: 'map_pin', accuracy_m: null, label: null } } });
    expect(pin.find('[data-testid="location-source"]').text()).toBe('Pinned on the map');
    expect(pin.find('[data-testid="location-accuracy"]').exists()).toBe(false);
    expect(pin.find('[data-testid="location-label"]').text()).toBe('None was found when it was submitted');
    const none = await mountSuspended(LocationDetails, { props: { location: null } });
    expect(none.find('[data-testid="location-none"]').exists()).toBe(true);
  });
});
