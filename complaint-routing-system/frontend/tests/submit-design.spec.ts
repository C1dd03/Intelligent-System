/**
 * T20 the public complaint form: the behaviour its redesign must keep, and
 * the design (steps, messages, location choices, the two-line location, the
 * copy button, wording, focus, theme colours only). The API, the browser's
 * geolocation and Leaflet are all faked; no test asks for a real position,
 * loads tiles or reaches the backend.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SubmitPage from '~/pages/complaints/new.vue';
import { FetchStub, flush, httpError, record, signIn, signOut } from './helpers';
import { created } from './leaflet-fake';

vi.mock('leaflet', async () => (await import('./leaflet-fake')).leafletModule());
mockNuxtImport('navigateTo', () => vi.fn());

type Wrapper = Awaited<ReturnType<typeof mountSuspended>>;
const TEXT = 'The drain outside number 12 has been blocked for a week';

const realGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
function fakeGps(latitude = 40.712812, longitude = -74.006012, accuracy = 12): ReturnType<typeof vi.fn> {
  const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({ coords: { latitude, longitude, accuracy } } as GeolocationPosition));
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
  return getCurrentPosition;
}
function restoreGps(): void {
  if (realGeo) Object.defineProperty(navigator, 'geolocation', realGeo);
  else delete (navigator as unknown as Record<string, unknown>).geolocation;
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
async function pinAt(w: Wrapper, lat = 40.7, lng = -73.99): Promise<void> {
  await click(w, 'use-pin');
  created.map!.click({ lat, lng });
  await flush();
}
async function submit(w: Wrapper): Promise<void> {
  await w.find('[data-testid="step-submit"] form').trigger('submit');
  await flush(20);
}
const receiptFor = (location: unknown = null) =>
  () => ({ ...record({ complaint: { ...record().complaint, location } }), prediction_error: null, replayed: false });
const stored = (s: Storage): string => JSON.stringify(Array.from({ length: s.length }, (_, i) => s.getItem(s.key(i)!)));

describe('T20 submit page: behaviour', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    signOut();
    created.reset();
    fetch = new FetchStub().install();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    restoreGps();
  });

  it('opening the page asks for no position and sends no API request', async () => {
    const getCurrentPosition = fakeGps();
    await mountSuspended(SubmitPage);
    await flush(20);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(fetch.calls).toHaveLength(0);
  });

  it('Back from Location keeps the text; Change location from Confirm keeps the pin', async () => {
    fetch.on('GET', '/geocode/reverse', { label: null });
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'back-describe');
    expect((w.find('textarea').element as HTMLTextAreaElement).value).toBe(TEXT);

    await w.find('[data-testid="step-describe"] form').trigger('submit');
    await flush(20);
    await pinAt(w);
    await click(w, 'to-confirm');
    await click(w, 'change-location');
    expect(w.find('[data-testid="picked-summary"]').text()).toBe('Pinned on the map · 40.700000, -73.990000');
    expect((w.find('[data-testid="to-confirm"]').element as HTMLButtonElement).disabled).toBe(false);
  });

  it('after a complete flow neither localStorage nor sessionStorage holds the complaint text', async () => {
    fetch.on('POST', '/complaints', receiptFor());
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    await click(w, 'confirm-location');
    await submit(w);
    expect(w.find('[data-testid="receipt"]').exists()).toBe(true);
    expect(stored(localStorage)).not.toContain('drain');
    expect(stored(sessionStorage)).not.toContain('drain');
  });

  it('a reused submission_key is explained and the next attempt sends a different key', async () => {
    let calls = 0;
    fetch.on('POST', '/complaints', () => {
      calls++;
      if (calls === 1) throw httpError(409, 'submission_key was already used for a different complaint', 'Conflict');
      return receiptFor()();
    });
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    await click(w, 'confirm-location');
    await submit(w);
    expect(w.text()).toContain('This form was already used for a different complaint. Press Submit complaint again to send this one.');
    await submit(w);
    const [first, second] = fetch.requests('POST', '/complaints').map((c) => c.body as { submission_key: string });
    expect(second.submission_key).not.toBe(first.submission_key);
    expect(w.find('[data-testid="receipt"]').exists()).toBe(true);
  });
});

describe('T20 submit page: design', () => {
  const ROOT = resolve(__dirname, '..');
  const ADDRESS = 'Broadway, Manhattan, New York';
  const GPS = { latitude: 40.712812, longitude: -74.006012, source: 'gps', accuracy_m: 12 };
  const realClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const setClipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value });

  let fetch: FetchStub;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    signOut();
    created.reset();
    fetch = new FetchStub().install();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    restoreGps();
    if (realClipboard) Object.defineProperty(navigator, 'clipboard', realClipboard);
    else delete (navigator as unknown as Record<string, unknown>).clipboard;
  });

  const toSubmitStep = async (w: Wrapper) => {
    await click(w, 'to-confirm');
    await click(w, 'confirm-location');
  };
  /** the whole flow with no location, ending on the receipt */
  async function toReceipt(w: Wrapper, location: unknown = null): Promise<void> {
    fetch.on('POST', '/complaints', receiptFor(location));
    await describeProblem(w);
    await click(w, 'no-location');
    await toSubmitStep(w);
    await submit(w);
  }
  const oneH1 = (w: Wrapper) => {
    expect(w.findAll('h1').map((h: { text(): string }) => h.text())).toEqual(['Submit a complaint']);
  };
  const pressed = (w: Wrapper) => ['use-gps', 'use-pin', 'no-location'].map((id) => w.find(`[data-testid="${id}"]`).attributes('aria-pressed'));

  it('has exactly one h1 on each step, on the receipt and on the signed-in note', async () => {
    const w = await mountSuspended(SubmitPage);
    oneH1(w);
    await describeProblem(w);
    oneH1(w);
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    oneH1(w);
    await click(w, 'confirm-location');
    oneH1(w);
    fetch.on('POST', '/complaints', receiptFor());
    await submit(w);
    expect(w.find('[data-testid="receipt"]').exists()).toBe(true);
    oneH1(w);

    signIn('reviewer');
    const note = await mountSuspended(SubmitPage);
    expect(note.find('[data-testid="signed-in-note"]').exists()).toBe(true);
    oneH1(note);
  });

  it('the step list has all four labels and marks only the current step', async () => {
    const w = await mountSuspended(SubmitPage);
    const items = () => w.findAll('ol[aria-label="Steps"] li');
    const current = () => w.findAll('ol[aria-label="Steps"] li[aria-current="step"]').map((li) => li.text());
    expect(items().map((li) => li.text())).toEqual(['1 Describe', '2 Location', '3 Confirm', '4 Submit'].map((s) => s.replace(' ', '')));
    expect(current()).toEqual(['1Describe']);
    await describeProblem(w);
    expect(items()).toHaveLength(4);
    expect(items()[0].text()).toBe('Describe');      // finished: the check mark replaces the number
    expect(current()).toEqual(['2Location']);
  });

  it('shows the counter text once', async () => {
    const w = await mountSuspended(SubmitPage);
    await w.find('textarea').setValue('abc');
    await flush();
    expect(w.text().match(/3 \/ 5000 characters/g)).toHaveLength(1);
    expect(w.find('[data-testid="counter"]').text()).toBe('3 / 5000 characters');
  });

  it('says why Continue is disabled, and by how much the text is over the limit', async () => {
    const w = await mountSuspended(SubmitPage);
    expect(w.find('[data-testid="describe-help"]').text()).toBe('Write a description to continue.');
    await w.find('textarea').setValue('   ');
    await flush();
    expect(w.find('[data-testid="describe-help"]').exists()).toBe(true);
    await w.find('textarea').setValue('some text');
    await flush();
    expect(w.find('[data-testid="describe-help"]').exists()).toBe(false);
    expect(w.find('[data-testid="over-limit"]').exists()).toBe(false);

    await w.find('textarea').setValue('\u{1F6A7}'.repeat(5001));
    await flush();
    expect(w.find('[data-testid="over-limit"]').text()).toBe('Your description is too long. Please remove 1 character.');
    await w.find('textarea').setValue('\u{1F6A7}'.repeat(5003));
    await flush();
    expect(w.find('[data-testid="over-limit"]').text()).toBe('Your description is too long. Please remove 3 characters.');
    // the message for screen readers stays as it was when the limit was crossed
    expect(w.find('[data-testid="step-describe"] [role="status"]').text()).toBe('Your description is too long. Please remove 1 character.');
  });

  it('the three location choices have their titles and descriptions, only the chosen one is pressed, and help shows until one is chosen', async () => {
    fakeGps();
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    const row = (id: string) => w.find(`[data-testid="${id}"]`);
    expect(row('use-gps').text()).toContain('Use my current location');
    expect(row('use-gps').text()).toContain('Your browser will ask for permission first.');
    expect(row('use-pin').text()).toContain('Pin it on the map');
    expect(row('use-pin').text()).toContain('Mark the exact spot yourself.');
    expect(row('no-location').text()).toContain('Not about a specific place');
    expect(row('no-location').text()).toContain('For a problem with no fixed location.');
    for (const id of ['use-gps', 'use-pin', 'no-location']) expect(row(id).attributes('type')).toBe('button');
    expect(pressed(w)).toEqual(['false', 'false', 'false']);
    expect(w.find('[data-testid="location-help"]').text()).toBe('Choose one of the options to continue.');

    await click(w, 'no-location');
    expect(pressed(w)).toEqual(['false', 'false', 'true']);
    expect(w.find('[data-testid="location-help"]').exists()).toBe(false);
    await click(w, 'use-pin');
    expect(pressed(w)).toEqual(['false', 'true', 'false']);
    await click(w, 'use-gps');
    expect(pressed(w)).toEqual(['true', 'false', 'false']);
  });

  it('asks the person to check the pin after an unmoved GPS fix, not after the marker is dragged', async () => {
    fakeGps();
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'use-gps');
    expect(w.find('[data-testid="gps-check"]').text()).toBe('Check that the pin marks the problem, not just where you are. Drag it if it needs moving.');
    created.markers.at(-1)!.dragTo({ lat: 40.7131, lng: -74.0052 });
    await flush();
    expect(w.find('[data-testid="gps-check"]').exists()).toBe(false);
  });

  it('the two Change buttons open the right step with everything kept and send no request', async () => {
    fetch.on('GET', '/geocode/reverse', { label: null });
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await pinAt(w);
    await toSubmitStep(w);
    const before = fetch.calls.length;

    await click(w, 'edit-text');
    expect(w.find('[data-testid="step-describe"]').exists()).toBe(true);
    expect((w.find('textarea').element as HTMLTextAreaElement).value).toBe(TEXT);
    await w.find('[data-testid="step-describe"] form').trigger('submit');
    await flush(20);
    expect(w.find('[data-testid="picked-summary"]').text()).toBe('Pinned on the map · 40.700000, -73.990000');
    await toSubmitStep(w);
    expect(w.find('[data-testid="review-text"]').text()).toBe(TEXT);

    const afterWalk = fetch.calls.length;
    expect(afterWalk).toBe(before + 1);     // only the address lookup of the walk through Confirm
    await click(w, 'edit-location');
    expect(w.find('[data-testid="step-location"]').exists()).toBe(true);
    expect(w.find('[data-testid="picked-summary"]').text()).toBe('Pinned on the map · 40.700000, -73.990000');
    expect(fetch.calls.length).toBe(afterWalk);
  });

  it('review and receipt: the address first; with no address the coordinates; with no location the "No location" line', async () => {
    const lines = (w: Wrapper, id: string) => w.findAll(`[data-testid="${id}"] p`).map((p: { text(): string }) => p.text());

    fakeGps();
    fetch.on('GET', '/geocode/reverse', { label: ADDRESS });
    fetch.on('POST', '/complaints', receiptFor({ ...GPS, label: ADDRESS }));
    const w = await mountSuspended(SubmitPage);
    await describeProblem(w);
    await click(w, 'use-gps');
    await toSubmitStep(w);
    expect(lines(w, 'review-location')).toEqual([ADDRESS, "Your device's location (GPS) · 40.712812, -74.006012 · ± 12 m"]);
    await submit(w);
    expect(lines(w, 'receipt-location')).toEqual([`Location: ${ADDRESS}`, "Your device's location (GPS) · 40.712812, -74.006012 · ± 12 m"]);

    await click(w, 'submit-another');
    fetch.on('GET', '/geocode/reverse', { label: null });
    fetch.on('POST', '/complaints', receiptFor({ ...GPS, accuracy_m: null, source: 'map_pin', latitude: 40.7, longitude: -73.99 }));
    await describeProblem(w);
    await pinAt(w);
    await toSubmitStep(w);
    expect(lines(w, 'review-location')).toEqual(['40.700000, -73.990000', 'Pinned on the map']);
    await submit(w);
    expect(lines(w, 'receipt-location')).toEqual(['Location: 40.700000, -73.990000', 'Pinned on the map']);

    await click(w, 'submit-another');
    await toReceipt(w);
    expect(lines(w, 'receipt-location')).toEqual(['Location: No location (not about a specific place)']);
  });

  it('Copy reference writes the reference once and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    setClipboard({ writeText });
    const w = await mountSuspended(SubmitPage);
    await toReceipt(w);
    expect(w.find('[data-testid="receipt-ref"]').text()).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    await click(w, 'copy-reference');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    expect(w.find('[data-testid="copy-status"]').text()).toBe('Copied');
    expect(w.find('[data-testid="copy-status"]').attributes('role')).toBe('status');
    expect(w.find('[data-testid="receipt-ref"]').text()).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  });

  it('a refused copy says what to do, and without a clipboard the button is absent', async () => {
    setClipboard({ writeText: vi.fn(() => Promise.reject(new Error('refused'))) });
    const w = await mountSuspended(SubmitPage);
    await toReceipt(w);
    await click(w, 'copy-reference');
    expect(w.find('[data-testid="copy-status"]').text()).toBe('Could not copy. Select the reference and copy it yourself.');

    await click(w, 'submit-another');
    setClipboard(undefined);
    await toReceipt(w);
    expect(w.find('[data-testid="receipt"]').exists()).toBe(true);
    expect(w.find('[data-testid="copy-reference"]').exists()).toBe(false);
  });

  it('has the agreed wording, none of the old process, and nothing internal on the receipt', async () => {
    const w = await mountSuspended(SubmitPage);
    for (const s of [
      'No account needed. Tell us what is wrong and where. Staff check every complaint before an office acts on it.',
      'This is not an emergency service. For danger to people, call your local emergency number.',
      'Say what is wrong, and since when or how often.',
      'Name the street, building or a nearby landmark. You can also mark it on a map in the next step.',
      'Leave out personal details you do not want staff to see.',
    ]) expect(w.text()).toContain(s);

    await describeProblem(w);
    expect(w.text()).not.toContain('No account needed.');       // the Describe step only
    expect(w.text()).toContain('Choose one. The location only helps staff find the problem.');
    expect(w.text()).not.toContain('used to classify');
    await click(w, 'no-location');
    await toSubmitStep(w);
    const submitStep = w.text();
    expect(submitStep).toContain('After you submit, the system suggests which office should handle your complaint. Staff review it before anything is done. They can accept it, pass it to another office or decline it.');
    expect(submitStep).not.toContain('corrects or refers');

    fetch.on('POST', '/complaints', receiptFor());
    await submit(w);
    const receipt = w.find('[data-testid="receipt"]').text();
    for (const s of [
      'Received — a staff member will review it.',
      'Reference number',
      'What happens next',
      'The system suggests which office should handle your complaint.',
      'Staff review it. They can accept it, pass it to another office or decline it.',
      'Keep your reference number. You will need it if you ask about this complaint.',
      'This website does not show the progress of a complaint or send updates.',
      'Submit another',
    ]) expect(receipt).toContain(s);
    expect(receipt).not.toContain('decides which department');
    const lower = receipt.toLowerCase();
    expect(lower).not.toContain('confidence');
    expect(lower).not.toContain('the model');
    for (const name of ['Road Infrastructure', 'Waste & Sanitation', 'Public Works', 'Sanitation Department', 'Needs Manual Review']) expect(receipt).not.toContain(name);
  });

  it('moves focus to the new heading on a step change and on the receipt, but not on first load', async () => {
    fetch.on('POST', '/complaints', receiptFor());
    const w = await mountSuspended(SubmitPage, { attachTo: document.body });
    await flush(20);
    expect(document.activeElement?.tagName).not.toBe('H2');
    expect(document.activeElement?.tagName).not.toBe('TEXTAREA');

    await describeProblem(w);
    expect(document.activeElement?.textContent).toBe('Where is the problem?');
    await click(w, 'no-location');
    await click(w, 'to-confirm');
    expect(document.activeElement?.textContent).toBe('Confirm the location');
    await click(w, 'confirm-location');
    expect(document.activeElement?.textContent).toBe('Check and submit');
    await submit(w);
    expect(document.activeElement?.textContent).toBe('Received — a staff member will review it.');
    await click(w, 'submit-another');
    expect(document.activeElement?.textContent).toBe('Describe the problem');
    w.unmount();
  });

  it('takes its colours from the theme, loads nothing from elsewhere and uses no Roboto text classes', () => {
    const page = readFileSync(join(ROOT, 'pages/complaints/new.vue'), 'utf8');
    const styles = [...page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
    expect(styles).toContain('--v-theme-primary');
    expect(styles).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(styles).not.toMatch(/\brgba?\(\s*\d/i);
    expect(styles).not.toMatch(/https?:/i);

    const banned = /\b(text-h\d|text-subtitle-\d|text-body-\d|text-caption|text-medium-emphasis)\b/;
    expect(page.slice(0, page.indexOf('<script'))).not.toMatch(banned);
    const map = readFileSync(join(ROOT, 'components/location/LocationMap.vue'), 'utf8');
    const start = map.indexOf('v-if="!readonly && ready" class="d-flex');
    const controls = map.slice(start, map.indexOf('</template>', start));
    expect(controls).toContain('data-testid="pin-centre"');
    expect(controls).not.toMatch(banned);
    expect(controls).not.toContain('size="small"');
  });
});
