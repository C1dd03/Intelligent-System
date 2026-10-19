/**
 * T9 the submit page: describe -> location (GPS, map pin or none) -> confirm
 * -> submit. The API, the browser's geolocation and Leaflet are all faked; no
 * test asks for a real position, loads tiles or reaches the backend.
 */
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SubmitPage from '~/pages/complaints/new.vue';
import { FetchStub, flush, httpError, networkError, record, signIn, signOut } from './helpers';
import { created } from './leaflet-fake';

vi.mock('leaflet', async () => (await import('./leaflet-fake')).leafletModule());
mockNuxtImport('navigateTo', () => vi.fn());

type Wrapper = Awaited<ReturnType<typeof mountSuspended>>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TEXT = '  The street light outside number 12 has been off for a week!!  ';

const realGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
function allowGps(latitude = 40.712812, longitude = -74.006012, accuracy = 12): void {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude, longitude, accuracy } } as GeolocationPosition) },
  });
}
function refuseGps(code: number): void {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code, message: 'refused' } as GeolocationPositionError) },
  });
}

const click = async (w: Wrapper, id: string) => {
  await w.find(`[data-testid="${id}"]`).trigger('click');
  await flush(20);
};
async function describeProblem(w: Wrapper, text = TEXT): Promise<void> {
  await w.find('textarea').setValue(text);
  await flush();
  await w.find('[data-testid="step-describe"] form').trigger('submit');
  await flush(20);
}
async function submit(w: Wrapper): Promise<void> {
  await w.find('[data-testid="step-submit"] form').trigger('submit');
  await flush(20);
}
const submitted = (fetch: FetchStub) => fetch.requests('POST', '/complaints').map((c) => c.body as Record<string, unknown>);
const receiptFor = (location: unknown = null, extra: Record<string, unknown> = {}) =>
  () => ({ ...record({ complaint: { ...record().complaint, location } }), prediction_error: null, replayed: false, ...extra });

