import { ValidationError } from '../common/errors';
import {
  assertOwnOffice, decideOfficeAction, FORWARD_NEEDS_OFFICE, FORWARD_NO_CATEGORY, forwardSameOffice, isOfficeDecision, MAX_NOTE_CHARS,
  OfficeContext, otherOfficesCategory, REJECT_NEEDS_REASON, REJECT_NO_CATEGORY, REJECT_NO_OFFICE,
} from './office-actions';

const ROADS = 'Public Works Department';
const BINS = 'Sanitation Department';
const FALLBACK = 'Needs Manual Review';
const ctx: OfficeContext = { currentOffice: ROADS, departments: [FALLBACK, ROADS, BINS] };
const road = { predicted_category: 'Road Infrastructure', predicted_department: ROADS };
const noCategory = { predicted_category: null, predicted_department: FALLBACK };

const rejects = (input: Parameters<typeof decideOfficeAction>[1], message: string | RegExp, context = ctx, prediction = road) => {
  expect(() => decideOfficeAction(prediction, input, context)).toThrow(ValidationError);
  expect(() => decideOfficeAction(prediction, input, context)).toThrow(message);
};

describe('decideOfficeAction', () => {
  it('forwarded sends the complaint to another office, without a category, with an optional note', () => {
    expect(decideOfficeAction(road, { decision: 'forwarded', forward_to: BINS, correction_note: 'bins, not the road' }, ctx)).toEqual({
      decision: 'forwarded', final_category: null, final_department: BINS,
      category_changed: true, department_changed: true, override: true, correction_note: 'bins, not the road',
    });
    // to the triage office, with a blank note (stored as none)
    expect(decideOfficeAction(road, { decision: 'forwarded', forward_to: FALLBACK, correction_note: '  ' }, ctx))
      .toMatchObject({ final_department: FALLBACK, correction_note: null });
  });

  it('forwarded needs another known office and no category', () => {
    rejects({ decision: 'forwarded' }, FORWARD_NEEDS_OFFICE);
    rejects({ decision: 'forwarded', forward_to: '   ' }, FORWARD_NEEDS_OFFICE);
    rejects({ decision: 'forwarded', forward_to: 'Ministry of Magic' }, /unknown office 'Ministry of Magic'; known: 'Needs Manual Review', /);
    rejects({ decision: 'forwarded', forward_to: ROADS }, forwardSameOffice(ROADS));
    rejects({ decision: 'forwarded', forward_to: BINS, final_category: 'Waste & Sanitation' }, FORWARD_NO_CATEGORY);
  });

  it('rejected keeps the complaint with the office that rejected it and needs a reason', () => {
    expect(decideOfficeAction(road, { decision: 'rejected', correction_note: 'a joke: no such street exists' }, ctx)).toEqual({
      decision: 'rejected', final_category: null, final_department: ROADS,
      category_changed: true, department_changed: false, override: true, correction_note: 'a joke: no such street exists',
    });
    // rejected at the triage office after a prediction without a category: nothing changed against the prediction
    expect(decideOfficeAction(noCategory, { decision: 'rejected', correction_note: 'spam' }, { ...ctx, currentOffice: FALLBACK }))
      .toMatchObject({ final_department: FALLBACK, category_changed: false, department_changed: false, override: false });
  });

  it('rejected without a reason, with a category or with an office is refused', () => {
    rejects({ decision: 'rejected' }, REJECT_NEEDS_REASON);
    rejects({ decision: 'rejected', correction_note: ' \n ' }, REJECT_NEEDS_REASON);
    rejects({ decision: 'rejected', correction_note: 'spam', final_category: 'Road Infrastructure' }, REJECT_NO_CATEGORY);
    rejects({ decision: 'rejected', correction_note: 'spam', forward_to: BINS }, REJECT_NO_OFFICE);
  });

  it('limits notes to 1000 characters and to strings', () => {
    rejects({ decision: 'rejected', correction_note: 'x'.repeat(MAX_NOTE_CHARS + 1) }, /at most 1000 characters/);
    rejects({ decision: 'rejected', correction_note: 7 as unknown as string }, /correction_note must be a string/);
    expect(decideOfficeAction(road, { decision: 'rejected', correction_note: '😀'.repeat(MAX_NOTE_CHARS) }, ctx).correction_note).toHaveLength(2000);
  });

  it('isOfficeDecision recognises forwarded and rejected only', () => {
    expect(['forwarded', 'rejected', 'confirmed', 'referred', 'blind_label', 7].map(isOfficeDecision)).toEqual([true, true, false, false, false, false]);
  });
});

describe('assertOwnOffice', () => {
  const approval = (decision: 'confirmed' | 'corrected' | 'referred' | 'forwarded' | 'rejected', final_department: string) => ({
    decision, final_department, final_category: null, category_changed: false, department_changed: false, override: false, correction_note: null,
  });

  it('a reviewer or department admin approves for their own office only', () => {
    expect(() => assertOwnOffice(approval('confirmed', ROADS), ROADS)).not.toThrow();
    expect(() => assertOwnOffice(approval('corrected', ROADS), ROADS)).not.toThrow();
    expect(() => assertOwnOffice(approval('corrected', BINS), ROADS)).toThrow(otherOfficesCategory(BINS));
    expect(() => assertOwnOffice(approval('confirmed', BINS), FALLBACK)).toThrow(ValidationError);
  });

  it('does not limit forwards, referrals, rejections, or accounts without an office', () => {
    for (const d of ['forwarded', 'referred', 'rejected'] as const) expect(() => assertOwnOffice(approval(d, BINS), ROADS)).not.toThrow();
    expect(() => assertOwnOffice(approval('corrected', BINS), null)).not.toThrow();
  });
});
