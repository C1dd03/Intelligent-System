/**
 * Versioned export of human-labelled complaints: a port of
 * src/feedback/dataset.py export_dataset (decision H4). Same filters, columns,
 * text hashes, duplicate groups, version ids, criteria and manifest.
 *
 * One transaction per export, serialised by a transaction-level advisory lock
 * so two concurrent exports get consecutive version numbers. The CSV and the
 * manifest are written before the version row, which records the SHA-256 of
 * both (migration 003), and before COMMIT; if anything fails, both files are
 * deleted and the transaction rolls back, so no version exists without its
 * files. A directory that cannot be created or written is a 503 that names no
 * path. Nothing here calls the ML service, trains, evaluates or changes the
 * model.
 */
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Inject, Injectable, Logger } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { ExportStorageUnavailableError } from '../common/errors';
import { DatabaseService } from '../database/database.service';
import { Actor } from '../users/users.repository';
import { CsvValue, structuredField, toCsv } from './csv';
import { duplicateGroups, NEAR_DUPLICATE_JACCARD, textHash } from './duplicates';
import { LabelledRecord, LabelledRecordsRepository, LabelQuality, RECORD_COLUMNS } from './labelled-records.repository';

export const EXPORTS_DIR_PATH = 'EXPORTS_DIR_PATH';

/** pg_advisory_xact_lock key reserved for dataset exports (an arbitrary constant; nothing else uses advisory locks). */
export const EXPORT_LOCK_KEY = '736612006';

export const EXPORT_COLUMNS = [...RECORD_COLUMNS, 'text_hash', 'duplicate_group', 'is_duplicate'] as const;

export const EXPORT_NOTE = 'Labels are human decisions recorded beside, never over, the model\'s prediction. Split any future '
  + 'training by duplicate_group. This export does not train or change anything.';

export interface ExportCriteria {
  min_label_quality: LabelQuality;
  blind_only: boolean;
  decisions: ['confirmed', 'corrected'];
  excluded_records: 'omitted';
  near_duplicate_jaccard: number;
}

export interface ExportManifest {
  version_id: string;
  created_at_utc: string;
  description: string;
  criteria: ExportCriteria;
  file: string;
  sha256: string;
  records: number;
  referred_not_exported: number;
  by_category: Record<string, number>;
  by_decision: Record<string, number>;
  override_rows: number;
  blind_rows: number;
  duplicate_groups: number;
  rows_in_duplicate_groups: number;
  model_versions: string[];
  note: string;
}

export const csvFileName = (versionId: string): string => `labelled_complaints_${versionId}.csv`;
export const manifestFileName = (versionId: string): string => `labelled_complaints_${versionId}.manifest.json`;

/** The reference's created_at_utc format: isoformat(timespec="seconds") in UTC, e.g. 2026-10-10T01:02:03+00:00. */
export const isoSeconds = (date: Date): string => `${date.toISOString().slice(0, 19)}+00:00`;

/** Python Counter(...) as a dict: keys in order of first appearance. */
function count(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

export const sha256Hex = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const logger = new Logger('datasets');

/** A file-system failure on the export directory becomes a 503 without the path; the error code is logged. */
async function storage<T>(operation: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    logger.error(`export directory ${operation} failed (code ${(error as { code?: string }).code ?? 'unknown'})`);
    throw new ExportStorageUnavailableError();
  }
}

