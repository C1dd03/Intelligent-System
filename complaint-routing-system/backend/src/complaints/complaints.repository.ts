import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';
import { ComplaintLocation } from './location';
import { ComplaintRow } from './record';

/**
 * pending: no review yet; reviewed: at least one review; referred: the latest
 * review referred the complaint for manual handling (it stays visible there
 * until a later review decides it); all: everything.
 */
export type ComplaintStatusFilter = 'pending' | 'reviewed' | 'referred' | 'all';

/**
 * Which complaints a department-scoped reviewer may see and decide: those the
 * latest prediction routed to the department, those a latest review finally
 * sent there, and, for the fallback department only, those with no prediction
 * at all (the ML service was down; a retry moves them on).
 */
export interface DepartmentScope {
  department: string;
  isFallback: boolean;
}

const COLUMNS = `complaint_id, submitted_at_utc, channel, raw_text, structured_json, pii_flag, created_at_utc,
  location_lat, location_lng, location_source, location_accuracy_m, location_label`;

const LATEST_REVIEW_DECISION = `
  SELECT r.decision FROM reviews r WHERE r.complaint_id = c.complaint_id
  ORDER BY r.reviewed_at_utc DESC, r.review_id DESC LIMIT 1`;

const LATEST_PREDICTION_DEPARTMENT = `
  SELECT p.predicted_department FROM predictions p WHERE p.complaint_id = c.complaint_id
  ORDER BY p.predicted_at_utc DESC, p.prediction_id DESC LIMIT 1`;
const LATEST_REVIEW_DEPARTMENT = `
  SELECT r.final_department FROM reviews r WHERE r.complaint_id = c.complaint_id
  ORDER BY r.reviewed_at_utc DESC, r.review_id DESC LIMIT 1`;

/** SQL over alias `c`; `$n` is the parameter index of the department name. */
function scopeClause(scope: DepartmentScope, param: number): string {
  const routed = `((${LATEST_PREDICTION_DEPARTMENT}) = $${param} OR (${LATEST_REVIEW_DEPARTMENT}) = $${param})`;
  if (!scope.isFallback) return routed;
  return `(${routed} OR NOT EXISTS (SELECT 1 FROM predictions p WHERE p.complaint_id = c.complaint_id))`;
}

@Injectable()
export class ComplaintsRepository {
  constructor(private readonly db: DatabaseService) {}

  /**
   * raw_text is stored exactly as received; structured fields and the location
   * are kept beside it, never appended to it. Returns null when the
   * submission_key was already used (nothing is inserted; see findBySubmissionKey).
   */
  async insert(
    client: Queryable,
    input: {
      rawText: string; channel: string; structured: Record<string, unknown> | null; piiFlag: boolean;
      location: ComplaintLocation | null; submissionKey: string | null;
    },
  ): Promise<string | null> {
    const l = input.location;
    const { rows } = await client.query<{ complaint_id: string }>(
      `INSERT INTO complaints (channel, raw_text, structured_json, pii_flag,
          location_lat, location_lng, location_source, location_accuracy_m, location_label, submission_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (submission_key) DO NOTHING
       RETURNING complaint_id`,
      [input.channel, input.rawText, input.structured === null ? null : JSON.stringify(input.structured), input.piiFlag,
        l?.latitude ?? null, l?.longitude ?? null, l?.source ?? null, l?.accuracy_m ?? null, l?.label ?? null, input.submissionKey],
    );
    return rows[0]?.complaint_id ?? null;
  }

  async findBySubmissionKey(submissionKey: string, client: Queryable = this.db): Promise<ComplaintRow | null> {
    const { rows } = await client.query<ComplaintRow>(`SELECT ${COLUMNS} FROM complaints WHERE submission_key = $1`, [submissionKey]);
    return rows[0] ?? null;
  }

  async findById(complaintId: string, client: Queryable = this.db): Promise<ComplaintRow | null> {
    const { rows } = await client.query<ComplaintRow>(`SELECT ${COLUMNS} FROM complaints WHERE complaint_id = $1`, [complaintId]);
    return rows[0] ?? null;
  }

  async isBlind(complaintId: string, client: Queryable = this.db): Promise<boolean> {
    const { rows } = await client.query('SELECT 1 FROM blind_assignments WHERE complaint_id = $1', [complaintId]);
    return rows.length > 0;
  }

  /** Whether the complaint is inside a department scope (the same rule as listIds). */
  async isInScope(complaintId: string, scope: DepartmentScope, client: Queryable = this.db): Promise<boolean> {
    const { rows } = await client.query(
      `SELECT 1 FROM complaints c WHERE c.complaint_id = $1 AND ${scopeClause(scope, 2)}`,
      [complaintId, scope.department],
    );
    return rows.length > 0;
  }

  /** Ids ordered by submitted_at_utc DESC, filtered like store.list_complaints, optionally within a department scope. */
  async listIds(status: ComplaintStatusFilter, limit: number, scope: DepartmentScope | null = null): Promise<string[]> {
    const conditions: string[] = [];
    if (status === 'pending') conditions.push('NOT EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id)');
    if (status === 'reviewed') conditions.push('EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id)');
    if (status === 'referred') conditions.push(`(${LATEST_REVIEW_DECISION}) = 'referred'`);
    const values: unknown[] = [limit];
    if (scope) {
      values.push(scope.department);
      conditions.push(scopeClause(scope, values.length));
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await this.db.query<{ complaint_id: string }>(
      `SELECT c.complaint_id FROM complaints c ${where} ORDER BY c.submitted_at_utc DESC, c.complaint_id DESC LIMIT $1`,
      values,
    );
    return rows.map((r) => r.complaint_id);
  }
}
