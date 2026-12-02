/**
 * Shared support for the database tests (npm run test:db).
 *
 * Real PostgreSQL, database DATABASE_TEST_NAME (default complaints_test),
 * which is WIPED and rebuilt by resetTestDatabase(). Two clients: the owner
 * role (runs the migrations, proves the triggers) and the runtime role
 * `complaints` (proves the privileges the backend will have).
 * Connection failures throw with the runner's messages; nothing is skipped.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Client } from 'pg';

import { manifestPath } from '../../src/common/paths';
import configuration, { buildDatabaseUrl } from '../../src/config/configuration';
import { describeMigrationTarget, explainConnectionError, loadBackendEnv, migrationConfig, MigrationConnection } from '../../src/database/migration-config';
import { findDatabaseDir, migrate, seed } from '../../src/database/migrator';

loadBackendEnv();

export const DATABASE_DIR = findDatabaseDir(__dirname);
export const MIGRATIONS_DIR = join(DATABASE_DIR, 'migrations');
export const SEEDS_DIR = join(DATABASE_DIR, 'seeds');

const runtime = configuration().database;
export const TEST_DB = (process.env.DATABASE_TEST_NAME ?? '').trim() || 'complaints_test';
if (!TEST_DB.endsWith('_test')) throw new Error(`refusing to run: test database name "${TEST_DB}" must end in _test`);
if (TEST_DB === runtime.name) throw new Error(`refusing to run: test database "${TEST_DB}" equals DATABASE_NAME`);

/** The deployed artifact hash, read from ml/model/MODEL_MANIFEST.json so the stub ML service matches what /api/ready expects. */
export const ARTIFACT_SHA256: string = (JSON.parse(readFileSync(manifestPath(), 'utf8')) as { artifact: { sha256: string } }).artifact.sha256;
export const FALLBACK_DEPARTMENT = 'Needs Manual Review';

export interface RoutingSnapshot {
  categories: string[];
  departments: Array<{ name: string; contact_email: string; is_fallback: boolean }>;
  routing: Record<string, string>;
  fallback_department: string;
}

export function routingSnapshot(): RoutingSnapshot {
  return JSON.parse(readFileSync(join(SEEDS_DIR, 'routing.snapshot.json'), 'utf8')) as RoutingSnapshot;
}

async function connect(client: Client, target: MigrationConnection): Promise<Client> {
  try {
    await client.connect();
  } catch (error) {
    throw new Error(`${explainConnectionError(error, target)} [${describeMigrationTarget(target)}]`);
  }
  return client;
}

export async function ownerClient(): Promise<Client> {
  const target = migrationConfig({ database: TEST_DB });
  return connect(new Client({ connectionString: target.url }), target);
}

export async function runtimeClient(): Promise<Client> {
  const url = buildDatabaseUrl({ ...runtime, name: TEST_DB });
  const target: MigrationConnection = { host: runtime.host, port: runtime.port, database: TEST_DB, user: runtime.user, url };
  return connect(new Client({ connectionString: url }), target);
}

/** Wipe the test database, re-apply the migrations and the seeds. Owner only. */
export async function resetTestDatabase(owner: Client): Promise<void> {
  const { rows } = await owner.query('SELECT current_database() AS db');
  if (rows[0].db !== TEST_DB) throw new Error(`refusing to wipe "${rows[0].db}": expected ${TEST_DB}`);
  await owner.query('DROP SCHEMA public CASCADE');
  await owner.query('CREATE SCHEMA public');
  await migrate(owner, MIGRATIONS_DIR);
  await seed(owner, SEEDS_DIR);
}

// ------------------------------------------------------------- fixtures
let counter = 0;
const unique = (prefix: string): string => `${prefix}_${Date.now().toString(36)}_${++counter}`;

/** A user without a password; office staff may get an office (a department admin needs one: migration 008). */
export async function insertUser(
  client: Client, role: 'submitter' | 'reviewer' | 'admin' | 'superadmin' | 'department_admin' = 'reviewer', departmentName: string | null = null,
): Promise<string> {
  const { rows } = await client.query(
    'INSERT INTO users (username, display_name, role, department_name) VALUES ($1, $2, $3, $4) RETURNING user_id',
    [unique(role), `Test ${role}`, role, departmentName],
  );
  return String(rows[0].user_id);
}

export async function insertComplaint(client: Client, rawText = 'there is a large pothole on the main road near the bus stop'): Promise<string> {
  const { rows } = await client.query(
    'INSERT INTO complaints (channel, raw_text, structured_json) VALUES ($1, $2, $3) RETURNING complaint_id',
    ['test', rawText, JSON.stringify({ location_type: 'Street' })],
  );
  return String(rows[0].complaint_id);
}

