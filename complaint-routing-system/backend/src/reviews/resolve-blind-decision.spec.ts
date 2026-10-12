import {
  BLIND_LABEL_AFTER_REVEAL, BLIND_LABEL_NEEDS_CATEGORY, BLIND_LABEL_NOT_BLIND, BLIND_USE_BLIND_LABEL, BlindContext, resolveBlindDecision,
} from './resolve-blind-decision';

const CATEGORIES = [
  'Building Maintenance', 'Graffiti & Vandalism', 'Noise & Disturbance', 'Parking & Vehicles', 'Parks & Grounds',
  'Public Health & Pests', 'Road Infrastructure', 'Street Lighting & Signals', 'Waste & Sanitation', 'Water & Sewer',
];
const routing = { isKnownCategory: (c: string) => CATEGORIES.includes(c), knownCategories: () => [...CATEGORIES] };

const BLIND: BlindContext = { blind: true, reviewed: false, revealedByReviewer: false, predictedCategory: 'Road Infrastructure' };
const NORMAL: BlindContext = { ...BLIND, blind: false };

const resolve = (input: Record<string, unknown>, ctx: BlindContext) => resolveBlindDecision(input as never, ctx, routing);

describe('U3 resolveBlindDecision', () => {
  it('blind_label equal to the hidden prediction is stored as confirmed, with the suggestion not shown', () => {
    const r = resolve({ decision: 'blind_label', final_category: 'Road Infrastructure', correction_note: 'n' }, BLIND);
    expect(r.input).toEqual({ decision: 'confirmed', final_category: 'Road Infrastructure', correction_note: 'n' });
    expect(r.suggestionShown).toBe(false);
    expect(r.requestedDecision).toBe('blind_label');
  });

  it('blind_label different from the hidden prediction is stored as corrected', () => {
    const r = resolve({ decision: 'blind_label', final_category: 'Waste & Sanitation' }, BLIND);
    expect(r.input).toMatchObject({ decision: 'corrected', final_category: 'Waste & Sanitation' });
    expect(r.suggestionShown).toBe(false);
  });

  it('a null hidden prediction resolves to corrected', () => {
    const r = resolve({ decision: 'blind_label', final_category: 'Road Infrastructure' }, { ...BLIND, predictedCategory: null });
    expect(r.input.decision).toBe('corrected');
  });

  it('blind_label needs a known category', () => {
    expect(() => resolve({ decision: 'blind_label' }, BLIND)).toThrow(BLIND_LABEL_NEEDS_CATEGORY);
    expect(() => resolve({ decision: 'blind_label', final_category: null }, BLIND)).toThrow(BLIND_LABEL_NEEDS_CATEGORY);
    expect(() => resolve({ decision: 'blind_label', final_category: 'Nope' }, BLIND)).toThrow(/^unknown category 'Nope'; known: \('Building Maintenance', /);
  });

  it('confirmed and corrected are refused on a blind complaint without a review; referred passes unchanged', () => {
    expect(() => resolve({ decision: 'confirmed' }, BLIND)).toThrow(BLIND_USE_BLIND_LABEL);
    expect(() => resolve({ decision: 'corrected', final_category: 'Water & Sewer' }, BLIND)).toThrow(BLIND_USE_BLIND_LABEL);
    const r = resolve({ decision: 'referred', correction_note: 'not a complaint' }, BLIND);
    expect(r.input).toEqual({ decision: 'referred', correction_note: 'not a complaint' });
    expect(r.suggestionShown).toBe(false);
  });

  it('outside blind labelling, blind_label is refused and the suggestion counts as shown', () => {
    expect(() => resolve({ decision: 'blind_label', final_category: 'Water & Sewer' }, NORMAL)).toThrow(BLIND_LABEL_NOT_BLIND);
    expect(() => resolve({ decision: 'blind_label', final_category: 'Water & Sewer' }, { ...BLIND, reviewed: true })).toThrow(BLIND_LABEL_NOT_BLIND);
    const r = resolve({ decision: 'confirmed' }, NORMAL);
    expect(r).toEqual({ input: { decision: 'confirmed' }, requestedDecision: 'confirmed', suggestionShown: true });
    expect(resolve({ decision: 'confirmed' }, { ...BLIND, reviewed: true }).suggestionShown).toBe(true);
  });

  it('Issue B: a reviewer who revealed the suggestion decides normally, with suggestion_shown true, and cannot blind-label', () => {
    const revealed = { ...BLIND, revealedByReviewer: true };
    const r = resolve({ decision: 'confirmed' }, revealed);
    expect(r.input).toEqual({ decision: 'confirmed' });
    expect(r.suggestionShown).toBe(true);
    expect(() => resolve({ decision: 'blind_label', final_category: 'Road Infrastructure' }, revealed)).toThrow(BLIND_LABEL_AFTER_REVEAL);
  });

  it('leaves unknown decisions to decideReview (its oracle message)', () => {
    expect(resolve({ decision: 'approved' }, NORMAL).input).toEqual({ decision: 'approved' });
    expect(resolve({ decision: 'approved' }, BLIND).input).toEqual({ decision: 'approved' });
  });
});
