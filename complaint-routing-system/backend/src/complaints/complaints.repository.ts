import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';
import { ComplaintLocation } from './location';
import { ComplaintRow } from './record';

/**
 * pending: waiting for an office's decision (no review yet, or the latest
 * review forwarded it to another office); reviewed: the latest review decided
 * it (confirmed, corrected, referred or rejected); referred / rejected: the
 * latest review referred / rejected it; all: everything.
 */
export type ComplaintStatusFilter = 'pending' | 'reviewed' | 'referred' | 'rejected' | 'all';

/**
 * Office staff are reviewers and department admins with an office. The office SEES every
 * complaint routed or forwarded to it (the latest prediction named it, or any
 * review sent it there; for the fallback office also those with no prediction
 * at all) and DECIDES only the complaints that are with it now: its pending
 * queue is the complaints whose current office it is (isCurrentOffice).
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

/** The office a complaint is with now: the latest review's, else the latest prediction's (NULL: neither yet). */
const CURRENT_OFFICE = `COALESCE((${LATEST_REVIEW_DEPARTMENT}), (${LATEST_PREDICTION_DEPARTMENT}))`;
const PENDING = `(NOT EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id) OR (${LATEST_REVIEW_DECISION}) = 'forwarded')`;

/** Everything routed or forwarded to the office. SQL over alias `c`; `$n` is the parameter index of the department name. */
function scopeClause(scope: DepartmentScope, param: number): string {
  const routed = `((${LATEST_PREDICTION_DEPARTMENT}) = $${param}
    OR EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id AND r.final_department = $${param}))`;
  if (!scope.isFallback) return routed;
  return `(${routed} OR NOT EXISTS (SELECT 1 FROM predictions p WHERE p.complaint_id = c.complaint_id))`;
}

/**
 * The complaints that are with the office now (the fallback office also holds those with no review and no prediction).
 * Every complaint is with exactly one office, so the dashboard's per-office figures (DashboardRepository) use this too.
 */
export function currentOfficeClause(scope: DepartmentScope, param: number): string {
  const here = `(${CURRENT_OFFICE}) = $${param}`;
  return scope.isFallback ? `(${here} OR (${CURRENT_OFFICE}) IS NULL)` : here;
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

  /** Whether the office may see the complaint (routed or forwarded to it at some point; the same rule as listIds). */
  async isInScope(complaintId: string, scope: DepartmentScope, client: Queryable = this.db): Promise<boolean> {
    const { rows } = await client.query(
      `SELECT 1 FROM complaints c WHERE c.complaint_id = $1 AND ${scopeClause(scope, 2)}`,
      [complaintId, scope.department],
    );
    return rows.length > 0;
  }

  /** Whether the complaint is with the office now (only then may the office decide it). */
  async isCurrentOffice(complaintId: string, scope: DepartmentScope, client: Queryable = this.db): Promise<boolean> {
    const { rows } = await client.query(
      `SELECT 1 FROM complaints c WHERE c.complaint_id = $1 AND ${currentOfficeClause(scope, 2)}`,
      [complaintId, scope.department],
    );
    return rows.length > 0;
  }

  /** The office the complaint is with now, or null before any prediction or review. */
  async currentOffice(complaintId: string, client: Queryable = this.db): Promise<string | null> {
    const { rows } = await client.query<{ office: string | null }>(
      `SELECT ${CURRENT_OFFICE} AS office FROM complaints c WHERE c.complaint_id = $1`, [complaintId],
    );
    return rows[0]?.office ?? null;
  }

  /**
   * Ids ordered by submitted_at_utc DESC, filtered like store.list_complaints, optionally for one office:
   * its pending queue holds the complaints that are with it now; every other status covers all it was involved in.
   */
  async listIds(status: ComplaintStatusFilter, limit: number, scope: DepartmentScope | null = null): Promise<string[]> {
    const conditions: string[] = [];
    if (status === 'pending') conditions.push(PENDING);
    if (status === 'reviewed') conditions.push(`NOT ${PENDING}`);
    if (status === 'referred' || status === 'rejected') conditions.push(`(${LATEST_REVIEW_DECISION}) = '${status}'`);
    const values: unknown[] = [limit];
    if (scope) {
      values.push(scope.department);
      conditions.push(status === 'pending' ? currentOfficeClause(scope, values.length) : scopeClause(scope, values.length));
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await this.db.query<{ complaint_id: string }>(
      `SELECT c.complaint_id FROM complaints c ${where} ORDER BY c.submitted_at_utc DESC, c.complaint_id DESC LIMIT $1`,
      values,
    );
    return rows.map((r) => r.complaint_id);
  }
}
