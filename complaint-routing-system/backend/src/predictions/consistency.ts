/**
 * Decision E3: checks an ML response against the stored complaint and the
 * routing table before a prediction is stored. Pure; unit-tested without a
 * database. Returns null when consistent, otherwise the problem.
 */
import { MlPrediction } from '../ml/prediction-contract';

export interface ConsistencyContext {
  isKnownCategory(name: string): boolean;
  expectedPredictedDepartment(prediction: { predicted_category: string | null; needs_manual_review: boolean }): string;
}

export function findInconsistency(prediction: MlPrediction, rawText: string, table: ConsistencyContext): string | null {
  if (prediction.model_input_text !== rawText) {
    return 'model_input_text differs from the stored raw_text';
  }
  if (prediction.predicted_category !== null && !table.isKnownCategory(prediction.predicted_category)) {
    return `predicted_category '${prediction.predicted_category}' is not a known category`;
  }
  const expected = table.expectedPredictedDepartment(prediction);
  if (prediction.predicted_department !== expected) {
    return `predicted_department '${prediction.predicted_department}' differs from the expected '${expected}'`;
  }
  return null;
}
