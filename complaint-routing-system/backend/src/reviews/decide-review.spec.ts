import { ValidationError } from '../common/errors';
import { RoutingTable } from '../routing/routing-table';
import { decideReview } from './decide-review';

const FALLBACK = 'Needs Manual Review';
const table = new RoutingTable(
  ['Public Health & Pests', 'Road Infrastructure', 'Waste & Sanitation'],
  [
    { name: 'Health & Safety Office', contact_email: 'h@example.org', is_fallback: false },
    { name: FALLBACK, contact_email: 's@example.org', is_fallback: true },
    { name: 'Public Works Department', contact_email: 'p@example.org', is_fallback: false },
    { name: 'Sanitation Department', contact_email: 'w@example.org', is_fallback: false },
  ],
  new Map([
    ['Public Health & Pests', 'Health & Safety Office'],
    ['Road Infrastructure', 'Public Works Department'],
    ['Waste & Sanitation', 'Sanitation Department'],
  ]),
  FALLBACK,
);

const road = { predicted_category: 'Road Infrastructure', predicted_department: 'Public Works Department' };
const lowConfidence = { predicted_category: 'Public Health & Pests', predicted_department: FALLBACK };
const noCategory = { predicted_category: null, predicted_department: FALLBACK };

const rejects = (prediction: typeof road | typeof noCategory, input: Parameters<typeof decideReview>[1], message: string) => {
  expect(() => decideReview(prediction, input, table)).toThrow(ValidationError);
  expect(() => decideReview(prediction, input, table)).toThrow(message);
};

describe('U3 decideReview (port of store.add_review)', () => {
  it('rejects an unknown decision with the oracle message', () => {
    rejects(road, { decision: 'approved' }, "decision must be one of ('confirmed', 'corrected', 'referred')");
    rejects(road, { decision: undefined }, 'decision must be one of');
  });

  it('confirmed keeps the predicted category and department', () => {
    expect(decideReview(road, { decision: 'confirmed' }, table)).toEqual({
      decision: 'confirmed', final_category: 'Road Infrastructure', final_department: 'Public Works Department',
      category_changed: false, department_changed: false, override: false, correction_note: null,
    });
    expect(decideReview(road, { decision: 'confirmed', final_category: 'Road Infrastructure' }, table).override).toBe(false);
  });

  it('confirmed rejects a different category and a null-category prediction', () => {
    rejects(road, { decision: 'confirmed', final_category: 'Waste & Sanitation' }, 'confirmed must not carry a different category; use corrected');
    rejects(noCategory, { decision: 'confirmed' }, 'cannot confirm a prediction that has no category; use referred or corrected');
  });

  it('confirming a low-confidence prediction changes the department from the fallback to the table entry', () => {
    const decision = decideReview(lowConfidence, { decision: 'confirmed' }, table);
    expect(decision.final_category).toBe('Public Health & Pests');
    expect(decision.final_department).toBe('Health & Safety Office');
    expect(decision.category_changed).toBe(false);
    expect(decision.department_changed).toBe(true);
    expect(decision.override).toBe(true);
  });

  it('corrected requires a different known category and routes it through the table', () => {
    rejects(road, { decision: 'corrected' }, 'corrected requires final_category');
    rejects(road, { decision: 'corrected', final_category: null }, 'corrected requires final_category');
    rejects(road, { decision: 'corrected', final_category: 'Not A Category' },
      "unknown category 'Not A Category'; known: ('Public Health & Pests', 'Road Infrastructure', 'Waste & Sanitation')");
    rejects(road, { decision: 'corrected', final_category: 'Road Infrastructure' }, 'corrected category equals the prediction; use confirmed');
    expect(decideReview(road, { decision: 'corrected', final_category: 'Waste & Sanitation', correction_note: 'garbage' }, table)).toEqual({
      decision: 'corrected', final_category: 'Waste & Sanitation', final_department: 'Sanitation Department',
      category_changed: true, department_changed: true, override: true, correction_note: 'garbage',
    });
  });

  it('referred carries no category and routes to the fallback', () => {
    rejects(road, { decision: 'referred', final_category: 'Road Infrastructure' }, 'referred must not carry a category');
    expect(decideReview(road, { decision: 'referred', correction_note: 'not a complaint' }, table)).toEqual({
      decision: 'referred', final_category: null, final_department: FALLBACK,
      category_changed: true, department_changed: true, override: true, correction_note: 'not a complaint',
    });
  });

  it('referring a null-category prediction changes nothing when the department is already the fallback', () => {
    const decision = decideReview(noCategory, { decision: 'referred' }, table);
    expect(decision).toMatchObject({ final_category: null, final_department: FALLBACK, category_changed: false, department_changed: false, override: false });
  });
});
