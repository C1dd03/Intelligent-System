/**
 * Plain-SQL migration and seed runner (ADR 0003).
 *
 * Migrations are `NNN_description.sql` files in complaint-routing-system/
 * database/migrations/, applied in ascending order, each in its own
 * transaction, and recorded in `schema_migrations` with a SHA-256 checksum.
 * An applied file whose content changed, or that disappeared, is a problem
 * that stops every further action: fix the history, never the applied file.
 *
 * Seeds (categories, departments, routing; generated from src/routing.py) run
 * in one transaction after all migrations are applied, and are idempotent.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
}

export interface MigrationFile {
  filename: string;
  path: string;
  sha256: string;
}

export interface AppliedMigration {
  filename: string;
  sha256: string;
  applied_at_utc: Date;
}

export interface VerifyResult {
  applied: AppliedMigration[];
  pending: MigrationFile[];
  problems: string[];
}

export const MIGRATION_NAME = /^\d{3}_[a-z0-9_]+\.sql$/;
export const SEED_FILES = ['categories.sql', 'departments.sql', 'routing.sql'] as const;

/** SHA-256 of the content with CRLF normalised to LF, so both checkouts agree. */
export function checksum(content: string): string {
  return createHash('sha256').update(content.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

/** Walk up from `start` until a directory containing database/migrations is found. */
export function findDatabaseDir(start: string = __dirname): string {
  let current = resolve(start);
  for (;;) {
    const candidate = join(current, 'database');
    if (existsSync(join(candidate, 'migrations'))) return candidate;
    const parent = dirname(current);
    if (parent === current) {
      throw new Error(`could not locate complaint-routing-system/database (walked up from ${start})`);
    }
    current = parent;
  }
}

export function listMigrations(dir: string): MigrationFile[] {
  const files = readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.sql'));
  const seen = new Map<string, string>();
  for (const name of files) {
    if (!MIGRATION_NAME.test(name)) {
      throw new Error(`migration file name "${name}" must match NNN_description.sql (lowercase, digits, underscores)`);
    }
    const prefix = name.slice(0, 3);
    const other = seen.get(prefix);
    if (other) throw new Error(`duplicate migration number ${prefix}: "${other}" and "${name}"`);
    seen.set(prefix, name);
  }
  return files
    .sort()
    .map((filename) => {
      const path = join(dir, filename);
      return { filename, path, sha256: checksum(readFileSync(path, 'utf8')) };
    });
}

async function ensureLedger(client: Queryable): Promise<void> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       filename       text        PRIMARY KEY,
       sha256         text        NOT NULL,
       applied_at_utc timestamptz NOT NULL DEFAULT now()
     )`,
  );
}

export async function verify(client: Queryable, dir: string): Promise<VerifyResult> {
  await ensureLedger(client);
  const onDisk = listMigrations(dir);
  const { rows } = await client.query('SELECT filename, sha256, applied_at_utc FROM schema_migrations ORDER BY filename');
  const applied = rows.map((r) => ({
    filename: String(r.filename),
    sha256: String(r.sha256),
    applied_at_utc: r.applied_at_utc as Date,
  }));
  const byName = new Map(onDisk.map((f) => [f.filename, f]));
  const problems: string[] = [];
  for (const a of applied) {
    const file = byName.get(a.filename);
    if (!file) problems.push(`${a.filename}: applied but missing from ${dir}`);
    else if (file.sha256 !== a.sha256) {
      problems.push(`${a.filename}: content changed after it was applied (recorded ${a.sha256}, on disk ${file.sha256})`);
    }
  }
  const appliedNames = new Set(applied.map((a) => a.filename));
  const pending = onDisk.filter((f) => !appliedNames.has(f.filename));
  return { applied, pending, problems };
}

interface PgError {
  message?: string;
  position?: string;
}

export async function migrate(client: Queryable, dir: string): Promise<string[]> {
  const state = await verify(client, dir);
  if (state.problems.length) {
    throw new Error(`refusing to migrate; applied migrations differ from disk:\n  ${state.problems.join('\n  ')}`);
  }
  const done: string[] = [];
  for (const file of state.pending) {
    await client.query('BEGIN');
    try {
      await client.query(readFileSync(file.path, 'utf8'));
      await client.query('INSERT INTO schema_migrations (filename, sha256) VALUES ($1, $2)', [file.filename, file.sha256]);
      await client.query('COMMIT');
      done.push(file.filename);
    } catch (error) {
      await client.query('ROLLBACK');
      const err = (error ?? {}) as PgError;
      const position = err.position ? ` (at character ${err.position})` : '';
      throw new Error(`migration ${file.filename} failed and was rolled back: ${err.message ?? String(error)}${position}`);
    }
  }
  return done;
}

export interface SeedCounts {
  categories: number;
  departments: number;
  category_routing: number;
}

export async function seed(client: Queryable, seedsDir: string): Promise<SeedCounts> {
  const state = await verify(client, resolve(seedsDir, '..', 'migrations'));
  if (state.problems.length || state.pending.length) {
    const why = state.problems.length ? state.problems.join('; ') : `pending: ${state.pending.map((p) => p.filename).join(', ')}`;
    throw new Error(`refusing to seed; run npm run db:migrate first (${why})`);
  }
  await client.query('BEGIN');
  try {
    for (const name of SEED_FILES) {
      await client.query(readFileSync(join(seedsDir, name), 'utf8'));
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw new Error(`seeding failed and was rolled back: ${(error as PgError).message ?? String(error)}`);
  }
  const count = async (table: string): Promise<number> => {
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
    return Number(rows[0].n);
  };
  return { categories: await count('categories'), departments: await count('departments'), category_routing: await count('category_routing') };
}
