/**
 * Hand-written validator mirroring contracts/prediction-record.schema.json.
 * A unit test asserts that PREDICTION_FIELDS equals the schema's properties
 * and PREDICTION_REQUIRED equals its required list, so the two cannot drift.
 * No JSON-schema library.
 */

export const CONFIDENCE_TYPES = [
  'calibrated_probability', 'probability', 'decision_margin', 'not_applicable', 'unavailable', 'unknown',
] as const;
export type ConfidenceType = (typeof CONFIDENCE_TYPES)[number];

export const PREDICTION_REQUIRED = [
  'model_name', 'model_version', 'model_artifact_sha256', 'threshold_used',
  'model_input_text', 'normalized_text', 'predicted_category', 'confidence',
  'confidence_type', 'needs_manual_review', 'review_reason', 'predicted_department',
] as const;

export const PREDICTION_FIELDS = [...PREDICTION_REQUIRED, 'latency_ms', 'predicted_at_utc'] as const;

export interface MlPrediction {
  model_name: string;
  model_version: string;
  model_artifact_sha256: string;
  threshold_used: number | null;
  model_input_text: string;
  normalized_text: string;
  predicted_category: string | null;
  confidence: number | null;
  confidence_type: ConfidenceType;
  needs_manual_review: boolean;
  review_reason: string | null;
  predicted_department: string;
  latency_ms: number | null;
  predicted_at_utc?: string | null;
}

const SHA256 = /^[0-9a-f]{64}$/;
const isString = (v: unknown): v is string => typeof v === 'string';
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isUnit = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1);

/** Returns a list of problems; empty means the value is a valid MlPrediction. */
export function predictionProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['response is not a JSON object'];
  const obj = value as Record<string, unknown>;
  const problems: string[] = [];
  for (const field of PREDICTION_REQUIRED) {
    if (!(field in obj)) problems.push(`missing field ${field}`);
  }
  for (const key of Object.keys(obj)) {
    if (!(PREDICTION_FIELDS as readonly string[]).includes(key)) problems.push(`unexpected field ${key}`);
  }
  if (problems.length) return problems;

  if (!isString(obj.model_name)) problems.push('model_name must be a string');
  if (!isString(obj.model_version)) problems.push('model_version must be a string');
  if (!isString(obj.model_artifact_sha256) || !SHA256.test(obj.model_artifact_sha256)) problems.push('model_artifact_sha256 must be 64 lowercase hex characters');
  if (!isUnit(obj.threshold_used)) problems.push('threshold_used must be null or between 0 and 1');
  if (!isString(obj.model_input_text)) problems.push('model_input_text must be a string');
  if (!isString(obj.normalized_text)) problems.push('normalized_text must be a string');
  if (!isNullableString(obj.predicted_category)) problems.push('predicted_category must be a string or null');
  if (!isUnit(obj.confidence)) problems.push('confidence must be null or between 0 and 1');
  if (!isString(obj.confidence_type) || !(CONFIDENCE_TYPES as readonly string[]).includes(obj.confidence_type)) problems.push('confidence_type is not in the enum');
  if (typeof obj.needs_manual_review !== 'boolean') problems.push('needs_manual_review must be a boolean');
  if (!isNullableString(obj.review_reason)) problems.push('review_reason must be a string or null');
  if (!isString(obj.predicted_department)) problems.push('predicted_department must be a string');
  if ('latency_ms' in obj && !(obj.latency_ms === null || (typeof obj.latency_ms === 'number' && Number.isFinite(obj.latency_ms)))) problems.push('latency_ms must be a number or null');
  if ('predicted_at_utc' in obj && !isNullableString(obj.predicted_at_utc)) problems.push('predicted_at_utc must be a string or null');
  return problems;
}

export function isMlPrediction(value: unknown): value is MlPrediction {
  return predictionProblems(value).length === 0;
}
