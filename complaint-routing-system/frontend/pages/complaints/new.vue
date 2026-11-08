<!--
  Submit a complaint (decision G4), in four steps:
    1 describe the problem (sent exactly as typed, channel 'web')
    2 say where: the device's location (on request only), a pin on the map, or
      "not about a specific place"; a refused or failed GPS request offers the pin
    3 confirm the location: map preview, approximate address (lookup through the
      backend; a failed lookup keeps the coordinates), coordinates, accuracy for
      an unmoved GPS fix only
    4 submit, with a submission_key repeated on retries so a double click or a
      network retry stores one complaint
  The receipt shows the reference, the time and what happens next: the system
  suggests an office, and that office's staff approve, forward or reject the
  complaint. No category, office or score is shown to the public, and the
  website does not report a complaint's progress.
  From 960px the steps are a rail beside the content; below that a row above it.
  Each step change moves focus to the new heading.
  Complaints come from the public, signed out: a signed-in account (reviewer,
  department admin, super administrator) sees a note instead of the form, and
  the backend refuses a signed-in submission too.
-->
<template>
  <div class="submit-page">
    <div class="submit-layout" :class="{ 'submit-layout--rail': !auth.isLoggedIn && !receipt }">
      <header class="submit-header">
        <h1 class="submit-title">Submit a complaint</h1>
        <p v-if="!auth.isLoggedIn && !receipt && step === 0" class="submit-lead">
          No account needed. Tell us what is wrong and where. Staff check every complaint before an office acts on it.
        </p>
      </header>

      <ol v-if="!auth.isLoggedIn && !receipt" class="steps" aria-label="Steps">
        <li
          v-for="(label, i) in STEPS"
          :key="label"
          :class="{ 'steps__item--current': i === step, 'steps__item--done': i < step }"
          :aria-current="i === step ? 'step' : undefined"
          class="steps__item"
        >
          <span class="steps__number"><v-icon v-if="i < step" :icon="mdiCheck" size="20" /><template v-else>{{ i + 1 }}</template></span>
          <span class="steps__label">{{ label }}</span>
        </li>
      </ol>

      <div class="submit-content">
        <v-alert v-if="auth.isLoggedIn" type="info" color="primary" variant="tonal" data-testid="signed-in-note">
          <p class="mb-2">
            You are signed in as <strong>{{ auth.user?.display_name }}</strong>. Signed-in accounts monitor complaints and do not submit them:
            complaints come from the public through this page, without signing in.
          </p>
          <v-btn v-if="staffHome" color="primary" variant="flat" :to="staffHome" data-testid="to-monitor">Go to the complaints</v-btn>
        </v-alert>

        <section v-else-if="receipt" class="panel" data-testid="receipt">
          <div class="receipt-head">
            <v-icon :icon="mdiCheckCircleOutline" class="receipt-head__icon" />
            <h2 ref="stepHeading" class="step-title" tabindex="-1">Received — a staff member will review it.</h2>
          </div>
          <p v-if="receipt.replayed" class="block" data-testid="receipt-replayed">This complaint had already been received; nothing was sent twice.</p>
          <p class="field-label">Reference number</p>
          <p class="receipt-number"><span class="receipt-ref" data-testid="receipt-ref">{{ receipt.complaint.complaint_id }}</span></p>
          <div v-if="canCopy" class="copy-row">
            <v-btn variant="outlined" :prepend-icon="mdiContentCopy" data-testid="copy-reference" @click="copyReference">Copy reference</v-btn>
            <p class="copy-row__status" role="status" data-testid="copy-status">{{ copyStatus }}</p>
          </div>
          <p class="block">Submitted: <LocalTime :iso="receipt.complaint.submitted_at_utc" /></p>
          <div class="block" data-testid="receipt-location">
            <p class="location-main">Location: {{ receiptLocation.main }}</p>
            <p v-if="receiptLocation.detail" class="quiet">{{ receiptLocation.detail }}</p>
          </div>
          <v-divider class="section-divider" />
          <h3 class="section-title">What happens next</h3>
          <ol class="next-steps">
            <li>The system suggests which office should handle your complaint.</li>
            <li>Staff review it. They can accept it, pass it to another office or decline it.</li>
            <li>Keep your reference number. You will need it if you ask about this complaint.</li>
          </ol>
          <p class="block">This website does not show the progress of a complaint or send updates.</p>
          <div class="actions">
            <div class="actions__primary">
              <v-btn color="primary" variant="flat" data-testid="submit-another" @click="reset">Submit another</v-btn>
            </div>
          </div>
        </section>

        <template v-else>
          <!-- 1 describe -->
          <section v-if="step === 0" class="panel" aria-labelledby="step-describe" data-testid="step-describe">
            <h2 id="step-describe" ref="stepHeading" class="step-title" tabindex="-1">Describe the problem</h2>
            <div class="emergency">
              <v-icon :icon="mdiAlertOutline" class="emergency__icon" />
              <p>This is not an emergency service. For danger to people, call your local emergency number.</p>
            </div>
            <ul class="tips">
              <li>Say what is wrong, and since when or how often.</li>
              <li>Name the street, building or a nearby landmark. You can also mark it on a map in the next step.</li>
              <li>Leave out personal details you do not want staff to see.</li>
            </ul>
            <form @submit.prevent="toLocation">
              <v-textarea
                v-model="text"
                label="Describe the problem"
                rows="6"
                auto-grow
                :error="overLimit"
                hide-details
                data-testid="complaint-text"
              />
              <p class="counter" :class="{ 'counter--over': overLimit }" data-testid="counter">{{ counter }}</p>
              <p v-if="overLimit" class="over-limit" data-testid="over-limit">{{ overLimitMessage }}</p>
              <span class="d-sr-only" role="status">{{ overLimitAnnouncement }}</span>
              <div class="actions">
                <div class="actions__primary">
                  <p v-if="textBlank" class="actions__help" data-testid="describe-help">Write a description to continue.</p>
                  <v-btn type="submit" color="primary" variant="flat" :disabled="!textValid" data-testid="to-location">Continue</v-btn>
                </div>
              </div>
            </form>
          </section>

          <!-- 2 location -->
          <section v-else-if="step === 1" class="panel" aria-labelledby="step-location" data-testid="step-location">
            <h2 id="step-location" ref="stepHeading" class="step-title" tabindex="-1">Where is the problem?</h2>
            <p class="block">Choose one. The location only helps staff find the problem.</p>
            <div class="choices" role="group" aria-label="How to give the location">
              <button
                type="button" class="choice" :class="{ 'choice--chosen': mode === 'gps' }" :aria-pressed="mode === 'gps'"
                :disabled="locating" data-testid="use-gps" @click="useGps"
              >
                <v-progress-circular v-if="locating" indeterminate size="24" width="2" class="choice__icon" aria-hidden="true" />
                <v-icon v-else :icon="mdiCrosshairsGps" class="choice__icon" />
                <span class="choice__text">
                  <span class="choice__title">Use my current location</span>
                  <span class="choice__description">Your browser will ask for permission first.</span>
                </span>
              </button>
              <button
                type="button" class="choice" :class="{ 'choice--chosen': mode === 'pin' }" :aria-pressed="mode === 'pin'"
                data-testid="use-pin" @click="usePin"
              >
                <v-icon :icon="mdiMapMarkerOutline" class="choice__icon" />
                <span class="choice__text">
                  <span class="choice__title">Pin it on the map</span>
                  <span class="choice__description">Mark the exact spot yourself.</span>
                </span>
              </button>
              <button
                type="button" class="choice" :class="{ 'choice--chosen': mode === 'none' }" :aria-pressed="mode === 'none'"
                data-testid="no-location" @click="chooseNone"
              >
                <v-icon :icon="mdiMapMarkerOffOutline" class="choice__icon" />
                <span class="choice__text">
                  <span class="choice__title">Not about a specific place</span>
                  <span class="choice__description">For a problem with no fixed location.</span>
                </span>
              </button>
            </div>

            <p v-if="locating" class="block" role="status" data-testid="gps-locating">Finding your location… your browser may ask for permission.</p>
            <v-alert v-if="geoProblem" type="warning" variant="tonal" class="mb-4" role="alert" data-testid="gps-problem">
              <p class="mb-2">{{ geoProblemMessage(geoProblem) }}</p>
              <v-btn color="warning" variant="flat" data-testid="gps-fallback-pin" @click="usePin">Pin it on the map</v-btn>
            </v-alert>
            <p v-if="mode === 'none'" class="block" data-testid="none-chosen">No location will be attached. Staff will rely on your description.</p>

            <template v-if="mapShown">
              <form v-if="searchAvailable" class="search-form d-flex ga-2 align-start mb-2" role="search" @submit.prevent="search">
                <v-text-field
                  v-model="query" label="Search for a place (optional)" hide-details maxlength="200"
                  autocomplete="off" data-testid="place-query"
                />
                <v-btn type="submit" variant="outlined" :disabled="query.trim().length < 3 || searching" :loading="searching" data-testid="place-search">Search</v-btn>
              </form>
              <p v-if="searchMessage" class="quiet block" role="status" data-testid="search-message">{{ searchMessage }}</p>
              <v-list v-if="results.length" class="mb-2 border rounded" aria-label="Places found" data-testid="place-results">
                <v-list-item v-for="(r, i) in results" :key="i" :title="r.label" :prepend-icon="mdiMapMarkerOutline" :data-testid="`place-result-${i}`" @click="choosePlace(r)" />
              </v-list>
              <p v-if="!picked" class="block" data-testid="pin-prompt">Click or tap the map where the problem is.</p>
              <div ref="mapBlock" class="map-block">
                <LocationMap ref="mapRef" :model-value="pickedPoint" :accuracy-m="picked?.accuracyM ?? null" @update:model-value="movePin" />
              </div>
              <p v-if="picked" class="picked-summary" data-testid="picked-summary">
                {{ describeSource(picked.source) }} · {{ formatLatLng(picked) }}<template v-if="picked.accuracyM !== null"> · {{ formatAccuracy(picked.accuracyM) }}</template>
              </p>
              <p v-if="picked?.source === 'gps'" class="gps-check" data-testid="gps-check">
                Check that the pin marks the problem, not just where you are. Drag it if it needs moving.
              </p>
              <v-alert v-if="coarse" type="info" color="primary" variant="tonal" density="compact" class="mt-2" data-testid="gps-coarse">
                Your device reports this location is only accurate to about {{ formatAccuracy(picked!.accuracyM!) }}. Check the pin and drag it to the right
                place if needed.
              </v-alert>
              <p v-if="movedFromGps" class="quiet" data-testid="moved-note">
                You moved the pin, so it is sent as a pinned location without GPS accuracy.
              </p>
            </template>

            <div class="actions">
              <v-btn variant="text" :prepend-icon="mdiArrowLeft" data-testid="back-describe" @click="step = 0">Back</v-btn>
              <div class="actions__primary">
                <p v-if="!locationChosen" class="actions__help" data-testid="location-help">Choose one of the options to continue.</p>
                <v-btn color="primary" variant="flat" :disabled="!locationChosen" data-testid="to-confirm" @click="toConfirm">Continue</v-btn>
              </div>
            </div>
          </section>

          <!-- 3 confirm -->
          <section v-else-if="step === 2" class="panel" aria-labelledby="step-confirm" data-testid="step-confirm">
            <h2 id="step-confirm" ref="stepHeading" class="step-title" tabindex="-1">Confirm the location</h2>
            <template v-if="picked">
              <p class="block">Check that the pin marks the right place.</p>
              <LocationMap
                readonly :model-value="pickedPoint" :accuracy-m="picked.accuracyM" height="240px"
                aria-label="Map showing the location you chose"
              />
              <dl class="details">
                <dt>Approximate address</dt>
                <dd class="details__address" data-testid="confirm-address" aria-live="polite">{{ addressText }}</dd>
                <dt>Given by</dt>
                <dd data-testid="confirm-source">{{ describeSource(picked.source) }}</dd>
                <template v-if="picked.accuracyM !== null">
                  <dt>Accuracy (reported by your device)</dt>
                  <dd data-testid="confirm-accuracy">{{ formatAccuracy(picked.accuracyM) }}</dd>
                </template>
                <dt>Coordinates</dt>
                <dd class="details__quiet" data-testid="confirm-coordinates">{{ formatLatLng(picked) }}</dd>
              </dl>
              <p class="quiet">
                Addresses come from OpenStreetMap and may be approximate; staff see the coordinates as well.
              </p>
            </template>
            <p v-else class="block" data-testid="confirm-none">No location will be attached. Staff will rely on your description.</p>
            <div class="actions">
              <v-btn variant="outlined" :prepend-icon="mdiArrowLeft" data-testid="change-location" @click="step = 1">Change location</v-btn>
              <v-btn color="primary" variant="flat" data-testid="confirm-location" @click="confirmLocation">
                {{ picked ? 'Confirm location' : 'Continue without a location' }}
              </v-btn>
            </div>
          </section>

          <!-- 4 submit -->
          <section v-else class="panel" aria-labelledby="step-submit" data-testid="step-submit">
            <h2 id="step-submit" ref="stepHeading" class="step-title" tabindex="-1">Check and submit</h2>
            <ApiErrorAlert :error="error" />
            <div class="review-head">
              <h3 class="section-title">Your complaint</h3>
              <v-btn variant="text" aria-label="Change your complaint" :disabled="busy" data-testid="edit-text" @click="step = 0">Change</v-btn>
            </div>
            <p class="pre-wrap review-text" data-testid="review-text">{{ text }}</p>
            <v-divider class="section-divider" />
            <div class="review-head">
              <h3 class="section-title">Location</h3>
              <v-btn variant="text" aria-label="Change the location" :disabled="busy" data-testid="edit-location" @click="step = 1">Change</v-btn>
            </div>
            <div data-testid="review-location">
              <p class="location-main">{{ reviewLocation.main }}</p>
              <p v-if="reviewLocation.detail" class="quiet">{{ reviewLocation.detail }}</p>
            </div>
            <v-divider class="section-divider" />
            <p>
              After you submit, the system suggests which office should handle your complaint. Staff review it before anything is done. They can accept it,
              pass it to another office or decline it.
            </p>
            <form class="actions" @submit.prevent="submit">
              <v-btn variant="text" :prepend-icon="mdiArrowLeft" :disabled="busy" data-testid="back-confirm" @click="step = 2">Back</v-btn>
              <v-btn type="submit" color="primary" variant="flat" :disabled="busy" :loading="busy" data-testid="submit">Submit complaint</v-btn>
            </form>
          </section>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  mdiAlertOutline, mdiArrowLeft, mdiCheck, mdiCheckCircleOutline, mdiContentCopy, mdiCrosshairsGps, mdiMapMarkerOffOutline, mdiMapMarkerOutline,
} from '@mdi/js';

