/**
 * Human decisions (mirrors service.review + store.add_review): the decision is
 * recorded against the LATEST prediction, beside it, never over it. Blind
 * labelling (resolve-blind-decision.ts) runs first; suggestion_shown records
 * whether THIS reviewer could have seen the suggestion before deciding.
 *
 * Office workflow (migration 007): only the office the complaint is with now
 * decides it (assertCanDecide). It approves (confirmed / corrected, for its own
 * office only), forwards it to another office, or rejects it as not valid
 * (office-actions.ts). A forward is not a decision: the complaint stays
 * pending, and blind, for the receiving office.
 *
 * Data quality (decision H3, super administrator; mirrors store.set_label_quality
 * and store.exclude_review): label_quality, excluded and exclusion_reason are
 * the only review columns that ever change. Exclusion is one-way.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ConflictError, NotFoundError, ValidationError } from '../common/errors';
import { serializeRow } from '../common/rows';
import { ComplaintsRepository } from '../complaints/complaints.repository';
import { ComplaintsService } from '../complaints/complaints.service';
import { ComplaintRecord, hasDecision } from '../complaints/record';
import { DatabaseService } from '../database/database.service';
import { PredictionsRepository } from '../predictions/predictions.repository';
import { RoutingService } from '../routing/routing.service';
import { Actor, isOfficeRole } from '../users/users.repository';
import { decideReview, ReviewDecision, ReviewInput } from './decide-review';
import { assertOwnOffice, decideOfficeAction, isOfficeDecision, ONLY_FORWARD_HAS_OFFICE } from './office-actions';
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
    // 404 unknown, 403 outside the office, 403 when the complaint is now with another office
    await this.complaintRecords.assertCanDecide(complaintId, actor);
    const prediction = await this.predictions.latestFor(complaintId);
    if (!prediction) throw new ConflictError(`complaint ${complaintId} has no prediction to review`);

    const table = await this.routing.snapshot();
    const [blind, earlier, revealed, currentOffice] = await Promise.all([
      this.complaints.isBlind(complaintId),
      this.reviews.listFor(complaintId),
      this.complaintRecords.hasRevealed(complaintId, actor.user_id),
      this.complaintRecords.currentOffice(complaintId),
    ]);
    const resolved = resolveBlindDecision(input, {
      blind, reviewed: hasDecision(earlier), revealedByReviewer: revealed, predictedCategory: prediction.predicted_category,
    }, table);
    let decision: ReviewDecision;
    if (isOfficeDecision(resolved.input.decision)) {
      decision = decideOfficeAction(prediction, resolved.input, { currentOffice, departments: table.departments.map((d) => d.name) });
    } else {
      if (resolved.input.forward_to !== undefined && resolved.input.forward_to !== null) throw new ValidationError(ONLY_FORWARD_HAS_OFFICE);
      decision = decideReview(prediction, resolved.input, table);
      assertOwnOffice(decision, isOfficeRole(actor.role) ? actor.department_name : null);
    }

    await this.db.withTransaction(async (client) => {
      const reviewId = await this.reviews.insert(client, complaintId, prediction.prediction_id, actor.user_id, decision, resolved.suggestionShown);
      await this.audit.record(client, {
        actorUserId: actor.user_id, action: 'review.recorded', entityType: 'review', entityId: reviewId,
        details: {
          complaint_id: complaintId, prediction_id: prediction.prediction_id, decision: decision.decision,
          requested_decision: resolved.requestedDecision, suggestion_shown: resolved.suggestionShown,
          final_category: decision.final_category, final_department: decision.final_department, override: decision.override,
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
