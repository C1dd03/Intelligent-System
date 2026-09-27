/**
 * The complaint record every complaint endpoint returns (mirrors
 * store.get_record): the complaint, its prediction history, its reviews, and
 * the blind rule -- while a complaint is blind-assigned and unreviewed, the
 * prediction is withheld unless the caller asks to reveal it.
 */
import { serializeRow } from '../common/rows';
import { PredictionRow } from '../predictions/predictions.repository';
import { ReviewRow } from '../reviews/reviews.repository';

export interface ComplaintRow {
  complaint_id: string;
  submitted_at_utc: Date | string;
  channel: string;
  raw_text: string;
  structured_json: Record<string, unknown> | null;
  pii_flag: boolean;
  created_at_utc: Date | string;
}

export interface ComplaintView {
  complaint_id: string;
  submitted_at_utc: string;
  channel: string;
  raw_text: string;
  structured: Record<string, unknown> | null;
  pii_flag: boolean;
  created_at_utc: string;
}

export interface ComplaintRecord {
  complaint: ComplaintView;
  blind: boolean;
  prediction_withheld: boolean;
  prediction: PredictionRow | null;
  predictions: PredictionRow[];
  reviews: ReviewRow[];
  latest_review: ReviewRow | null;
  status: 'pending' | 'reviewed';
}

export interface PredictionError {
  reason: 'unavailable' | 'rejected' | 'invalid_response' | 'inconsistent';
  message: string;
}

export type SubmitResult = ComplaintRecord & { prediction_error: PredictionError | null };

export function buildRecord(
  complaint: ComplaintRow, predictions: PredictionRow[], reviews: ReviewRow[], blind: boolean, reveal: boolean,
): ComplaintRecord {
  const withhold = blind && reviews.length === 0 && !reveal;
  const ascending = predictions.map((p) => serializeRow(p as unknown as Record<string, unknown>) as unknown as PredictionRow);
  const reviewViews = reviews.map((r) => serializeRow(r as unknown as Record<string, unknown>) as unknown as ReviewRow);
  const { structured_json, ...rest } = complaint;
  const view = serializeRow({ ...rest, structured: structured_json ?? null } as unknown as Record<string, unknown>) as unknown as ComplaintView;
  return {
    complaint: view,
    blind,
    prediction_withheld: withhold,
    prediction: withhold || ascending.length === 0 ? null : ascending[ascending.length - 1],
    predictions: withhold ? [] : ascending,
    reviews: reviewViews,
    latest_review: reviewViews.length ? reviewViews[reviewViews.length - 1] : null,
    status: reviews.length ? 'reviewed' : 'pending',
  };
}