import type { ComplaintLocation, PlaceResult, SubmitResult } from '~/types';
import { isApiError, type ApiError } from '~/utils/errors';
import {
  COARSE_ACCURACY_M, describeSource, formatAccuracy, formatLatLng, type GeoProblemKind, geoProblemMessage, type LatLng, newSubmissionKey,
  type PickedLocation, parseLatLng, toSubmitLocation,
} from '~/utils/location';
import { codePointLength, isBlank, MAX_COMPLAINT_TEXT_CHARS } from '~/utils/text';

definePageMeta({ access: 'public', title: 'Submit a complaint' });

const STEPS = ['Describe', 'Location', 'Confirm', 'Submit'] as const;
const SUBMISSION_KEY_REUSED = 'submission_key was already used for a different complaint';

const api = useApi();
const auth = useAuthStore();
const config = useRuntimeConfig().public;
const { locating, locate } = useGeolocation();
/** where a signed-in staff member monitors complaints */
const staffHome = computed(() => ({ reviewer: '/review', department_admin: '/review', superadmin: '/review' } as Record<string, string>)[auth.role ?? ''] ?? null);

const step = ref(0);
const text = ref('');
/** the heading of whatever is showing: the step's, or the receipt's */
const stepHeading = ref<HTMLElement | null>(null);

