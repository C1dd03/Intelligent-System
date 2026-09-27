/**
 * Human decisions (mirrors service.review + store.add_review): the decision is
 * recorded against the LATEST prediction, beside it, never over it.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ConflictError, NotFoundError } from '../common/errors';
import { ComplaintsRepository } from '../complaints/complaints.repository';
import { ComplaintsService } from '../complaints/complaints.service';
import { ComplaintRecord } from '../complaints/record';
import { DatabaseService } from '../database/database.service';
import { PredictionsRepository } from '../predictions/predictions.repository';
import { RoutingService } from '../routing/routing.service';
import { Actor } from '../users/users.repository';
import { decideReview, ReviewInput } from './decide-review';
import { ReviewsRepository } from './reviews.repository';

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
    if (!(await this.complaints.findById(complaintId))) throw new NotFoundError('unknown complaint');
    const prediction = await this.predictions.latestFor(complaintId);
    if (!prediction) throw new ConflictError(`complaint ${complaintId} has no prediction to review`);

    const table = await this.routing.snapshot();
    const decision = decideReview(prediction, input, table);

    const [blind, earlier] = await Promise.all([this.complaints.isBlind(complaintId), this.reviews.listFor(complaintId)]);
    const suggestionShown = !(blind && earlier.length === 0);

    await this.db.withTransaction(async (client) => {
      const reviewId = await this.reviews.insert(client, complaintId, prediction.prediction_id, actor.user_id, decision, suggestionShown);
      await this.audit.record(client, {
        actorUserId: actor.user_id, action: 'review.recorded', entityType: 'review', entityId: reviewId,
        details: {
          complaint_id: complaintId, prediction_id: prediction.prediction_id, decision: decision.decision,
          final_category: decision.final_category, override: decision.override,
        },
      });
    });
    return this.complaintRecords.getRecord(complaintId, true);
  }
}
