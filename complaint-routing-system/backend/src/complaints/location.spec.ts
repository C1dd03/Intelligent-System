import { ValidationError } from '../common/errors';
import { MAX_ACCURACY_M, MAX_LOCATION_LABEL_CHARS, parseLocation, sameLocation } from './location';

describe('parseLocation', () => {
  it('treats null and undefined as "no location"', () => {
    expect(parseLocation(null)).toBeNull();
    expect(parseLocation(undefined)).toBeNull();
  });

  it('accepts a GPS fix with its accuracy and rounds to 6 decimals / 0.1 m', () => {
    expect(parseLocation({ latitude: 14.5995123456, longitude: 120.9842987654, source: 'gps', accuracy_m: 12.345 }))
      .toEqual({ latitude: 14.599512, longitude: 120.984299, source: 'gps', accuracy_m: 12.3, label: null });
  });

  it('accepts a map pin with a trimmed label and no accuracy', () => {
    expect(parseLocation({ latitude: -33.8688, longitude: 151.2093, source: 'map_pin', label: '  George St, Sydney  ' }))
      .toEqual({ latitude: -33.8688, longitude: 151.2093, source: 'map_pin', accuracy_m: null, label: 'George St, Sydney' });
  });

  it('accepts the coordinate bounds themselves', () => {
    expect(parseLocation({ latitude: 90, longitude: -180, source: 'map_pin' })).toMatchObject({ latitude: 90, longitude: -180 });
    expect(parseLocation({ latitude: -90, longitude: 180, source: 'map_pin' })).toMatchObject({ latitude: -90, longitude: 180 });
    expect(parseLocation({ latitude: 1, longitude: 1, source: 'gps', accuracy_m: MAX_ACCURACY_M })?.accuracy_m).toBe(MAX_ACCURACY_M);
  });

  it.each([
    ['a string', 'here', /location must be an object or null/],
    ['an array', [14, 120], /location must be an object or null/],
    ['unknown fields', { latitude: 1, longitude: 1, source: 'gps', altitude: 3 }, /unknown field\(s\): altitude/],
    ['a missing latitude', { longitude: 1, source: 'gps' }, /location.latitude must be a number between -90 and 90/],
    ['a latitude above 90', { latitude: 90.0001, longitude: 1, source: 'gps' }, /location.latitude/],
    ['a latitude given as text', { latitude: '14.5', longitude: 1, source: 'gps' }, /location.latitude/],
    ['a NaN latitude', { latitude: NaN, longitude: 1, source: 'gps' }, /location.latitude/],
    ['a longitude below -180', { latitude: 1, longitude: -180.5, source: 'gps' }, /location.longitude must be a number between -180 and 180/],
    ['an infinite longitude', { latitude: 1, longitude: Infinity, source: 'gps' }, /location.longitude/],
    ['an unknown source', { latitude: 1, longitude: 1, source: 'ip' }, /location.source must be one of gps, map_pin/],
    ['a missing source', { latitude: 1, longitude: 1 }, /location.source/],
    ['accuracy on a pin', { latitude: 1, longitude: 1, source: 'map_pin', accuracy_m: 5 }, /only accepted with source gps/],
    ['a zero accuracy', { latitude: 1, longitude: 1, source: 'gps', accuracy_m: 0 }, /accuracy_m must be a number above 0/],
    ['a huge accuracy', { latitude: 1, longitude: 1, source: 'gps', accuracy_m: MAX_ACCURACY_M + 1 }, /accuracy_m/],
    ['a blank label', { latitude: 1, longitude: 1, source: 'map_pin', label: '   ' }, /location.label must be a non-blank string/],
    ['a numeric label', { latitude: 1, longitude: 1, source: 'map_pin', label: 7 }, /location.label/],
    ['a long label', { latitude: 1, longitude: 1, source: 'map_pin', label: 'x'.repeat(MAX_LOCATION_LABEL_CHARS + 1) }, /at most 300 characters/],
  ])('rejects %s', (_name, value, message) => {
    expect(() => parseLocation(value)).toThrow(ValidationError);
    expect(() => parseLocation(value)).toThrow(message);
  });

  it('counts label characters, not UTF-16 units', () => {
    expect(parseLocation({ latitude: 1, longitude: 1, source: 'map_pin', label: '📍'.repeat(MAX_LOCATION_LABEL_CHARS) })?.label)
      .toHaveLength(MAX_LOCATION_LABEL_CHARS * 2);
  });
});

describe('sameLocation', () => {
  const pin = { latitude: 1, longitude: 2, source: 'map_pin' as const, accuracy_m: null, label: null };

  it('matches on coordinates and source, and null only with null', () => {
    expect(sameLocation(null, null)).toBe(true);
    expect(sameLocation(pin, null)).toBe(false);
    expect(sameLocation(null, pin)).toBe(false);
    expect(sameLocation(pin, { ...pin, label: 'a different lookup answer' })).toBe(true);
    expect(sameLocation(pin, { ...pin, latitude: 1.000001 })).toBe(false);
    expect(sameLocation(pin, { ...pin, source: 'gps' })).toBe(false);
  });
});
