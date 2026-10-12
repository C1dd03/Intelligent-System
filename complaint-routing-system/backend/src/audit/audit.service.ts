/**
 * Append-only audit trail. `record` uses the transaction client it is given,
 * so the audit row commits or rolls back with the write it describes.
 * `details` never contains complaint text or any password material (the
 * service refuses those keys). There is no update, delete or read endpoint.
 */
import { Injectable } from '@nestjs/common';

import { Queryable } from '../database/database.service';

export type AuditAction =
  | 'complaint.submitted' | 'prediction.recorded' | 'prediction.failed' | 'review.recorded'
  | 'auth.login_succeeded' | 'auth.login_failed'
  | 'user.created' | 'user.updated' | 'user.password_changed' | 'user.password_reset'
  // step 6: data quality
  | 'blind.assigned' | 'prediction.revealed' | 'review.label_quality_set' | 'review.excluded' | 'dataset.exported'
  | 'dataset.integrity_failed';

export interface AuditEntry {
  actorUserId: string | null;
  action: AuditAction;
  entityType: 'complaint' | 'prediction' | 'review' | 'user' | 'dataset_version';
  /** null only for auth.login_failed (the user may not exist). */
  entityId: string | null;
  details: Record<string, unknown>;
}

export const FORBIDDEN_DETAIL_KEYS = [
  'raw_text', 'normalized_text', 'model_input_text',
  'password', 'password_hash', 'current_password', 'new_password',
];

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