// ---- step 1
const length = computed(() => codePointLength(text.value));
const overLimit = computed(() => length.value > MAX_COMPLAINT_TEXT_CHARS);
const counter = computed(() => `${length.value} / ${MAX_COMPLAINT_TEXT_CHARS} characters`);
const textValid = computed(() => !isBlank(text.value) && !overLimit.value);
const textBlank = computed(() => isBlank(text.value));
const overLimitMessage = computed(() => {
  const n = length.value - MAX_COMPLAINT_TEXT_CHARS;
  return `Your description is too long. Please remove ${n} ${n === 1 ? 'character' : 'characters'}.`;
});
// the visible message follows every keystroke; screen readers hear it once, when the limit is crossed
const overLimitAnnouncement = ref('');
watch(overLimit, (over) => {
  overLimitAnnouncement.value = over ? overLimitMessage.value : '';
});

function toLocation(): void {
  if (textValid.value) step.value = 1;
}

// ---- step 2
type Mode = 'gps' | 'pin' | 'none' | null;
const mode = ref<Mode>(null);
const picked = ref<PickedLocation | null>(null);
const pickedPoint = computed<LatLng | null>(() => (picked.value ? { lat: picked.value.lat, lng: picked.value.lng } : null));
const geoProblem = ref<GeoProblemKind | null>(null);
const movedFromGps = ref(false);
const mapRef = ref<{ focus: (p: LatLng, zoom?: number) => void } | null>(null);
const mapBlock = ref<HTMLElement | null>(null);
const coarse = computed(() => picked.value?.source === 'gps' && picked.value.accuracyM !== null && picked.value.accuracyM > COARSE_ACCURACY_M);
const locationChosen = computed(() => mode.value === 'none' || picked.value !== null);
const mapShown = computed(() => mode.value === 'pin' || (mode.value === 'gps' && picked.value !== null));

