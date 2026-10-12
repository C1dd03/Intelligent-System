/**
 * Submission, reading and prediction retry (mirrors service.submit and
 * store.get_record / list_complaints), with decisions E2 and E3:
 *
 *   1. validate the text; nothing is stored and no ML call is made otherwise
 *   2. store the complaint (+ audit) in its own committed transaction
 *   3. call the ML service outside any transaction, with the raw text only
 *   4. check the response (E3) and store the prediction (+ audit) in one transaction
 *   5. on any failure in 3-4, audit `prediction.failed`; the complaint stays stored
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ConflictError, MlRejectedError, MlUnavailableError, NotFoundError } from '../common/errors';
import { validateComplaintText } from '../common/text';
import { DatabaseService } from '../database/database.service';
import { MlClient } from '../ml/ml-client';
import { MlClientError } from '../ml/ml-client-error';
import { findInconsistency } from '../predictions/consistency';
import { PredictionsRepository } from '../predictions/predictions.repository';
import { ReviewsRepository } from '../reviews/reviews.repository';
import { RoutingService } from '../routing/routing.service';
import { Actor } from '../users/users.repository';
import { ComplaintsRepository, ComplaintStatusFilter } from './complaints.repository';
import { Channel, SubmitComplaintDto } from './dto';
import { buildRecord, ComplaintRecord, PredictionError, SubmitResult } from './record';

@Injectable()
export class ComplaintsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly complaints: ComplaintsRepository,
    private readonly predictions: PredictionsRepository,
    private readonly reviews: ReviewsRepository,
    private readonly routing: RoutingService,
    private readonly ml: MlClient,
    private readonly audit: AuditService,
  ) {}

  async submit(input: SubmitComplaintDto, actor: Actor | null): Promise<SubmitResult> {
    const rawText = validateComplaintText(input.text);
    const channel: Channel = input.channel ?? 'web';
    const structured = input.structured ?? null;
    const piiFlag = input.pii_flag ?? false;
    const actorId = actor?.user_id ?? null;

    const complaintId = await this.db.withTransaction(async (client) => {
      const id = await this.complaints.insert(client, { rawText, channel, structured, piiFlag });
      await this.audit.record(client, {
        actorUserId: actorId, action: 'complaint.submitted', entityType: 'complaint', entityId: id, details: { channel },
      });
      return id;
    });

    const predictionError = await this.predictAndStore(complaintId, rawText, actorId);
    const record = await this.getRecord(complaintId, true);
    return { ...record, prediction_error: predictionError };
  }

  /** POST /api/complaints/:id/prediction: only when the complaint has no prediction yet (E2.4). */
  async retryPrediction(complaintId: string, actor: Actor): Promise<ComplaintRecord> {
    const complaint = await this.complaints.findById(complaintId);
    if (!complaint) throw new NotFoundError('unknown complaint');
    if (await this.predictions.latestFor(complaintId)) throw new ConflictError('complaint already has a prediction');

    const failure = await this.predictAndStore(complaintId, complaint.raw_text, actor.user_id);
    if (failure) {
      if (failure.reason === 'unavailable') throw new MlUnavailableError(failure.message);
      throw new MlRejectedError(failure.message);
    }
    return this.getRecord(complaintId, true);
  }

  /**
   * GET /api/complaints/:id?reveal=1 (admin): the record with a withheld
   * prediction shown. When something was actually withheld (blind and not yet
   * reviewed), the reveal is audited as `prediction.revealed`, so the
   * revealer's later review records suggestion_shown = true (mirrors
   * store.record_reveal).
   */
  async revealRecord(complaintId: string, actor: Actor): Promise<ComplaintRecord> {
    const record = await this.getRecord(complaintId, true);
    if (record.blind && record.reviews.length === 0) {
      await this.audit.record(this.db, {
        actorUserId: actor.user_id, action: 'prediction.revealed', entityType: 'complaint', entityId: complaintId,
        details: { prediction_id: record.prediction?.prediction_id ?? null },
      });
    }
    return record;
  }

  /** Whether `userId` revealed this complaint's withheld prediction (mirrors store.has_revealed). */
  async hasRevealed(complaintId: string, userId: string): Promise<boolean> {
    const { rows } = await this.db.query(
      `SELECT 1 FROM audit_log
       WHERE action = 'prediction.revealed' AND entity_type = 'complaint' AND entity_id = $1 AND actor_user_id = $2 LIMIT 1`,
      [complaintId, userId],
    );
    return rows.length > 0;
  }

  async getRecord(complaintId: string, reveal: boolean): Promise<ComplaintRecord> {
    const complaint = await this.complaints.findById(complaintId);
    if (!complaint) throw new NotFoundError('unknown complaint');
    const [predictions, reviews, blind] = await Promise.all([
      this.predictions.listFor(complaintId),
      this.reviews.listFor(complaintId),
      this.complaints.isBlind(complaintId),
    ]);
    return buildRecord(complaint, predictions, reviews, blind, reveal);
  }

  async list(status: ComplaintStatusFilter, limit: number): Promise<ComplaintRecord[]> {
    const ids = await this.complaints.listIds(status, limit);
    return Promise.all(ids.map((id) => this.getRecord(id, false)));
  }

  // ------------------------------------------------------------ internals
  /** Steps 3-5 of the submit flow. Returns null when a prediction was stored. */
  private async predictAndStore(complaintId: string, rawText: string, actorId: string | null): Promise<PredictionError | null> {
    let prediction;
    try {
      prediction = await this.ml.predict(rawText);
    } catch (error) {
      if (error instanceof MlClientError) {
        return this.recordFailure(complaintId, actorId, { reason: error.reason, message: error.message });
      }
      throw error;
    }

    const table = await this.routing.snapshot();
    const problem = findInconsistency(prediction, rawText, table);
    if (problem) {
      return this.recordFailure(complaintId, actorId, { reason: 'inconsistent', message: `ML response rejected: ${problem}` });
    }

    await this.db.withTransaction(async (client) => {
      const predictionId = await this.predictions.insert(client, complaintId, prediction);
      await this.audit.record(client, {
        actorUserId: actorId, action: 'prediction.recorded', entityType: 'prediction', entityId: predictionId,
        details: {
          complaint_id: complaintId, model_version: prediction.model_version,
          predicted_category: prediction.predicted_category, needs_manual_review: prediction.needs_manual_review,
        },
      });
    });
    return null;
  }

  private async recordFailure(complaintId: string, actorId: string | null, failure: PredictionError): Promise<PredictionError> {
    await this.audit.record(this.db, {
      actorUserId: actorId, action: 'prediction.failed', entityType: 'complaint', entityId: complaintId,
      details: { reason: failure.reason, message: failure.message },
    });
    return failure;
  }
}