describe('T9 submit page', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    signOut();
    created.reset();
    fetch = new FetchStub().install();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (realGeo) Object.defineProperty(navigator, 'geolocation', realGeo);
    else delete (navigator as unknown as Record<string, unknown>).geolocation;
  });

  it.each([['reviewer', '/review'], ['superadmin', '/review'], ['admin', null]] as const)(
    'a signed-in %s sees a note instead of the form and sends nothing (complaints come from the public)',
    async (role, home) => {
      signIn(role);
      const w = await mountSuspended(SubmitPage);
      expect(w.find('[data-testid="signed-in-note"]').text()).toContain('Signed-in accounts monitor complaints and do not submit them');
      expect(w.find('textarea').exists()).toBe(false);
      expect(w.find('[data-testid="to-location"]').exists()).toBe(false);
      expect(w.find('[data-testid="to-monitor"]').exists()).toBe(home !== null);
      expect(fetch.requests('POST', '/complaints')).toHaveLength(0);
    },
  );

  it('step 1 needs non-blank text of at most 5000 code points, counted as code points', async () => {
    const w = await mountSuspended(SubmitPage);
    const next = () => w.find('[data-testid="to-location"]').element as HTMLButtonElement;
    expect(next().disabled).toBe(true);
    await w.find('textarea').setValue('   \n');
    await flush();
    expect(next().disabled).toBe(true);
    await w.find('textarea').setValue('\u{1F6A7}'.repeat(5000));
    await flush();
    expect(w.find('[data-testid="counter"]').text()).toBe('5000 / 5000 characters');
    expect(next().disabled).toBe(false);
    await w.find('textarea').setValue('\u{1F6A7}'.repeat(5001));
    await flush();
    expect(w.find('[data-testid="counter"]').text()).toBe('5001 / 5000 characters');
    expect(next().disabled).toBe(true);
    expect(w.text()).toContain('This is not an emergency service');
  });

  it('GPS: the device fix is shown, confirmed with its looked-up address and accuracy, and sent with a submission key', async () => {
    allowGps();
    fetch.on('GET', '/geocode/reverse', { label: 'Broadway, Manhattan, New York' });
    fetch.on('POST', '/complaints', receiptFor({ latitude: 40.712812, longitude: -74.006012, source: 'gps', accuracy_m: 12, label: 'Broadway, Manhattan, New York' }));
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    expect(navigator.geolocation).toBeDefined();
    expect((w.find('[data-testid="to-confirm"]').element as HTMLButtonElement).disabled).toBe(true);   // nothing chosen yet

    await click(w, 'use-gps');
    expect(w.find('[data-testid="picked-summary"]').text()).toBe("Your device's location (GPS) · 40.712812, -74.006012 · ± 12 m");
    expect(created.markers.at(-1)!.latlng).toEqual({ lat: 40.712812, lng: -74.006012 });
    expect(created.circles.at(-1)!.radius).toBe(12);

    await click(w, 'to-confirm');
    expect(fetch.requests('GET', '/geocode/reverse')[0].query).toEqual({ lat: 40.712812, lng: -74.006012 });
    expect(w.find('[data-testid="confirm-address"]').text()).toBe('Broadway, Manhattan, New York');
    expect(w.find('[data-testid="confirm-coordinates"]').text()).toBe('40.712812, -74.006012');
    expect(w.find('[data-testid="confirm-accuracy"]').text()).toBe('± 12 m');

    await click(w, 'confirm-location');
    expect(w.find('[data-testid="review-location"]').text()).toContain('Broadway, Manhattan, New York');
    await submit(w);
    const [body] = submitted(fetch);
    expect(body).toEqual({
      text: TEXT, channel: 'web',
      location: { latitude: 40.712812, longitude: -74.006012, source: 'gps', accuracy_m: 12, label: 'Broadway, Manhattan, New York' },
      submission_key: expect.stringMatching(UUID),
    });
    expect(fetch.requests('POST', '/complaints')[0].headers.Authorization).toBeUndefined();

    const receipt = w.find('[data-testid="receipt"]');
    expect(receipt.text()).toContain('Received — a staff member will review it.');
    expect(w.find('[data-testid="receipt-ref"]').text()).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    expect(w.find('[data-testid="receipt-location"]').text()).toContain('Broadway, Manhattan, New York');
    // the receipt never shows the model's suggestion (G4)
    const html = w.html();
    for (const forbidden of ['Road Infrastructure', 'Public Works', '0.9959', '99.6', 'confidence']) expect(html).not.toContain(forbidden);
  });

  it('GPS refused: explains why, offers the pin, and the pinned point is sent without accuracy; a failed address lookup keeps the coordinates', async () => {
    refuseGps(1);
    fetch.on('GET', '/geocode/reverse', () => { throw httpError(502, 'address lookup failed; the selected coordinates are kept', 'Bad Gateway'); });
    fetch.on('POST', '/complaints', receiptFor({ latitude: 40.7, longitude: -73.99, source: 'map_pin', accuracy_m: null, label: null }));
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'use-gps');
    expect(w.find('[data-testid="gps-problem"]').text()).toContain('Location access was not allowed');
    expect((w.find('[data-testid="to-confirm"]').element as HTMLButtonElement).disabled).toBe(true);

    await click(w, 'gps-fallback-pin');
    expect(w.find('[data-testid="gps-problem"]').exists()).toBe(false);
    expect(w.find('[data-testid="pin-prompt"]').exists()).toBe(true);
    created.map!.click({ lat: 40.7, lng: -73.99 });
    await flush();
    expect(w.find('[data-testid="picked-summary"]').text()).toBe('Pinned on the map · 40.700000, -73.990000');

    await click(w, 'to-confirm');
    expect(w.find('[data-testid="confirm-address"]').text()).toBe('The address could not be looked up. The coordinates below will be sent.');
    expect(w.find('[data-testid="confirm-accuracy"]').exists()).toBe(false);
    await click(w, 'confirm-location');
    await submit(w);
    expect(submitted(fetch)[0].location).toEqual({ latitude: 40.7, longitude: -73.99, source: 'map_pin' });
    expect(w.find('[data-testid="receipt"]').exists()).toBe(true);
  });

  it.each([
    [2, 'could not determine its location'],
    [3, 'took too long'],
  ])('GPS error code %i is explained (%s)', async (code, message) => {
    refuseGps(code);
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'use-gps');
    expect(w.find('[data-testid="gps-problem"]').text()).toContain(message);
  });

  it('moving the GPS marker turns it into a pin: no accuracy is kept or sent', async () => {
    allowGps(40.7128, -74.006, 35);
    fetch.on('GET', '/geocode/reverse', { label: null });
    fetch.on('POST', '/complaints', receiptFor());
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'use-gps');
    created.markers.at(-1)!.dragTo({ lat: 40.7131, lng: -74.0052 });
    await flush();
    expect(w.find('[data-testid="moved-note"]').exists()).toBe(true);
    expect(w.find('[data-testid="picked-summary"]').text()).toBe('Pinned on the map · 40.713100, -74.005200');
    await click(w, 'to-confirm');
    expect(w.find('[data-testid="confirm-address"]').text()).toContain('No address is known for this point');
    expect(w.find('[data-testid="confirm-accuracy"]').exists()).toBe(false);
    await click(w, 'confirm-location');
    await submit(w);
    expect(submitted(fetch)[0].location).toEqual({ latitude: 40.7131, longitude: -74.0052, source: 'map_pin' });
  });

  it('a coarse GPS fix is shown with a warning to check the pin', async () => {
    allowGps(40.7, -74, 850);
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'use-gps');
    expect(w.find('[data-testid="gps-coarse"]').text()).toContain('only accurate to about ± 850 m');
  });

  it('place search runs only when asked, through the backend, and a result places the pin; an unavailable search is hidden', async () => {
    fetch.on('GET', '/geocode/search', [{ label: 'City Hall Park, Manhattan', latitude: 40.7127, longitude: -74.0059 }]);
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'use-pin');
    await w.find('[data-testid="place-query"] input').setValue('City Hall');
    await flush(20);
    expect(fetch.requests('GET', '/geocode/search')).toHaveLength(0);       // no lookups while typing
    await w.find('form[role="search"]').trigger('submit');
    await flush(20);
    expect(fetch.requests('GET', '/geocode/search')[0].query).toEqual({ q: 'City Hall', lat: 40.7128, lng: -74.006 });
    await click(w, 'place-result-0');
    expect(w.find('[data-testid="picked-summary"]').text()).toBe('Pinned on the map · 40.712700, -74.005900');
    expect(created.map!.center).toEqual({ lat: 40.7127, lng: -74.0059 });

    fetch.on('GET', '/geocode/search', () => { throw httpError(503, 'address lookup is not configured on this server', 'Service Unavailable'); });
    await w.find('[data-testid="place-query"] input').setValue('Somewhere else');
    await w.find('form[role="search"]').trigger('submit');
    await flush(20);
    expect(w.find('[data-testid="search-message"]').text()).toContain('Place search is not available');
    expect(w.find('form[role="search"]').exists()).toBe(false);
  });

  it('"not about a specific place" sends no location', async () => {
    fetch.on('POST', '/complaints', receiptFor());
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    expect(w.find('[data-testid="confirm-none"]').exists()).toBe(true);
    expect(fetch.requests('GET', '/geocode/reverse')).toHaveLength(0);
    await click(w, 'confirm-location');
    await submit(w);
    expect(submitted(fetch)[0]).toMatchObject({ text: TEXT, location: null });
    expect(w.find('[data-testid="receipt-location"]').text()).toContain('No location');
  });

  it('a lost answer can be retried with the same key; a double submit sends one request; changed content gets a new key', async () => {
    let calls = 0;
    let release: (() => void) | null = null;
    fetch.on('POST', '/complaints', () => {
      calls++;
      if (calls === 1) throw networkError();
      return new Promise((resolve) => { release = () => resolve(receiptFor(null, { replayed: true })()); });
    });
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    await click(w, 'confirm-location');

    await submit(w);
    expect(w.text()).toContain('if the first attempt did arrive, it is not stored twice');
    // going back and confirming the same content keeps the key
    await click(w, 'back-confirm');
    await click(w, 'confirm-location');
    await w.find('[data-testid="step-submit"] form').trigger('submit');
    await w.find('[data-testid="step-submit"] form').trigger('submit');      // second click while the first is in flight
    await flush(20);
    expect(submitted(fetch)).toHaveLength(2);
    release!();
    await flush(20);
    const [first, second] = submitted(fetch);
    expect(second.submission_key).toBe(first.submission_key);
    expect(w.find('[data-testid="receipt-replayed"]').exists()).toBe(true);

    // a new complaint gets a new key
    await click(w, 'submit-another');
    fetch.on('POST', '/complaints', receiptFor());
    await describeProblem(w, 'a different complaint about a blocked drain');
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    await click(w, 'confirm-location');
    await submit(w);
    expect(submitted(fetch)[2].submission_key).not.toBe(first.submission_key);
  });

  it('a 400 shows the backend message; a prediction_error still yields the receipt without the error', async () => {
    fetch.on('POST', '/complaints', () => { throw httpError(400, ['location.latitude must be a number between -90 and 90'], 'Bad Request'); });
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    await click(w, 'confirm-location');
    await submit(w);
    expect(w.text()).toContain('location.latitude must be a number between -90 and 90');
    expect(w.find('[data-testid="receipt"]').exists()).toBe(false);

    fetch.on('POST', '/complaints', () => ({ ...record({}, null), prediction_error: { reason: 'unavailable', message: 'ML service unreachable' }, replayed: false }));
    await submit(w);
    expect(w.find('[data-testid="receipt"]').exists()).toBe(true);
    expect(w.html()).not.toContain('unreachable');
  });
});