@Injectable()
export class ExportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly records: LabelledRecordsRepository,
    private readonly audit: AuditService,
    @Inject(EXPORTS_DIR_PATH) private readonly exportsDir: string,
  ) {}

  async exportDataset(
    input: { description: string; minLabelQuality: LabelQuality; blindOnly: boolean }, actor: Actor,
  ): Promise<ExportManifest> {
    await storage('creation', () => mkdir(this.exportsDir, { recursive: true }));
    const written: string[] = [];
    try {
      return await this.db.withTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [EXPORT_LOCK_KEY]);
        const next = await client.query<{ n: number; now: Date }>(
          'SELECT (COALESCE(MAX(version_number), 0) + 1)::int AS n, now() AS now FROM dataset_versions',
        );
        const number = next.rows[0].n;
        const createdAt = next.rows[0].now;
        const versionId = `v${String(number).padStart(3, '0')}`;

        const all = await this.records.labelledRecords({ minLabelQuality: input.minLabelQuality, blindOnly: input.blindOnly }, client);
        const labelled = all.filter((r) => (r.decision === 'confirmed' || r.decision === 'corrected') && r.final_category);
        const referred = all.filter((r) => r.decision === 'referred');

        const hashes = labelled.map((r) => textHash(r.normalized_text));
        const groups = duplicateGroups(labelled.map((r) => r.normalized_text));
        const groupSizes = count(groups);
        const rows = labelled.map((r, i) => ({
          ...(r as unknown as Record<string, CsvValue>),
          structured: structuredField(r.structured),
          text_hash: hashes[i],
          duplicate_group: groups[i],
          is_duplicate: groupSizes[groups[i]] > 1,
        }));

        const csv = Buffer.from(toCsv(EXPORT_COLUMNS, rows), 'utf8');
        const csvPath = join(this.exportsDir, csvFileName(versionId));
        written.push(csvPath);
        await storage('write', () => writeFile(csvPath, csv));
        const sha256 = sha256Hex(csv);

        const criteria: ExportCriteria = {
          min_label_quality: input.minLabelQuality, blind_only: input.blindOnly, decisions: ['confirmed', 'corrected'],
          excluded_records: 'omitted', near_duplicate_jaccard: NEAR_DUPLICATE_JACCARD,
        };
        const distinctGroups = Object.keys(groupSizes).length;

        const manifest = buildManifest(versionId, createdAt, input.description, criteria, csvPath, sha256, labelled, referred.length, groups, groupSizes);
        const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
        const manifestPath = join(this.exportsDir, manifestFileName(versionId));
        written.push(manifestPath);
        await storage('write', () => writeFile(manifestPath, manifestBytes));

        await client.query(
          `INSERT INTO dataset_versions (version_id, version_number, created_at_utc, description, criteria_json,
              record_count, duplicate_groups, file_path, sha256, manifest_sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [versionId, number, createdAt, input.description, JSON.stringify(criteria), labelled.length, distinctGroups, csvPath, sha256,
            sha256Hex(manifestBytes)],
        );
        if (labelled.length) {
          await client.query(
            `INSERT INTO dataset_members (version_id, complaint_id, review_id, final_category, text_hash, duplicate_group)
             SELECT $1, * FROM unnest($2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::text[])`,
            [versionId, labelled.map((r) => r.complaint_id), labelled.map((r) => r.review_id),
              labelled.map((r) => r.final_category), hashes, groups],
          );
        }
        await this.audit.record(client, {
          actorUserId: actor.user_id, action: 'dataset.exported', entityType: 'dataset_version', entityId: versionId,
          details: { record_count: labelled.length, duplicate_groups: distinctGroups, sha256 },
        });
        return manifest;
      });
    } catch (error) {
      await Promise.all(written.map((path) => rm(path, { force: true })));
      throw error;
    }
  }
}

function buildManifest(
  versionId: string, createdAt: Date, description: string, criteria: ExportCriteria, file: string, sha256: string,
  labelled: LabelledRecord[], referredCount: number, groups: string[], groupSizes: Record<string, number>,
): ExportManifest {
  return {
    version_id: versionId,
    created_at_utc: isoSeconds(createdAt),
    description,
    criteria,
    file,
    sha256,
    records: labelled.length,
    referred_not_exported: referredCount,
    by_category: count(labelled.map((r) => r.final_category as string)),
    by_decision: count(labelled.map((r) => r.decision)),
    override_rows: labelled.filter((r) => r.override).length,
    blind_rows: labelled.filter((r) => !r.suggestion_shown).length,
    duplicate_groups: Object.keys(groupSizes).length,
    rows_in_duplicate_groups: groups.filter((g) => groupSizes[g] > 1).length,
    model_versions: [...new Set(labelled.map((r) => r.model_version))].sort(),
    note: EXPORT_NOTE,
  };
}
