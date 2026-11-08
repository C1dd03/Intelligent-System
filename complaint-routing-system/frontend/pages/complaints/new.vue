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
  The receipt shows the reference and time. Nothing is routed until a staff
  member decides, so no category or department is shown here.
  Complaints come from the public, signed out: a signed-in account (reviewer,
  department admin, super administrator) sees a note instead of the form, and
  the backend refuses a signed-in submission too.
-->
<template>
  <div>
    <h1 class="text-h5 mb-1">Submit a complaint</h1>
    <p class="text-body-2 text-medium-emphasis mb-4">
      Tell us what is wrong and where. Every complaint is checked by a staff member before a department handles it.
    </p>

    <v-alert v-if="auth.isLoggedIn" type="info" variant="tonal" class="mb-4" data-testid="signed-in-note">
      <p class="mb-2">
        You are signed in as <strong>{{ auth.user?.display_name }}</strong>. Signed-in accounts monitor complaints and do not submit them:
        complaints come from the public through this page, without signing in.
      </p>
      <v-btn v-if="staffHome" color="primary" variant="flat" size="small" :to="staffHome" data-testid="to-monitor">Go to the complaints</v-btn>
    </v-alert>

    <v-card v-else-if="receipt" variant="tonal" color="success" class="pa-4" data-testid="receipt" role="status">
      <h2 class="text-h6 mb-2">Received — a staff member will review it.</h2>
      <p v-if="receipt.replayed" class="mb-2" data-testid="receipt-replayed">This complaint had already been received; nothing was sent twice.</p>
      <p class="mb-1">Reference: <span class="receipt-ref" data-testid="receipt-ref">{{ receipt.complaint.complaint_id }}</span></p>
      <p class="mb-1">Submitted: <LocalTime :iso="receipt.complaint.submitted_at_utc" /></p>
      <p class="mb-3" data-testid="receipt-location">Location: {{ receiptLocation }}</p>
      <p class="mb-3 text-body-2">
        What happens next: the system suggests a category for your complaint, and a staff member confirms or corrects it and decides which
        department handles it. Keep the reference if you need to ask about this complaint.
      </p>
      <v-btn color="primary" variant="flat" data-testid="submit-another" @click="reset">Submit another</v-btn>
    </v-card>

    <template v-else>
      <ol class="steps mb-4" aria-label="Steps">
        <li
          v-for="(label, i) in STEPS"
          :key="label"
          :class="{ 'steps__item--current': i === step, 'steps__item--done': i < step }"
          :aria-current="i === step ? 'step' : undefined"
          class="steps__item"
        >
          <span class="steps__number">{{ i + 1 }}</span> {{ label }}
        </li>
      </ol>

      <!-- 1 describe -->
      <section v-if="step === 0" aria-labelledby="step-describe" data-testid="step-describe">
        <h2 id="step-describe" class="text-h6 mb-2">Describe the problem</h2>
        <ul class="text-body-2 text-medium-emphasis mb-3 pl-5">
          <li>What is wrong, and since when or how often.</li>
          <li>Where exactly: the street, building or a landmark (you can also mark it on a map in the next step).</li>
          <li>Leave out personal details you do not want staff to see.</li>
          <li>This is not an emergency service: for danger to people, call your local emergency number.</li>
        </ul>
        <form @submit.prevent="toLocation">
          <v-textarea
            v-model="text"
            label="Describe the problem"
            rows="6"
            auto-grow
            :error="overLimit"
            :hint="counter"
            persistent-hint
            data-testid="complaint-text"
          />
          <div class="d-flex justify-space-between align-center flex-wrap ga-2 mt-3">
            <span class="text-caption" :class="{ 'text-error': overLimit }" data-testid="counter">{{ counter }}</span>
            <v-btn type="submit" color="primary" variant="flat" :disabled="!textValid" data-testid="to-location">Continue</v-btn>
          </div>
        </form>
      </section>

      <!-- 2 location -->
      <section v-else-if="step === 1" aria-labelledby="step-location" data-testid="step-location">
        <h2 id="step-location" class="text-h6 mb-2">Where is the problem?</h2>
        <p class="text-body-2 text-medium-emphasis mb-3">
          Choose one. The location only helps staff find the problem; it is not used to classify your complaint.
        </p>
        <div class="d-flex flex-wrap ga-2 mb-3" role="group" aria-label="How to give the location">
          <v-btn
            :variant="mode === 'gps' ? 'flat' : 'outlined'" color="primary" :prepend-icon="mdiCrosshairsGps"
            :loading="locating" :disabled="locating" data-testid="use-gps" @click="useGps"
          >Use my current location</v-btn>
          <v-btn :variant="mode === 'pin' ? 'flat' : 'outlined'" color="primary" :prepend-icon="mdiMapMarkerOutline" data-testid="use-pin" @click="usePin">
            Pin it on the map
          </v-btn>
          <v-btn :variant="mode === 'none' ? 'flat' : 'outlined'" :prepend-icon="mdiMapMarkerOffOutline" data-testid="no-location" @click="chooseNone">
            Not about a specific place
          </v-btn>
        </div>

        <p v-if="locating" class="text-body-2" role="status" data-testid="gps-locating">Finding your location… your browser may ask for permission.</p>
        <v-alert v-if="geoProblem" type="warning" variant="tonal" class="mb-3" role="alert" data-testid="gps-problem">
          <p class="mb-2">{{ geoProblemMessage(geoProblem) }}</p>
          <v-btn size="small" color="warning" variant="flat" data-testid="gps-fallback-pin" @click="usePin">Pin it on the map</v-btn>
        </v-alert>
        <p v-if="mode === 'none'" class="text-body-2" data-testid="none-chosen">No location will be attached. Staff will rely on your description.</p>

        <template v-if="mode === 'pin' || (mode === 'gps' && picked)">
          <form v-if="searchAvailable" class="d-flex ga-2 align-start mb-2" role="search" @submit.prevent="search">
            <v-text-field
              v-model="query" label="Search for a place (optional)" density="compact" hide-details maxlength="200"
              autocomplete="off" data-testid="place-query"
            />
            <v-btn type="submit" variant="outlined" :disabled="query.trim().length < 3 || searching" :loading="searching" data-testid="place-search">Search</v-btn>
          </form>
          <p v-if="searchMessage" class="text-body-2 text-medium-emphasis mb-2" role="status" data-testid="search-message">{{ searchMessage }}</p>
          <v-list v-if="results.length" density="compact" class="mb-2 border rounded" aria-label="Places found" data-testid="place-results">
            <v-list-item v-for="(r, i) in results" :key="i" :title="r.label" :prepend-icon="mdiMapMarkerOutline" :data-testid="`place-result-${i}`" @click="choosePlace(r)" />
          </v-list>
          <p v-if="!picked" class="text-body-2 mb-2" data-testid="pin-prompt">Click or tap the map where the problem is.</p>
          <LocationMap ref="mapRef" :model-value="pickedPoint" :accuracy-m="picked?.accuracyM ?? null" @update:model-value="movePin" />
          <p v-if="picked" class="text-body-2 mt-2 mb-1" data-testid="picked-summary">
            {{ describeSource(picked.source) }} · {{ formatLatLng(picked) }}<template v-if="picked.accuracyM !== null"> · {{ formatAccuracy(picked.accuracyM) }}</template>
          </p>
          <v-alert v-if="coarse" type="info" variant="tonal" density="compact" class="mt-2" data-testid="gps-coarse">
            Your device reports this location is only accurate to about {{ formatAccuracy(picked!.accuracyM!) }}. Check the pin and drag it to the right
            place if needed.
          </v-alert>
          <p v-if="movedFromGps" class="text-caption text-medium-emphasis" data-testid="moved-note">
            You moved the pin, so it is sent as a pinned location without GPS accuracy.
          </p>
        </template>

        <div class="d-flex justify-space-between flex-wrap ga-2 mt-4">
          <v-btn variant="text" :prepend-icon="mdiArrowLeft" data-testid="back-describe" @click="step = 0">Back</v-btn>
          <v-btn color="primary" variant="flat" :disabled="!locationChosen" data-testid="to-confirm" @click="toConfirm">Continue</v-btn>
        </div>
      </section>

      <!-- 3 confirm -->
      <section v-else-if="step === 2" aria-labelledby="step-confirm" data-testid="step-confirm">
        <h2 id="step-confirm" class="text-h6 mb-2">Confirm the location</h2>
        <template v-if="picked">
          <LocationMap
            readonly :model-value="pickedPoint" :accuracy-m="picked.accuracyM" height="240px"
            aria-label="Map showing the location you chose"
          />
          <dl class="details mt-3">
            <dt>Given by</dt>
            <dd data-testid="confirm-source">{{ describeSource(picked.source) }}</dd>
            <dt>Approximate address</dt>
            <dd data-testid="confirm-address" aria-live="polite">{{ addressText }}</dd>
            <dt>Coordinates</dt>
            <dd class="mono" data-testid="confirm-coordinates">{{ formatLatLng(picked) }}</dd>
            <template v-if="picked.accuracyM !== null">
              <dt>Accuracy (reported by your device)</dt>
              <dd data-testid="confirm-accuracy">{{ formatAccuracy(picked.accuracyM) }}</dd>
            </template>
          </dl>
          <p class="text-caption text-medium-emphasis">
            Addresses come from OpenStreetMap and may be approximate; staff see the coordinates as well.
          </p>
        </template>
        <p v-else class="text-body-2" data-testid="confirm-none">No location will be attached. Staff will rely on your description.</p>
        <div class="d-flex justify-space-between flex-wrap ga-2 mt-4">
          <v-btn variant="outlined" :prepend-icon="mdiArrowLeft" data-testid="change-location" @click="step = 1">Change location</v-btn>
          <v-btn color="primary" variant="flat" data-testid="confirm-location" @click="confirmLocation">
            {{ picked ? 'Confirm location' : 'Continue without a location' }}
          </v-btn>
        </div>
      </section>

      <!-- 4 submit -->
      <section v-else aria-labelledby="step-submit" data-testid="step-submit">
        <h2 id="step-submit" class="text-h6 mb-2">Check and submit</h2>
        <ApiErrorAlert :error="error" />
        <v-card variant="outlined" class="pa-4 mb-3">
          <h3 class="text-subtitle-2 mb-1">Your complaint</h3>
          <p class="pre-wrap mb-3" data-testid="review-text">{{ text }}</p>
          <h3 class="text-subtitle-2 mb-1">Location</h3>
          <p class="mb-0" data-testid="review-location">{{ locationSummary(confirmed ?? null) }}</p>
        </v-card>
        <p class="text-body-2 text-medium-emphasis mb-3">
          After you submit, the system suggests a category and the department it belongs to. A staff member checks the suggestion and confirms,
          corrects or refers it; no department acts on it before that.
        </p>
        <form class="d-flex justify-space-between flex-wrap ga-2" @submit.prevent="submit">
          <v-btn variant="text" :prepend-icon="mdiArrowLeft" :disabled="busy" data-testid="back-confirm" @click="step = 2">Back</v-btn>
          <v-btn type="submit" color="primary" variant="flat" :disabled="busy" :loading="busy" data-testid="submit">Submit complaint</v-btn>
        </form>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { mdiArrowLeft, mdiCrosshairsGps, mdiMapMarkerOffOutline, mdiMapMarkerOutline } from '@mdi/js';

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

