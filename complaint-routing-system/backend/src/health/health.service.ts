/**
 * Readiness checks. Errors carry no credentials: the database check reports
 * only the error code, the ML check only the client's message.
 */
import { readFileSync } from 'node:fs';

import { Injectable } from '@nestjs/common';

import { manifestPath } from '../common/paths';
import { DatabaseService } from '../database/database.service';
import { MlClient } from '../ml/ml-client';

export interface Readiness {
  status: 'ready' | 'not_ready';
  database: { ok: boolean; error?: string };
  ml_service: {
    ok: boolean;
    model_version?: string;
    model_artifact_sha256?: string;
    threshold_used?: number | null;
    matches_manifest?: boolean;
    error?: string;
  };
}

@Injectable()
export class HealthService {
  constructor(private readonly db: DatabaseService, private readonly ml: MlClient) {}

  /** artifact.sha256 from ml/model/MODEL_MANIFEST.json, read from the file (never copied into code). */
  manifestArtifactSha256(): string {
    const manifest = JSON.parse(readFileSync(manifestPath(), 'utf8')) as { artifact: { sha256: string } };
    return manifest.artifact.sha256;
  }

  async readiness(): Promise<Readiness> {
    const [database, ml_service] = await Promise.all([this.checkDatabase(), this.checkMl()]);
    return { status: database.ok && ml_service.ok ? 'ready' : 'not_ready', database, ml_service };
  }

  private async checkDatabase(): Promise<Readiness['database']> {
    try {
      await this.db.query('SELECT 1');
      return { ok: true };
    } catch (error) {
      const code = (error as { code?: string }).code;
      return { ok: false, error: code ? `database unavailable (code ${code})` : 'database unavailable' };
    }
  }

  private async checkMl(): Promise<Readiness['ml_service']> {
    try {
      const health = await this.ml.health();
      const expected = this.manifestArtifactSha256();
      const matches = health.model_artifact_sha256 === expected;
      const result: Readiness['ml_service'] = {
        ok: health.status === 'ok' && matches,
        model_version: health.model_version,
        model_artifact_sha256: health.model_artifact_sha256,
        threshold_used: health.threshold_used ?? null,
        matches_manifest: matches,
      };
      if (!matches) result.error = 'ML service artifact hash differs from ml/model/MODEL_MANIFEST.json';
      else if (health.status !== 'ok') result.error = `ML service status ${health.status}`;
      return result;
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }
}
