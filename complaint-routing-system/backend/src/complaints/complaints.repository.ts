import { Injectable } from '@nestjs/common';

import { DatabaseService, Queryable } from '../database/database.service';
import { ComplaintRow } from './record';

export type ComplaintStatusFilter = 'pending' | 'reviewed' | 'all';

const COLUMNS = 'complaint_id, submitted_at_utc, channel, raw_text, structured_json, pii_flag, created_at_utc';

@Injectable()
export class ComplaintsRepository {
  constructor(private readonly db: DatabaseService) {}

  /** raw_text is stored exactly as received; structured fields are kept beside it, never appended to it. */
  async insert(client: Queryable, input: { rawText: string; channel: string; structured: Record<string, unknown> | null; piiFlag: boolean }): Promise<string> {
    const { rows } = await client.query<{ complaint_id: string }>(
      'INSERT INTO complaints (channel, raw_text, structured_json, pii_flag) VALUES ($1, $2, $3, $4) RETURNING complaint_id',
      [input.channel, input.rawText, input.structured === null ? null : JSON.stringify(input.structured), input.piiFlag],
    );
    return rows[0].complaint_id;
  }

  async findById(complaintId: string, client: Queryable = this.db): Promise<ComplaintRow | null> {
    const { rows } = await client.query<ComplaintRow>(`SELECT ${COLUMNS} FROM complaints WHERE complaint_id = $1`, [complaintId]);
    return rows[0] ?? null;
  }

  async isBlind(complaintId: string, client: Queryable = this.db): Promise<boolean> {
    const { rows } = await client.query('SELECT 1 FROM blind_assignments WHERE complaint_id = $1', [complaintId]);
    return rows.length > 0;
  }

  /** Ids ordered by submitted_at_utc DESC, filtered like store.list_complaints. */
  async listIds(status: ComplaintStatusFilter, limit: number): Promise<string[]> {
    const where =
      status === 'pending' ? 'WHERE NOT EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id)'
      : status === 'reviewed' ? 'WHERE EXISTS (SELECT 1 FROM reviews r WHERE r.complaint_id = c.complaint_id)'
      : '';
    const { rows } = await this.db.query<{ complaint_id: string }>(
      `SELECT c.complaint_id FROM complaints c ${where} ORDER BY c.submitted_at_utc DESC, c.complaint_id DESC LIMIT $1`,
      [limit],
    );
    return rows.map((r) => r.complaint_id);
  }
}
