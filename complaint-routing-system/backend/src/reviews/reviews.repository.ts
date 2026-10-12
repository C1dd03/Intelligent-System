/**
 * Append-only review records: insert and read, plus the two data-quality
 * updates of roadmap step 6, which touch ONLY label_quality, excluded and
 * exclusion_reason (the database rejects changes to any decision column, and
 * the runtime role may update only these three). No delete method.
 */
import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';
import { ReviewDecision } from './decide-review';

export interface ReviewRow extends ReviewDecision {
  review_id: string;
  complaint_id: string;
  prediction_id: string;
  reviewer_id: string;
  reviewed_at_utc: string;
  suggestion_shown: boolean;
  label_quality: string;
  excluded: boolean;
  exclusion_reason: string | null;
  created_at_utc: string;
}

const COLUMNS = `review_id, complaint_id, prediction_id, decision, final_category, final_department, category_changed,
  department_changed, override, reviewer_id, reviewed_at_utc, correction_note, suggestion_shown, label_quality,
  excluded, exclusion_reason, created_at_utc`;

@Injectable()
export class ReviewsRepository {
  constructor(private readonly db: DatabaseService) {}

  async insert(
    client: Queryable, complaintId: string, predictionId: string, reviewerId: string, decision: ReviewDecision, suggestionShown: boolean,
  ): Promise<string> {
    const { rows } = await client.query<{ review_id: string }>(
      `INSERT INTO reviews (complaint_id, prediction_id, decision, final_category, final_department, category_changed,
          department_changed, override, reviewer_id, correction_note, suggestion_shown)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING review_id`,
      [complaintId, predictionId, decision.decision, decision.final_category, decision.final_department,
        decision.category_changed, decision.department_changed, decision.override, reviewerId, decision.correction_note, suggestionShown],
    );
    return rows[0].review_id;
  }

  async findById(reviewId: string, client: Queryable = this.db): Promise<ReviewRow | null> {
    const { rows } = await client.query<ReviewRow>(`SELECT ${COLUMNS} FROM reviews WHERE review_id = $1`, [reviewId]);
    return rows[0] ?? null;
  }

  async setLabelQuality(client: Queryable, reviewId: string, labelQuality: string): Promise<void> {
    await client.query('UPDATE reviews SET label_quality = $1 WHERE review_id = $2', [labelQuality, reviewId]);
  }

  /** Returns false when the review was already excluded (exclusion is one-way). */
  async exclude(client: Queryable, reviewId: string, reason: string): Promise<boolean> {
    const { rowCount } = await client.query(
      'UPDATE reviews SET excluded = true, exclusion_reason = $1 WHERE review_id = $2 AND NOT excluded', [reason, reviewId],
    );
    return (rowCount ?? 0) > 0;
  }

  async listFor(complaintId: string, client: Queryable = this.db): Promise<ReviewRow[]> {
    const { rows } = await client.query<ReviewRow>(
      `SELECT ${COLUMNS} FROM reviews WHERE complaint_id = $1 ORDER BY reviewed_at_utc ASC, review_id ASC`,
      [complaintId],
    );
    return rows;
  }
}
