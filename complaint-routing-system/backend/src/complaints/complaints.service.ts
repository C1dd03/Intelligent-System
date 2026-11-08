/**
 * Submission, reading and prediction retry (mirrors service.submit and
 * store.get_record / list_complaints), with decisions E2 and E3:
 *
 *   1. validate the text; nothing is stored and no ML call is made otherwise
 *   2. store the complaint (+ audit) in its own committed transaction
 *   3. call the ML service outside any transaction, with the raw text only
 *   4. check the response (E3) and store the prediction (+ audit) in one transaction
 *   5. on any failure in 3-4, audit `prediction.failed`; the complaint stays stored
 *
 * Department scope: a reviewer with a department sees only that department's
 * complaints (ComplaintsRepository.scopeClause); `scopeOf` turns an actor into
 * that filter, `assertInScope` answers 403 outside it. Admins and unscoped
 * reviewers see everything.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ConflictError, ForbiddenError, MlRejectedError, MlUnavailableError, NotFoundError } from '../common/errors';
import { validateComplaintText } from '../common/text';
import { DatabaseService } from '../database/database.service';
import { MlClient } from '../ml/ml-client';
import { MlClientError } from '../ml/ml-client-error';
import { findInconsistency } from '../predictions/consistency';
import { PredictionsRepository } from '../predictions/predictions.repository';
import { ReviewsRepository } from '../reviews/reviews.repository';
import { RoutingService } from '../routing/routing.service';
import { Actor, isOfficeRole } from '../users/users.repository';
import { ComplaintsRepository, ComplaintStatusFilter, DepartmentScope } from './complaints.repository';
import { Channel, SubmitComplaintDto } from './dto';
import { ComplaintLocation, parseLocation, sameLocation } from './location';
import { buildRecord, ComplaintRecord, hasDecision, locationOf, PredictionError, SubmitResult } from './record';

export const OUTSIDE_DEPARTMENT = 'complaint is not routed to your department';
/** Unreachable while users_department_admin_has_office holds (migration 008); a department admin never sees every office. */
export const DEPARTMENT_ADMIN_NO_OFFICE = 'a department admin belongs to an office: this account has none';
export const notYourQueue = (office: string): string => `this complaint is now with ${office}; only that office can decide it`;
export const SUBMISSION_KEY_REUSED = 'submission_key was already used for a different complaint';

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
    const location = parseLocation(input.location);
    const channel: Channel = input.channel ?? 'web';
    const structured = input.structured ?? null;
    const piiFlag = input.pii_flag ?? false;
    const submissionKey = input.submission_key ?? null;
    const actorId = actor?.user_id ?? null;

    const complaintId = await this.db.withTransaction(async (client) => {
      const id = await this.complaints.insert(client, { rawText, channel, structured, piiFlag, location, submissionKey });
      if (id === null) return null;
      await this.audit.record(client, {
        actorUserId: actorId, action: 'complaint.submitted', entityType: 'complaint', entityId: id,
        details: { channel, location_source: location?.source ?? null },   // never the coordinates or the text
      });
      return id;
    });

    if (complaintId === null) return this.replay(submissionKey!, rawText, location);

    const predictionError = await this.predictAndStore(complaintId, rawText, actorId);
    const record = await this.getRecord(complaintId, true);
    return { ...record, prediction_error: predictionError, replayed: false };
  }

  /**
   * A repeated request (double click, network retry) with an already used
   * submission_key: the same text and location return the stored complaint,
   * anything else is refused, so a key cannot be used to read someone else's complaint.
   */
  private async replay(submissionKey: string, rawText: string, location: ComplaintLocation | null): Promise<SubmitResult> {
    const existing = await this.complaints.findBySubmissionKey(submissionKey);
    if (!existing || existing.raw_text !== rawText || !sameLocation(locationOf(existing), location)) {
      throw new ConflictError(SUBMISSION_KEY_REUSED);
    }
    const record = await this.getRecord(existing.complaint_id, true);
    return { ...record, prediction_error: null, replayed: true };
  }

  /** The office filter for this actor, or null when the actor sees every complaint. */
  async scopeOf(actor: Actor): Promise<DepartmentScope | null> {
    // the super administrator sees everything; office staff (a reviewer or department admin) see their office only
    if (actor.role === 'department_admin' && !actor.department_name) throw new ForbiddenError(DEPARTMENT_ADMIN_NO_OFFICE);
    if (!isOfficeRole(actor.role) || !actor.department_name) return null;   // and a reviewer from before offices were required
    const fallback = await this.routing.fallbackDepartment();
    return { department: actor.department_name, isFallback: actor.department_name === fallback };
  }

  /** 404 when the complaint is unknown, 403 when it was never routed or forwarded to the actor's office. */
  async assertInScope(complaintId: string, actor: Actor): Promise<void> {
    if (!(await this.complaints.findById(complaintId))) throw new NotFoundError('unknown complaint');
    const scope = await this.scopeOf(actor);
    if (scope && !(await this.complaints.isInScope(complaintId, scope))) throw new ForbiddenError(OUTSIDE_DEPARTMENT);
  }

  /** As assertInScope, and the complaint must be with the actor's office NOW (after a forward only the receiving office decides). */
  async assertCanDecide(complaintId: string, actor: Actor): Promise<void> {
    await this.assertInScope(complaintId, actor);
    const scope = await this.scopeOf(actor);
    if (scope && !(await this.complaints.isCurrentOffice(complaintId, scope))) {
      throw new ForbiddenError(notYourQueue(await this.currentOffice(complaintId)));
    }
  }

  /** The office the complaint is with now (the fallback office before any prediction or review). */
  async currentOffice(complaintId: string): Promise<string> {
    return (await this.complaints.currentOffice(complaintId)) ?? this.routing.fallbackDepartment();
  }

  /** POST /api/complaints/:id/prediction: only when the complaint has no prediction yet (E2.4). */
  async retryPrediction(complaintId: string, actor: Actor): Promise<ComplaintRecord> {
    await this.assertInScope(complaintId, actor);
    const complaint = (await this.complaints.findById(complaintId))!;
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
    if (record.blind && !hasDecision(record.reviews)) {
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

  /** GET /api/complaints/:id without reveal, inside the actor's department scope. */
  async getRecordFor(complaintId: string, actor: Actor): Promise<ComplaintRecord> {
    await this.assertInScope(complaintId, actor);
    return this.getRecord(complaintId, false);
  }

  async list(status: ComplaintStatusFilter, limit: number, actor: Actor): Promise<ComplaintRecord[]> {
    const ids = await this.complaints.listIds(status, limit, await this.scopeOf(actor));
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
