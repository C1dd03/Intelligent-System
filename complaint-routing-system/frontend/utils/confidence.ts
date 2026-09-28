/**
 * How a prediction's confidence is shown. The label always says what the
 * number is: a calibrated probability, a plain probability, or a decision
 * margin, which is NOT a probability and is never rendered as a percentage.
 */

export interface ConfidenceView {
  label: string;
  value: string;
  isProbability: boolean;
}

export interface ConfidenceSource {
  confidence: number | null | undefined;
  confidence_type: string | null | undefined;
}

export const NO_VALUE = '—';

export function describeConfidence(prediction: ConfidenceSource | null | undefined): ConfidenceView {
  const type = prediction?.confidence_type ?? 'unknown';
  const value = prediction?.confidence;
  const has = typeof value === 'number' && Number.isFinite(value);
  switch (type) {
    case 'calibrated_probability':
      return { label: 'Calibrated confidence', value: has ? `${(value * 100).toFixed(1)} %` : NO_VALUE, isProbability: true };
    case 'probability':
      return { label: 'Confidence', value: has ? `${(value * 100).toFixed(1)} %` : NO_VALUE, isProbability: true };
    case 'decision_margin':
      return { label: 'Decision margin (not a probability)', value: has ? value.toFixed(3) : NO_VALUE, isProbability: false };
    default:
      return { label: 'No confidence available', value: NO_VALUE, isProbability: false };
  }
}