// a choice that shows the map brings it into view (a step change scrolls to the top instead: mapShown does not change then)
watch(mapShown, (shown) => {
  if (!shown) return;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  mapBlock.value?.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
}, { flush: 'post' });

async function useGps(): Promise<void> {
  geoProblem.value = null;
  mode.value = 'gps';
  const result = await locate();
  if (!result.ok) {
    geoProblem.value = result.kind;
    if (!picked.value) mode.value = null;
    return;
  }
  picked.value = { lat: result.fix.lat, lng: result.fix.lng, source: 'gps', accuracyM: result.fix.accuracyM };
  movedFromGps.value = false;
  mapRef.value?.focus(result.fix);
}

function usePin(): void {
  geoProblem.value = null;
  mode.value = 'pin';
}

function chooseNone(): void {
  geoProblem.value = null;
  mode.value = 'none';
  picked.value = null;
  results.value = [];
}

/** The person placed or moved the pin: from now on it is their pin, with no measured accuracy. */
function movePin(p: LatLng): void {
  if (picked.value?.source === 'gps') movedFromGps.value = true;
  picked.value = { lat: p.lat, lng: p.lng, source: 'map_pin', accuracyM: null };
  mode.value = 'pin';
}

// place search through the backend (explicit search only: no lookups while typing)
const query = ref('');
const searching = ref(false);
const searchAvailable = ref(true);
const searchMessage = ref('');
const results = ref<PlaceResult[]>([]);

