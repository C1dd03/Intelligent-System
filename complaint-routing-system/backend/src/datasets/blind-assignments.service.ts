/**
 * Blind-labelling assignment (decision H1; mirrors store.assign_blind, which
 * inserts or ignores). Admin only, by hand or by uniform random sample, and
 * only for complaints that have a prediction and no review yet. There is no
 * unassign: the assignment is part of the record and the runtime role has no
 * DELETE.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ConflictError, NotFoundError } from '../common/errors';
import { ComplaintsRepository } from '../complaints/complaints.repository';
import { DatabaseService } from '../database/database.service';
import { Actor } from '../users/users.repository';

export const ASSIGN_AFTER_REVIEW = 'blind labelling must be assigned before the first review';
export const ASSIGN_WITHOUT_PREDICTION = 'complaint has no prediction yet';

export interface SampleResult {
  requested: number;
  assigned: number;
  complaint_ids: string[];
}

@Injectable()
export class BlindAssignmentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly complaints: ComplaintsRepository,
    private readonly audit: AuditService,
  ) {}

  /** Returns true when a new assignment was made, false when the complaint was already assigned. */
  async assign(complaintId: string, actor: Actor): Promise<boolean> {
    return this.db.withTransaction(async (client) => {
      if (!(await this.complaints.findById(complaintId, client))) throw new NotFoundError('unknown complaint');
      const state = await client.query<{ reviewed: boolean; predicted: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM reviews WHERE complaint_id = $1) AS reviewed,
                EXISTS (SELECT 1 FROM predictions WHERE complaint_id = $1) AS predicted`,
        [complaintId],
      );
      if (await this.complaints.isBlind(complaintId, client)) return false;
      if (state.rows[0].reviewed) throw new ConflictError(ASSIGN_AFTER_REVIEW);
      if (!state.rows[0].predicted) throw new ConflictError(ASSIGN_WITHOUT_PREDICTION);
      const inserted = await client.query(
        'INSERT INTO blind_assignments (complaint_id, assigned_by) VALUES ($1, $2) ON CONFLICT (complaint_id) DO NOTHING RETURNING complaint_id',
        [complaintId, actor.user_id],
      );
      if (!inserted.rows.length) return false;
      await this.audit.record(client, {
        actorUserId: actor.user_id, action: 'blind.assigned', entityType: 'complaint', entityId: complaintId, details: { via: 'manual' },
      });
      return true;
    });
  }

  /** Up to `count` eligible complaints, chosen uniformly at random, so blind labels stay representative. */
  async sample(count: number, actor: Actor): Promise<SampleResult> {
    return this.db.withTransaction(async (client) => {
      const { rows } = await client.query<{ complaint_id: string }>(
        `INSERT INTO blind_assignments (complaint_id, assigned_by)
         SELECT c.complaint_id, $2 FROM complaints c
         WHERE EXISTS (SELECT 1 FROM predictions p WHERE p.complaint_id = c.complaint_id)
           AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id)
           AND NOT EXISTS (SELECT 1 FROM blind_assignments b WHERE b.complaint_id = c.complaint_id)
         ORDER BY random()
         LIMIT $1
         ON CONFLICT (complaint_id) DO NOTHING
         RETURNING complaint_id`,
        [count, actor.user_id],
      );
      for (const row of rows) {
        await this.audit.record(client, {
          actorUserId: actor.user_id, action: 'blind.assigned', entityType: 'complaint', entityId: row.complaint_id, details: { via: 'sample' },
        });
      }
      return { requested: count, assigned: rows.length, complaint_ids: rows.map((r) => r.complaint_id) };
    });
  }
}
