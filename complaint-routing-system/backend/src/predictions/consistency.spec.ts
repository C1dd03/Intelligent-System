import { VALID_PREDICTION } from '../ml/prediction-contract.spec';
import { MlPrediction } from '../ml/prediction-contract';
import { RoutingTable } from '../routing/routing-table';
import { findInconsistency } from './consistency';

const FALLBACK = 'Needs Manual Review';
const table = new RoutingTable(
  ['Road Infrastructure', 'Waste & Sanitation'],
  [{ name: FALLBACK, contact_email: 's@example.org', is_fallback: true }],
  new Map([['Road Infrastructure', 'Public Works Department'], ['Waste & Sanitation', 'Sanitation Department']]),
  FALLBACK,
);
const text = VALID_PREDICTION.model_input_text;
const base = VALID_PREDICTION as MlPrediction;

describe('U4 E3 consistency', () => {
  it('expected department: table entry, fallback for manual review, fallback for a null category', () => {
    expect(table.expectedPredictedDepartment({ predicted_category: 'Road Infrastructure', needs_manual_review: false })).toBe('Public Works Department');
    expect(table.expectedPredictedDepartment({ predicted_category: 'Road Infrastructure', needs_manual_review: true })).toBe(FALLBACK);
    expect(table.expectedPredictedDepartment({ predicted_category: null, needs_manual_review: true })).toBe(FALLBACK);
  });

  it('a consistent prediction passes in all three branches', () => {
    expect(findInconsistency(base, text, table)).toBeNull();
    expect(findInconsistency({ ...base, needs_manual_review: true, predicted_department: FALLBACK }, text, table)).toBeNull();
    expect(findInconsistency({ ...base, predicted_category: null, needs_manual_review: true, predicted_department: FALLBACK }, text, table)).toBeNull();
  });

  it('rejects a department that differs from the expected one', () => {
    expect(findInconsistency({ ...base, predicted_department: 'Sanitation Department' }, text, table)).toMatch(/predicted_department 'Sanitation Department' differs from the expected 'Public Works Department'/);
    expect(findInconsistency({ ...base, needs_manual_review: true }, text, table)).toMatch(/expected 'Needs Manual Review'/);
    expect(findInconsistency({ ...base, predicted_category: null }, text, table)).toMatch(/expected 'Needs Manual Review'/);
  });

  it('rejects a model_input_text that differs from the raw text', () => {
    expect(findInconsistency(base, `${text} `, table)).toMatch(/model_input_text differs from the stored raw_text/);
  });

  it('rejects an unknown category', () => {
    expect(findInconsistency({ ...base, predicted_category: 'Unknown Category' }, text, table)).toMatch(/'Unknown Category' is not a known category/);
  });

  it('route mirrors src/routing.py: null, blank and unknown go to the fallback', () => {
    expect(table.route(null)).toBe(FALLBACK);
    expect(table.route('   ')).toBe(FALLBACK);
    expect(table.route('Nope')).toBe(FALLBACK);
    expect(table.route(' Road Infrastructure ')).toBe('Public Works Department');
  });
});