async function search(): Promise<void> {
  const q = query.value.trim();
  if (q.length < 3 || searching.value) return;
  searching.value = true;
  searchMessage.value = '';
  results.value = [];
  try {
    const near = picked.value ?? parseLatLng(config.mapCenter) ?? undefined;
    results.value = await api.geocodeSearch(q, near ? { lat: near.lat, lng: near.lng } : undefined);
    if (!results.value.length) searchMessage.value = 'No places found. Try other words, or move the map and place the pin yourself.';
  } catch (e) {
    const status = isApiError(e) ? e.status : 0;
    if (status === 503) {
      searchAvailable.value = false;
      searchMessage.value = 'Place search is not available. Move the map and place the pin yourself.';
    } else if (status === 429) {
      searchMessage.value = 'Place search is busy. Wait a few seconds and try again, or place the pin yourself.';
    } else {
      searchMessage.value = 'Place search failed. You can still place the pin yourself.';
    }
  } finally {
    searching.value = false;
  }
}

function choosePlace(r: PlaceResult): void {
  if (picked.value?.source === 'gps') movedFromGps.value = true;
  picked.value = { lat: r.latitude, lng: r.longitude, source: 'map_pin', accuracyM: null };
  mode.value = 'pin';
  results.value = [];
  searchMessage.value = '';
  mapRef.value?.focus({ lat: r.latitude, lng: r.longitude }, 17);
}

// ---- step 3
type Lookup = { state: 'idle' } | { state: 'loading' } | { state: 'found'; label: string } | { state: 'none' } | { state: 'failed' };
const lookup = ref<Lookup>({ state: 'idle' });
let lookupSeq = 0;

const addressText = computed(() => {
  switch (lookup.value.state) {
    case 'loading': return 'Looking up the address…';
    case 'found': return lookup.value.label;
    case 'none': return 'No address is known for this point. The coordinates below will be sent.';
    case 'failed': return 'The address could not be looked up. The coordinates below will be sent.';
    default: return '—';
  }
});

