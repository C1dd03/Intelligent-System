/**
 * Append-only audit trail. `record` uses the transaction client it is given,
 * so the audit row commits or rolls back with the write it describes.
 * `details` never contains raw_text, normalized_text or model_input_text.
 * There is no update, delete or read endpoint in this step.
 */
import { Injectable } from '@nestjs/common';

import { Queryable } from '../database/database.service';

export type AuditAction = 'complaint.submitted' | 'prediction.recorded' | 'prediction.failed' | 'review.recorded';

export interface AuditEntry {
  actorUserId: string | null;
  action: AuditAction;
  entityType: 'complaint' | 'prediction' | 'review';
  entityId: string;
  details: Record<string, unknown>;
}

const FORBIDDEN_DETAIL_KEYS = ['raw_text', 'normalized_text', 'model_input_text'];

@Injectable()
export class AuditService {
  async record(client: Queryable, entry: AuditEntry): Promise<void> {
    for (const key of FORBIDDEN_DETAIL_KEYS) {
      if (key in entry.details) throw new Error(`audit details must not contain ${key}`);
    }
    await client.query(
      'INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, details) VALUES ($1, $2, $3, $4, $5)',
      [entry.actorUserId, entry.action, entry.entityType, entry.entityId, JSON.stringify(entry.details)],
    );
  }
}
