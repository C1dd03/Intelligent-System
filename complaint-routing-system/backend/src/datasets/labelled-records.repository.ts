/**
 * Port of src/feedback/store.py labelled_records: one row per complaint, from
 * its LATEST review (reviewed_at_utc DESC, review_id DESC -- the ordering the
 * dashboard uses), joined to the prediction THAT review was made against.
 * The latest review decides: if it is excluded, below the minimum label
 * quality, or (blind_only) made with the suggestion shown, the complaint is
 * skipped; an earlier review never stands in for it.
 */
import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';

export const LABEL_QUALITY = ['single_review', 'double_review', 'adjudicated'] as const;
export type LabelQuality = (typeof LABEL_QUALITY)[number];

/** The reference row keys, in its order. */
export const RECORD_COLUMNS = [
  'complaint_id', 'submitted_at_utc', 'channel', 'raw_text', 'normalized_text', 'model_input_text', 'structured', 'pii_flag',
  'predicted_category', 'confidence', 'confidence_type', 'needs_manual_review', 'predicted_department', 'model_version',
  'threshold_used', 'decision', 'final_category', 'final_department', 'override', 'reviewer_id', 'reviewed_at_utc',
  'suggestion_shown', 'label_quality', 'review_id', 'excluded', 'exclusion_reason',
] as const;

export interface LabelledRecord {
  complaint_id: string;
  submitted_at_utc: Date;
  channel: string;
  raw_text: string;
  normalized_text: string;
  model_input_text: string;
  structured: Record<string, unknown> | null;
  pii_flag: boolean;
  predicted_category: string | null;
  confidence: number | null;
  confidence_type: string;
  needs_manual_review: boolean;
  predicted_department: string;
  model_version: string;
  threshold_used: number | null;
  /** forwarded / rejected rows are never labels: the export keeps confirmed and corrected only */
  decision: 'confirmed' | 'corrected' | 'referred' | 'forwarded' | 'rejected';
  final_category: string | null;
  final_department: string;
  override: boolean;
  reviewer_id: string;
  reviewed_at_utc: Date;
  suggestion_shown: boolean;
  label_quality: LabelQuality;
  review_id: string;
  excluded: boolean;
  exclusion_reason: string | null;
}

@Injectable()
export class LabelledRecordsRepository {
  constructor(private readonly db: DatabaseService) {}

  async labelledRecords(
    options: { minLabelQuality: LabelQuality; blindOnly: boolean }, client: Queryable = this.db,
  ): Promise<LabelledRecord[]> {
    const { rows } = await client.query<LabelledRecord>(
      `WITH latest AS (
         SELECT DISTINCT ON (complaint_id) *
         FROM reviews ORDER BY complaint_id, reviewed_at_utc DESC, review_id DESC
       )
       SELECT c.complaint_id, c.submitted_at_utc, c.channel, c.raw_text, p.normalized_text, p.model_input_text,
              c.structured_json AS structured, c.pii_flag,
              p.predicted_category, p.confidence, p.confidence_type, p.needs_manual_review, p.predicted_department,
              p.model_version, p.threshold_used,
              r.decision, r.final_category, r.final_department, r.override, r.reviewer_id, r.reviewed_at_utc,
              r.suggestion_shown, r.label_quality, r.review_id, r.excluded, r.exclusion_reason
       FROM latest r
       JOIN complaints c ON c.complaint_id = r.complaint_id
       JOIN predictions p ON p.prediction_id = r.prediction_id
       WHERE NOT r.excluded
         AND array_position($1::text[], r.label_quality) >= array_position($1::text[], $2::text)
         AND (NOT $3::boolean OR NOT r.suggestion_shown)
       ORDER BY c.submitted_at_utc, c.complaint_id`,
      [[...LABEL_QUALITY], options.minLabelQuality, options.blindOnly],
    );
    return rows;
  }
}