async function toConfirm(): Promise<void> {
  if (!locationChosen.value) return;
  step.value = 2;
  const p = picked.value;
  if (!p) {
    lookup.value = { state: 'idle' };
    return;
  }
  const seq = ++lookupSeq;
  lookup.value = { state: 'loading' };
  try {
    const answer = await api.geocodeReverse(p.lat, p.lng);
    if (seq === lookupSeq) lookup.value = answer.label ? { state: 'found', label: answer.label } : { state: 'none' };
  } catch {
    if (seq === lookupSeq) lookup.value = { state: 'failed' };
  }
}

// ---- step 4
/** undefined = not confirmed yet; null = confirmed "no location" */
const confirmed = ref<ComplaintLocation | null | undefined>(undefined);
const busy = ref(false);
const error = ref<ApiError | null>(null);
const receipt = ref<SubmitResult | null>(null);
/** Created once per complaint content and repeated on retries; a change of text or location starts a new one. */
let submissionKey: string | null = null;

function confirmLocation(): void {
  // the address goes along only when the lookup found one before the person confirmed
  confirmed.value = picked.value ? toSubmitLocation(picked.value, lookup.value.state === 'found' ? lookup.value.label : null) : null;
  step.value = 3;
}

// a new key only when what would be sent changes (re-confirming the same location keeps it, so a retry after a lost answer is not stored twice)
const content = computed(() => JSON.stringify([text.value, confirmed.value ?? null]));
watch(content, () => {
  submissionKey = null;
});

/** Two lines: the address (or else the coordinates), then how the location was given. */
function locationLines(location: ComplaintLocation | null): { main: string; detail: string | null } {
  if (!location) return { main: 'No location (not about a specific place)', detail: null };
  const coordinates = formatLatLng({ lat: location.latitude, lng: location.longitude });
  const how = [describeSource(location.source), ...(location.accuracy_m != null ? [formatAccuracy(location.accuracy_m)] : [])];
  return location.label
    ? { main: location.label, detail: [how[0], coordinates, ...how.slice(1)].join(' · ') }
    : { main: coordinates, detail: how.join(' · ') };
}
const reviewLocation = computed(() => locationLines(confirmed.value ?? null));
const receiptLocation = computed(() => locationLines(receipt.value?.complaint.location ?? null));

async function submit(): Promise<void> {
  if (busy.value || !textValid.value || confirmed.value === undefined) return;
  error.value = null;
  busy.value = true;
  submissionKey ??= newSubmissionKey();
  try {
    // exactly as typed: never trimmed
    receipt.value = await api.submitComplaint({ text: text.value, channel: 'web', location: confirmed.value, submission_key: submissionKey });
  } catch (e) {
    const err = isApiError(e) ? e : { status: 0, messages: ['Submission failed.'] };
    if (err.status === 409 && err.messages.includes(SUBMISSION_KEY_REUSED)) {
      submissionKey = null;
      error.value = { status: 409, messages: ['This form was already used for a different complaint. Press Submit complaint again to send this one.'] };
    } else if (err.status === 0) {
      error.value = { ...err, messages: [...err.messages, 'You can press Submit complaint again: if the first attempt did arrive, it is not stored twice.'] };
    } else {
      error.value = err;
    }
  } finally {
    busy.value = false;
  }
}

// ---- receipt
const canCopy = computed(() => receipt.value !== null && Boolean(navigator.clipboard));
const copyStatus = ref('');

async function copyReference(): Promise<void> {
  try {
    await navigator.clipboard.writeText(receipt.value!.complaint.complaint_id);
    copyStatus.value = 'Copied';
  } catch {
    copyStatus.value = 'Could not copy. Select the reference and copy it yourself.';
  }
}

function reset(): void {
  receipt.value = null;
  text.value = '';
  error.value = null;
  step.value = 0;
  mode.value = null;
  picked.value = null;
  geoProblem.value = null;
  movedFromGps.value = false;
  query.value = '';
  results.value = [];
  searchMessage.value = '';
  lookup.value = { state: 'idle' };
  confirmed.value = undefined;
  submissionKey = null;
  copyStatus.value = '';
}

