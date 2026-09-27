import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { findSystemRoot } from '../common/paths';
import { isMlPrediction, PREDICTION_FIELDS, PREDICTION_REQUIRED, predictionProblems } from './prediction-contract';

export const VALID_PREDICTION = {
  model_name: 'linear_svm',
  model_version: 'linear_svm@2026-09-20T22:50:32+00:00',
  model_artifact_sha256: 'eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25',
  threshold_used: 0.65,
  model_input_text: 'there is a large pothole on the main road near the bus stop',
  normalized_text: 'there is a large pothole on the main road near the bus stop',
  predicted_category: 'Road Infrastructure',
  confidence: 0.9959,
  confidence_type: 'calibrated_probability',
  needs_manual_review: false,
  review_reason: null,
  predicted_department: 'Public Works Department',
  latency_ms: 7.3,
  predicted_at_utc: '2026-09-27T12:00:00.000+00:00',
};

describe('U1 prediction contract validator', () => {
  it('accepts a valid response, with and without the optional fields', () => {
    expect(predictionProblems(VALID_PREDICTION)).toEqual([]);
    const { latency_ms, predicted_at_utc, ...required } = VALID_PREDICTION;
    expect(isMlPrediction(required)).toBe(true);
    expect(isMlPrediction({ ...VALID_PREDICTION, predicted_at_utc: null, latency_ms: null })).toBe(true);
    expect(isMlPrediction({ ...VALID_PREDICTION, predicted_category: null, confidence: null, confidence_type: 'not_applicable', needs_manual_review: true })).toBe(true);
    void latency_ms; void predicted_at_utc;
  });

  it.each([
    ['a missing required field', (() => { const { predicted_department, ...rest } = VALID_PREDICTION; void predicted_department; return rest; })(), /missing field predicted_department/],
    ['an extra field', { ...VALID_PREDICTION, threshold: 0.5 }, /unexpected field threshold/],
    ['confidence_type foo', { ...VALID_PREDICTION, confidence_type: 'foo' }, /confidence_type/],
    ['a bad sha256', { ...VALID_PREDICTION, model_artifact_sha256: 'EFF6B4DE' }, /model_artifact_sha256/],
    ['confidence 1.5', { ...VALID_PREDICTION, confidence: 1.5 }, /confidence must be null or between 0 and 1/],
    ['threshold_used -0.1', { ...VALID_PREDICTION, threshold_used: -0.1 }, /threshold_used/],
    ['a string needs_manual_review', { ...VALID_PREDICTION, needs_manual_review: 'false' }, /needs_manual_review/],
    ['latency_ms as a string', { ...VALID_PREDICTION, latency_ms: '7' }, /latency_ms/],
    ['a non-object', 'text', /not a JSON object/],
    ['an array', [VALID_PREDICTION], /not a JSON object/],
  ])('rejects %s', (_label, value, pattern) => {
    expect(isMlPrediction(value)).toBe(false);
    expect(predictionProblems(value).join('; ')).toMatch(pattern);
  });

  it('cannot drift from contracts/prediction-record.schema.json', () => {
    const schema = JSON.parse(readFileSync(join(findSystemRoot(__dirname), 'contracts', 'prediction-record.schema.json'), 'utf8')) as {
      properties: Record<string, unknown>; required: string[];
    };
    expect([...PREDICTION_FIELDS].sort()).toEqual(Object.keys(schema.properties).sort());
    expect([...PREDICTION_REQUIRED].sort()).toEqual([...schema.required].sort());
  });
});