export interface PredictionValues {
  predicted_category: string | null;
  predicted_department: string;
  confidence: number | null;
  confidence_type: string;
  needs_manual_review: boolean;
  review_reason: string | null;
  threshold_used: number | null;
  model_artifact_sha256: string;
  model_input_text: string;
  normalized_text: string;
}

export const ROAD_PREDICTION: PredictionValues = {
  predicted_category: 'Road Infrastructure',
  predicted_department: 'Public Works Department',
  confidence: 0.9959,
  confidence_type: 'calibrated_probability',
  needs_manual_review: false,
  review_reason: null,
  threshold_used: 0.65,
  model_artifact_sha256: ARTIFACT_SHA256,
  model_input_text: 'there is a large pothole on the main road near the bus stop',
  normalized_text: 'there is a large pothole on the main road near the bus stop',
};

export async function insertPrediction(client: Client, complaintId: string, overrides: Partial<PredictionValues> = {}): Promise<string> {
  const p = { ...ROAD_PREDICTION, ...overrides };
  const { rows } = await client.query(
    `INSERT INTO predictions (complaint_id, model_version, model_artifact_sha256, model_name, threshold_used,
        model_input_text, normalized_text, predicted_category, confidence, confidence_type,
        needs_manual_review, review_reason, predicted_department, latency_ms)
     VALUES ($1, 'linear_svm@2026-09-20T22:50:32+00:00', $2, 'linear_svm', $3, $4, $5, $6, $7, $8, $9, $10, $11, 7.3)
     RETURNING prediction_id`,
    [complaintId, p.model_artifact_sha256, p.threshold_used, p.model_input_text, p.normalized_text,
      p.predicted_category, p.confidence, p.confidence_type, p.needs_manual_review, p.review_reason, p.predicted_department],
  );
  return String(rows[0].prediction_id);
}

export interface ReviewValues {
  decision: 'confirmed' | 'corrected' | 'referred';
  final_category: string | null;
  final_department: string;
  category_changed: boolean;
  department_changed: boolean;
  override: boolean;
  correction_note: string | null;
  suggestion_shown: boolean;
  label_quality: string;
  excluded: boolean;
  exclusion_reason: string | null;
}

export const CONFIRMED_ROAD: ReviewValues = {
  decision: 'confirmed',
  final_category: 'Road Infrastructure',
  final_department: 'Public Works Department',
  category_changed: false,
  department_changed: false,
  override: false,
  correction_note: null,
  suggestion_shown: true,
  label_quality: 'single_review',
  excluded: false,
  exclusion_reason: null,
};

export const CORRECTED_TO_WASTE: ReviewValues = {
  ...CONFIRMED_ROAD,
  decision: 'corrected',
  final_category: 'Waste & Sanitation',
  final_department: 'Sanitation Department',
  category_changed: true,
  department_changed: true,
  override: true,
  correction_note: 'garbage, not road',
};

export const REFERRED: ReviewValues = {
  ...CONFIRMED_ROAD,
  decision: 'referred',
  final_category: null,
  final_department: FALLBACK_DEPARTMENT,
  category_changed: true,
  department_changed: true,
  override: true,
};

export async function insertReview(
  client: Client, complaintId: string, predictionId: string, reviewerId: string, overrides: Partial<ReviewValues> = {},
): Promise<string> {
  const r = { ...CONFIRMED_ROAD, ...overrides };
  const { rows } = await client.query(
    `INSERT INTO reviews (complaint_id, prediction_id, decision, final_category, final_department, category_changed,
        department_changed, override, reviewer_id, correction_note, suggestion_shown, label_quality, excluded, exclusion_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING review_id`,
    [complaintId, predictionId, r.decision, r.final_category, r.final_department, r.category_changed, r.department_changed,
      r.override, reviewerId, r.correction_note, r.suggestion_shown, r.label_quality, r.excluded, r.exclusion_reason],
  );
  return String(rows[0].review_id);
}

/** A complaint with a Road Infrastructure prediction and a reviewer; the usual starting point. */
export async function seedCase(client: Client): Promise<{ complaintId: string; predictionId: string; reviewerId: string }> {
  const reviewerId = await insertUser(client, 'reviewer');
  const complaintId = await insertComplaint(client);
  const predictionId = await insertPrediction(client, complaintId);
  return { complaintId, predictionId, reviewerId };
}

/** Asserts that the statement fails and that PostgreSQL's message matches `pattern`. */
export async function expectRejected(client: Client, sql: string, params: unknown[], pattern: RegExp): Promise<void> {
  let message: string | undefined;
  try {
    await client.query(sql, params);
  } catch (error) {
    message = (error as Error).message;
  }
  if (message === undefined) throw new Error(`expected rejection matching ${pattern} but the statement succeeded:\n${sql}`);
  expect(message).toMatch(pattern);
}

export const PERMISSION_DENIED = /permission denied/;