// a step change removes the button that had focus: move it to the new heading, from the top of the page (never on first load)
watch([step, () => receipt.value !== null], () => {
  stepHeading.value?.focus({ preventScroll: true });
  window.scrollTo?.(0, 0);
}, { flush: 'post' });
</script>

<style scoped>
.submit-page {
  font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
  font-size: 1rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.submit-layout {
  display: grid;
  grid-template-columns: minmax(0, 640px);
  gap: 24px;
  justify-content: center;
}

.submit-title {
  margin: 0;
  font-size: 1.75rem;
  font-weight: 700;
  line-height: 1.25;
}

.submit-lead {
  margin: 8px 0 0;
}

/* ---- the steps: a row above the content, a rail beside it from 960px */
.steps {
  display: flex;
  gap: 8px 24px;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: normal;
}

.steps__item {
  display: flex;
  align-items: center;
  gap: 8px;
  color: rgba(var(--v-theme-on-background), 0.72);
}

.steps__number {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid currentColor;
  border-radius: 50%;
  font-size: 0.875rem;
  font-weight: 600;
}

.steps__item--current {
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}

.steps__item--current .steps__number,
.steps__item--done .steps__number {
  border-color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}

/* white on the dark theme's light-blue primary is about 2.5:1 */
.v-theme--dark .steps__item--current .steps__number,
.v-theme--dark .steps__item--done .steps__number {
  color: rgb(var(--v-theme-background));
}

@media (max-width: 599.98px) {
  .steps {
    gap: 8px 16px;
  }

  .steps__item:not(.steps__item--current) .steps__label {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

@media (min-width: 960px) {
  .submit-layout--rail {
    grid-template-rows: auto 1fr;
    grid-template-columns: 220px minmax(0, 640px);
    gap: 24px 48px;
  }

  .submit-layout--rail .submit-header,
  .submit-layout--rail .submit-content {
    grid-column: 2;
  }

  .steps {
    position: sticky;
    top: calc(var(--v-layout-top, 56px) + 24px);
    flex-direction: column;
    grid-row: 1 / span 2;
    grid-column: 1;
    align-self: start;
    gap: 0;
  }

  .steps__item {
    position: relative;
    padding-bottom: 24px;
  }

  .steps__item:last-child {
    padding-bottom: 0;
  }

  .steps__item:not(:last-child)::after {
    position: absolute;
    top: 32px;
    bottom: 0;
    left: 15px;
    width: 2px;
    background: currentColor;
    content: '';
    opacity: 0.4;
  }
}

/* ---- each step's content */
.panel {
  padding: 24px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}

.step-title {
  margin: 0 0 8px;
  font-size: 1.25rem;
  font-weight: 700;
  line-height: 1.25;
}

.step-title:focus,
.step-title:focus-visible {
  outline: none;
}

.section-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
}

.section-divider {
  margin: 16px 0;
}

.block {
  margin: 0 0 16px;
}

.quiet {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

.quiet.block {
  margin-bottom: 16px;
}

/* ---- describe */
.emergency {
  display: flex;
  gap: 8px;
  margin: 16px 0;
  padding: 8px 16px;
  border-left: 3px solid rgb(var(--v-theme-warning));
}

.emergency__icon {
  flex: none;
  color: rgb(var(--v-theme-warning));
}

.tips,
.next-steps {
  margin: 0 0 16px;
  padding-left: 24px;
}

.tips {
  list-style: disc;
}

.next-steps {
  margin-top: 8px;
  list-style: decimal;
}

.tips li + li,
.next-steps li + li {
  margin-top: 8px;
}

.counter {
  margin: 8px 0 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

.counter--over,
.over-limit {
  color: rgb(var(--v-theme-error));
  font-weight: 600;
}

.over-limit {
  margin: 8px 0 0;
}

/* ---- location */
.choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 16px;
}

.choice {
  display: flex;
  align-items: center;
  gap: 16px;
  width: 100%;
  min-height: 72px;
  padding: 16px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.5);
  border-radius: 8px;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.choice:hover:not(:disabled) {
  background: rgba(var(--v-theme-on-surface), 0.04);
}

.choice:focus-visible {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.choice:disabled {
  cursor: progress;
}

/* one pixel less padding: the thicker border must not move the row's content */
.choice--chosen,
.choice--chosen:hover:not(:disabled) {
  padding: 15px;
  border: 2px solid rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.12);
}

.choice__icon {
  flex: none;
  color: rgb(var(--v-theme-primary));
}

.choice__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.choice__title {
  font-weight: 600;
}

.choice__description {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

.submit-page .search-form :deep(.v-btn) {
  min-height: 48px;
}

.map-block {
  scroll-margin: 72px 0 16px;
}

.picked-summary {
  margin: 8px 0 0;
}

.gps-check {
  margin: 8px 0 0;
  font-weight: 600;
}

/* ---- confirm */
.details {
  margin: 16px 0 8px;
}

.details dt {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

.details dd {
  margin: 0 0 8px;
}

.details .details__address {
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.5;
}

.details .details__quiet {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

/* ---- submit and receipt */
.review-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.review-text {
  margin: 0;
}

.location-main {
  margin: 0;
}

.receipt-head {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}

.receipt-head .step-title {
  margin: 0;
}

.receipt-head__icon {
  flex: none;
  color: rgb(var(--v-theme-success));
}

.field-label {
  margin: 8px 0 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

.receipt-number {
  margin: 0 0 8px;
  font-weight: 600;
}

.copy-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin-bottom: 16px;
}

.copy-row__status {
  margin: 0;
}

/* ---- the row of buttons at the end of a step */
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 24px;
}

.actions__primary {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-left: auto;
}

.actions__help {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.875rem;
}

.submit-page .actions :deep(.v-btn) {
  min-height: 48px;
}

@media (max-width: 599.98px) {
  .panel {
    padding: 16px;
  }

  .actions,
  .actions__primary {
    flex-direction: column;
    align-items: stretch;
    width: 100%;
  }

  .actions__primary {
    margin-left: 0;
  }

  .actions :deep(.v-btn) {
    width: 100%;
  }
}

/* ---- Vuetify's defaults, measured against 4.5:1 (text) and 3:1 (boundaries) in both themes */
.submit-page :deep(.v-btn) {
  min-height: 44px;
  font-size: 1rem;
  letter-spacing: normal;
  text-indent: 0;
  text-transform: none;
}

/* .v-btn sets outline: none, so the global :focus-visible rule never reaches a button */
.submit-page :deep(.v-btn:focus-visible) {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

/* the outline shows the focus; the white overlay would take the text below 4.5:1 */
.submit-page :deep(.v-btn:focus-visible > .v-btn__overlay) {
  opacity: 0;
}

.v-theme--dark .submit-page :deep(.bg-primary:not(.v-btn--disabled)) {
  color: rgb(var(--v-theme-background)) !important;
}

/* !important: Vuetify's bg-* classes set the colours with !important */
.submit-page :deep(.v-btn--disabled) {
  color: rgba(var(--v-theme-on-surface), 0.72) !important;
  opacity: 1;
}

.submit-page :deep(.v-btn--disabled > .v-btn__overlay) {
  opacity: 0;
}

.submit-page :deep(.v-btn--disabled.v-btn--variant-flat) {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.5);
  background-color: rgba(var(--v-theme-on-surface), 0.12) !important;
}

.submit-page :deep(.v-alert--variant-tonal .v-alert__content) {
  color: rgb(var(--v-theme-on-surface));
}

.submit-page :deep(.v-field:not(.v-field--focused, .v-field--error) .v-label.v-field-label) {
  opacity: 0.8;
}

.submit-page :deep(.v-label.v-field-label--floating) {
  --v-field-label-scale: 0.875em;
}

.submit-page :deep(.v-field:not(:hover, .v-field--focused, .v-field--error) .v-field__outline) {
  --v-field-border-opacity: 0.6;
}

.submit-page :deep(.v-list-item) {
  min-height: 48px;
}

.submit-page :deep(.v-list-item:focus-visible) {
  outline: 3px solid rgb(var(--v-theme-primary));
  outline-offset: -3px;
}

.submit-page :deep(.v-list-item-title) {
  font-size: 1rem;
  line-height: 1.5;
  white-space: normal;
}

/* the map's own controls: Leaflet's text is 12px in another font and its zoom buttons 26px */
.submit-page :deep(.leaflet-container) {
  font-family: inherit;
}

.submit-page :deep(.leaflet-control-attribution) {
  font-size: 0.875rem;
}

.submit-page :deep(.leaflet-bar a) {
  width: 44px;
  height: 44px;
  line-height: 44px;
}
</style>
