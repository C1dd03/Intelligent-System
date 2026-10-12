/**
 * Recorded dataset versions and their files. Both files are served only when
 * they still hash to the SHA-256 stored at export time (the CSV since step 6,
 * the manifest since migration 003). A failed check is answered with 409 and
 * recorded as `dataset.integrity_failed` (which file, missing / modified /
 * unverifiable; never a path). `file_path` is never part of an API response.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ConflictError, NotFoundError } from '../common/errors';
import { DatabaseService } from '../database/database.service';
import { Actor } from '../users/users.repository';
import { csvFileName, ExportCriteria, ExportManifest, isoSeconds, manifestFileName, sha256Hex } from './export.service';

export interface DatasetVersionView {
  version_id: string;
  version_number: number;
  created_at_utc: string;
  description: string | null;
  criteria: ExportCriteria;
  record_count: number;
  duplicate_groups: number;
  sha256: string;
}

interface VersionRow {
  version_id: string;
  version_number: number;
  created_at_utc: Date;
  description: string | null;
  criteria_json: ExportCriteria;
  record_count: number;
  duplicate_groups: number;
  file_path: string;
  sha256: string;
  manifest_sha256: string | null;
}

const VERSION_ID = /^v\d{3,}$/;
export const FILE_CHANGED = 'export file is missing or was modified';

type IntegrityFailure = 'missing' | 'modified' | 'unverifiable';

@Injectable()
export class DatasetsService {
  constructor(private readonly db: DatabaseService, private readonly audit: AuditService) {}

  /** Newest first. */
  async list(): Promise<DatasetVersionView[]> {
    const { rows } = await this.db.query<VersionRow>('SELECT * FROM dataset_versions ORDER BY version_number DESC');
    return rows.map(view);
  }

  /** The CSV bytes, after checking them against the stored SHA-256. */
  async file(versionId: string, actor: Actor): Promise<{ fileName: string; content: Buffer }> {
    const row = await this.find(versionId);
    const content = await this.verified(row, 'csv', row.file_path, row.sha256, actor);
    return { fileName: csvFileName(row.version_id), content };
  }

  /** The manifest written beside the CSV, after checking it against its stored SHA-256. */
  async manifest(versionId: string, actor: Actor): Promise<ExportManifest> {
    const row = await this.find(versionId);
    const path = join(dirname(row.file_path), manifestFileName(row.version_id));
    const content = await this.verified(row, 'manifest', path, row.manifest_sha256, actor);
    return JSON.parse(content.toString('utf8')) as ExportManifest;
  }

  private async verified(row: VersionRow, file: 'csv' | 'manifest', path: string, expected: string | null, actor: Actor): Promise<Buffer> {
    let content: Buffer;
    try {
      content = await readFile(path);
    } catch {
      return this.reject(row, file, 'missing', actor);
    }
    if (expected === null) return this.reject(row, file, 'unverifiable', actor);   // exported before migration 003
    if (sha256Hex(content) !== expected) return this.reject(row, file, 'modified', actor);
    return content;
  }

  private async reject(row: VersionRow, file: 'csv' | 'manifest', reason: IntegrityFailure, actor: Actor): Promise<never> {
    await this.audit.record(this.db, {
      actorUserId: actor.user_id, action: 'dataset.integrity_failed', entityType: 'dataset_version', entityId: row.version_id,
      details: { file, reason },
    });
    throw new ConflictError(FILE_CHANGED);
  }

  private async find(versionId: string): Promise<VersionRow> {
    if (!VERSION_ID.test(versionId)) throw new NotFoundError('unknown dataset version');
    const { rows } = await this.db.query<VersionRow>('SELECT * FROM dataset_versions WHERE version_id = $1', [versionId]);
    if (!rows[0]) throw new NotFoundError('unknown dataset version');
    return rows[0];
  }
}

function view(row: VersionRow): DatasetVersionView {
  return {
    version_id: row.version_id,
    version_number: row.version_number,
    created_at_utc: isoSeconds(row.created_at_utc),
    description: row.description,
    criteria: row.criteria_json,
    record_count: row.record_count,
    duplicate_groups: row.duplicate_groups,
    sha256: row.sha256,
  };
}
