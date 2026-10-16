/**
 * Human decisions (mirrors service.review + store.add_review): the decision is
 * recorded against the LATEST prediction, beside it, never over it. Blind
 * labelling (resolve-blind-decision.ts) runs first; suggestion_shown records
 * whether THIS reviewer could have seen the suggestion before deciding.
 *
 * Data quality (decision H3, admin only; mirrors store.set_label_quality and
 * store.exclude_review): label_quality, excluded and exclusion_reason are the
 * only review columns that ever change. Exclusion is one-way.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ConflictError, NotFoundError, ValidationError } from '../common/errors';
import { serializeRow } from '../common/rows';
import { ComplaintsRepository } from '../complaints/complaints.repository';
import { ComplaintsService } from '../complaints/complaints.service';
import { ComplaintRecord } from '../complaints/record';
import { DatabaseService } from '../database/database.service';
import { PredictionsRepository } from '../predictions/predictions.repository';
import { RoutingService } from '../routing/routing.service';
import { Actor } from '../users/users.repository';
import { decideReview, ReviewInput } from './decide-review';
import { resolveBlindDecision } from './resolve-blind-decision';
import { ReviewRow, ReviewsRepository } from './reviews.repository';

export const EXCLUSION_REASON_REQUIRED = 'an exclusion reason is required';
export const ALREADY_EXCLUDED = 'review is already excluded';
export const MAX_EXCLUSION_REASON_CHARS = 500;

@Injectable()
export class ReviewsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly complaints: ComplaintsRepository,
    private readonly complaintRecords: ComplaintsService,
    private readonly predictions: PredictionsRepository,
    private readonly reviews: ReviewsRepository,
    private readonly routing: RoutingService,
    private readonly audit: AuditService,
  ) {}

  async review(complaintId: string, input: ReviewInput, actor: Actor): Promise<ComplaintRecord> {
    await this.complaintRecords.assertInScope(complaintId, actor);   // 404 unknown, 403 outside the reviewer's department
    const prediction = await this.predictions.latestFor(complaintId);
    if (!prediction) throw new ConflictError(`complaint ${complaintId} has no prediction to review`);

    const table = await this.routing.snapshot();
    const [blind, earlier, revealed] = await Promise.all([
      this.complaints.isBlind(complaintId),
      this.reviews.listFor(complaintId),
      this.complaintRecords.hasRevealed(complaintId, actor.user_id),
    ]);
    const resolved = resolveBlindDecision(input, {
      blind, reviewed: earlier.length > 0, revealedByReviewer: revealed, predictedCategory: prediction.predicted_category,
    }, table);
    const decision = decideReview(prediction, resolved.input, table);

    await this.db.withTransaction(async (client) => {
      const reviewId = await this.reviews.insert(client, complaintId, prediction.prediction_id, actor.user_id, decision, resolved.suggestionShown);
      await this.audit.record(client, {
        actorUserId: actor.user_id, action: 'review.recorded', entityType: 'review', entityId: reviewId,
        details: {
          complaint_id: complaintId, prediction_id: prediction.prediction_id, decision: decision.decision,
          requested_decision: resolved.requestedDecision, suggestion_shown: resolved.suggestionShown,
          final_category: decision.final_category, override: decision.override,
        },
      });
    });
    return this.complaintRecords.getRecord(complaintId, true);
  }

  /** PATCH /api/reviews/:reviewId/label-quality (admin). */
  async setLabelQuality(reviewId: string, labelQuality: string, actor: Actor): Promise<ReviewRow> {
    return this.db.withTransaction(async (client) => {
      const current = await this.reviews.findById(reviewId, client);
      if (!current) throw new NotFoundError('unknown review');
      await this.reviews.setLabelQuality(client, reviewId, labelQuality);
      await this.audit.record(client, {
        actorUserId: actor.user_id, action: 'review.label_quality_set', entityType: 'review', entityId: reviewId,
        details: { complaint_id: current.complaint_id, from: current.label_quality, to: labelQuality },
      });
      return serializeRow((await this.reviews.findById(reviewId, client)) as unknown as Record<string, unknown>) as unknown as ReviewRow;
    });
  }

  /** POST /api/reviews/:reviewId/exclusion (admin). One-way: there is no un-exclude, as in the reference. */
  async exclude(reviewId: string, reason: string, actor: Actor): Promise<ReviewRow> {
    if (typeof reason !== 'string' || !/\S/.test(reason)) throw new ValidationError(EXCLUSION_REASON_REQUIRED);
    if ([...reason].length > MAX_EXCLUSION_REASON_CHARS) throw new ValidationError(`the exclusion reason may have at most ${MAX_EXCLUSION_REASON_CHARS} characters`);
    return this.db.withTransaction(async (client) => {
      const current = await this.reviews.findById(reviewId, client);
      if (!current) throw new NotFoundError('unknown review');
      if (current.excluded || !(await this.reviews.exclude(client, reviewId, reason))) throw new ConflictError(ALREADY_EXCLUDED);
      await this.audit.record(client, {
        actorUserId: actor.user_id, action: 'review.excluded', entityType: 'review', entityId: reviewId,
        details: { complaint_id: current.complaint_id, reason },
      });
      return serializeRow((await this.reviews.findById(reviewId, client)) as unknown as Record<string, unknown>) as unknown as ReviewRow;
    });
  }
}