// ---- step 1
const length = computed(() => codePointLength(text.value));
const overLimit = computed(() => length.value > MAX_COMPLAINT_TEXT_CHARS);
const counter = computed(() => `${length.value} / ${MAX_COMPLAINT_TEXT_CHARS} characters`);
const textValid = computed(() => !isBlank(text.value) && !overLimit.value);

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
const coarse = computed(() => picked.value?.source === 'gps' && picked.value.accuracyM !== null && picked.value.accuracyM > COARSE_ACCURACY_M);
const locationChosen = computed(() => mode.value === 'none' || picked.value !== null);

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

function locationSummary(location: ComplaintLocation | null): string {
  if (!location) return 'No location (not about a specific place)';
  const where = location.label ? `${location.label} — ` : '';
  const accuracy = location.accuracy_m ? `, ${formatAccuracy(location.accuracy_m)}` : '';
  return `${where}${formatLatLng({ lat: location.latitude, lng: location.longitude })} (${describeSource(location.source).toLowerCase()}${accuracy})`;
}
const receiptLocation = computed(() => locationSummary(receipt.value?.complaint.location ?? null));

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
}
</script>

<style scoped>
.steps {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  list-style: none;
  padding: 0;
}
.steps__item {
  display: flex;
  align-items: center;
  gap: 6px;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}
.steps__number {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid currentColor;
  font-size: 0.8rem;
}
.steps__item--current {
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}
.steps__item--current .steps__number,
.steps__item--done .steps__number {
  background: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}
.details {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
}
.details dt {
  font-weight: 600;
}
.details dd {
  margin: 0;
}
@media (max-width: 600px) {
  .details {
    grid-template-columns: 1fr;
  }
  .details dd {
    margin-bottom: 8px;
  }
}
</style>
