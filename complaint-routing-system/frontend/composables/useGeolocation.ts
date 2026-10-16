/**
 * One position fix from the browser (Geolocation API), on request only: the
 * page calls locate() when the submitter presses "Use my current location";
 * nothing asks for permission on load and nothing watches the position.
 *
 * The result is the browser's own reading. A failure becomes a kind with a
 * plain message (utils/location.ts) and the page offers the map pin instead.
 */
import { geoProblemFromCode, type GeoProblemKind, isValidLatLng, MAX_ACCURACY_M } from '~/utils/location';

export interface GeoFix {
  lat: number;
  lng: number;
  accuracyM: number;
}

export type GeoResult = { ok: true; fix: GeoFix } | { ok: false; kind: GeoProblemKind };

export const GEO_TIMEOUT_MS = 15000;

export function useGeolocation() {
  const locating = ref(false);

  function locate(): Promise<GeoResult> {
    if (typeof window !== 'undefined' && window.isSecureContext === false) return Promise.resolve({ ok: false, kind: 'insecure' });
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
    if (!geo || typeof geo.getCurrentPosition !== 'function') return Promise.resolve({ ok: false, kind: 'unsupported' });

    locating.value = true;
    return new Promise<GeoResult>((resolve) => {
      geo.getCurrentPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords;
          if (!isValidLatLng(latitude, longitude)) resolve({ ok: false, kind: 'unavailable' });
          else if (!(Number.isFinite(accuracy) && accuracy > 0 && accuracy <= MAX_ACCURACY_M)) resolve({ ok: false, kind: 'imprecise' });
          else resolve({ ok: true, fix: { lat: latitude, lng: longitude, accuracyM: accuracy } });
        },
        (error) => resolve({ ok: false, kind: geoProblemFromCode(error.code) }),
        { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: 0 },
      );
    }).finally(() => {
      locating.value = false;
    });
  }

  return { locating: readonly(locating), locate };
}
