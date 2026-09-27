/**
 * Immutable prediction records: insert and read only. The database also
 * rejects UPDATE/DELETE/TRUNCATE (triggers) and the runtime role has no such
 * privilege; this class simply has no such method.
 */
import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';
import { MlPrediction } from '../ml/prediction-contract';

export interface PredictionRow extends MlPrediction {
  prediction_id: string;
  complaint_id: string;
  latency_ms: number | null;
  predicted_at_utc: string;
}

const COLUMNS = `prediction_id, complaint_id, model_name, model_version, model_artifact_sha256, threshold_used,
  model_input_text, normalized_text, predicted_category, confidence, confidence_type, needs_manual_review,
  review_reason, predicted_department, latency_ms, predicted_at_utc`;

@Injectable()
export class PredictionsRepository {
  constructor(private readonly db: DatabaseService) {}

  /** Inserts every contract field as the ML service returned it; predicted_at_utc takes the database default. */
  async insert(client: Queryable, complaintId: string, p: MlPrediction): Promise<string> {
    const { rows } = await client.query<{ prediction_id: string }>(
      `INSERT INTO predictions (complaint_id, model_version, model_artifact_sha256, model_name, threshold_used,
          model_input_text, normalized_text, predicted_category, confidence, confidence_type,
          needs_manual_review, review_reason, predicted_department, latency_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING prediction_id`,
      [complaintId, p.model_version, p.model_artifact_sha256, p.model_name, p.threshold_used,
        p.model_input_text, p.normalized_text, p.predicted_category, p.confidence, p.confidence_type,
        p.needs_manual_review, p.review_reason, p.predicted_department, p.latency_ms ?? null],
    );
    return rows[0].prediction_id;
  }

  async latestFor(complaintId: string, client: Queryable = this.db): Promise<PredictionRow | null> {
    const { rows } = await client.query<PredictionRow>(
      `SELECT ${COLUMNS} FROM predictions WHERE complaint_id = $1 ORDER BY predicted_at_utc DESC, prediction_id DESC LIMIT 1`,
      [complaintId],
    );
    return rows[0] ?? null;
  }

  async listFor(complaintId: string, client: Queryable = this.db): Promise<PredictionRow[]> {
    const { rows } = await client.query<PredictionRow>(
      `SELECT ${COLUMNS} FROM predictions WHERE complaint_id = $1 ORDER BY predicted_at_utc ASC, prediction_id ASC`,
      [complaintId],
    );
    return rows;
  }
}
