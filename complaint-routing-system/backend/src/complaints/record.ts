/**
 * The complaint record every complaint endpoint returns (mirrors
 * store.get_record): the complaint, its prediction history, its reviews, and
 * the blind rule -- while a complaint is blind-assigned and unreviewed, the
 * prediction is withheld unless the caller asks to reveal it.
 */
import { serializeRow } from '../common/rows';
import { PredictionRow } from '../predictions/predictions.repository';
import { ReviewRow } from '../reviews/reviews.repository';
import { ComplaintLocation, LocationSource } from './location';

export interface ComplaintRow {
  complaint_id: string;
  submitted_at_utc: Date | string;
  channel: string;
  raw_text: string;
  structured_json: Record<string, unknown> | null;
  pii_flag: boolean;
  created_at_utc: Date | string;
  location_lat: number | null;
  location_lng: number | null;
  location_source: LocationSource | null;
  location_accuracy_m: number | null;
  location_label: string | null;
}

export interface ComplaintView {
  complaint_id: string;
  submitted_at_utc: string;
  channel: string;
  raw_text: string;
  structured: Record<string, unknown> | null;
  pii_flag: boolean;
  created_at_utc: string;
  /** where the problem is, as the submitter chose and confirmed it (migration 005); null when none was given */
  location: ComplaintLocation | null;
}

/** The location columns of a row as the API shape, or null. */
export function locationOf(row: Pick<ComplaintRow, 'location_lat' | 'location_lng' | 'location_source' | 'location_accuracy_m' | 'location_label'>): ComplaintLocation | null {
  if (row.location_lat === null || row.location_lng === null || row.location_source === null) return null;
  return {
    latitude: Number(row.location_lat), longitude: Number(row.location_lng), source: row.location_source,
    accuracy_m: row.location_accuracy_m === null ? null : Number(row.location_accuracy_m), label: row.location_label,
  };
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

/**
 * `replayed` is true when the request repeated an earlier submission (same
 * submission_key, same text and location): the stored complaint is returned
 * and nothing new is stored or scored; prediction_error is then null.
 */
export type SubmitResult = ComplaintRecord & { prediction_error: PredictionError | null; replayed: boolean };

/**
 * A forward only moves a complaint to another office's queue; it decides
 * nothing. Reviews other than forwards are decisions: they end blind labelling
 * and make the complaint 'reviewed'.
 */
export const hasDecision = (reviews: ReadonlyArray<{ decision: string }>): boolean => reviews.some((r) => r.decision !== 'forwarded');

export function buildRecord(
  complaint: ComplaintRow, predictions: PredictionRow[], reviews: ReviewRow[], blind: boolean, reveal: boolean,
): ComplaintRecord {
  const withhold = blind && !hasDecision(reviews) && !reveal;
  const ascending = predictions.map((p) => serializeRow(p as unknown as Record<string, unknown>) as unknown as PredictionRow);
  const reviewViews = reviews.map((r) => serializeRow(r as unknown as Record<string, unknown>) as unknown as ReviewRow);
  const {
    structured_json, location_lat, location_lng, location_source, location_accuracy_m, location_label, ...rest
  } = complaint;
  const location = locationOf({ location_lat, location_lng, location_source, location_accuracy_m, location_label });
  const view = serializeRow({ ...rest, structured: structured_json ?? null, location } as unknown as Record<string, unknown>) as unknown as ComplaintView;
  return {
    complaint: view,
    blind,
    prediction_withheld: withhold,
    prediction: withhold || ascending.length === 0 ? null : ascending[ascending.length - 1],
    predictions: withhold ? [] : ascending,
    reviews: reviewViews,
    latest_review: reviewViews.length ? reviewViews[reviewViews.length - 1] : null,
    // pending: waiting for an office (no review yet, or forwarded to another office)
    status: reviews.length && reviews[reviews.length - 1].decision !== 'forwarded' ? 'reviewed' : 'pending',
  };
}
