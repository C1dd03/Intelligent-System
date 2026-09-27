/**
 * Connection settings for the migration/seed runner (roadmap step 2).
 *
 * The runner connects as the OWNER role (`complaints_owner`), which owns the
 * tables and is used only here and by the database tests. The running backend
 * connects as the least-privilege runtime role configured in
 * `../config/configuration.ts`; that file is not touched and `DATABASE_URL`
 * (the runtime role's URL) is never used by the runner.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

import { buildDatabaseUrl } from '../config/configuration';

/** backend/ from both src/database/ and dist/database/. */
export const BACKEND_ROOT = resolve(__dirname, '..', '..');

export const MISSING_PASSWORD_MESSAGE =
  'DATABASE_MIGRATION_PASSWORD is not set; copy backend/.env.example to backend/.env and set it';

export interface MigrationConnection {
  host: string;
  port: number;
  database: string;
  user: string;
  /** Full connection URL; the only place the password appears. */
  url: string;
}

const env = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value !== undefined && value.trim() !== '' ? value.trim() : fallback;
};

/**
 * Loads backend/.env (if present) with Node's built-in parser; existing
 * variables win. Values are assigned to the current `process.env` object:
 * `process.loadEnvFile` writes to Node's own environment, which Jest's
 * per-file copy of `process.env` does not see, so the first database test
 * file of a run would miss every value.
 */
export function loadBackendEnv(envPath: string = resolve(BACKEND_ROOT, '.env')): boolean {
  if (!existsSync(envPath)) return false;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(envPath, 'utf8')))) {
    if (process.env[key] === undefined && value !== undefined) process.env[key] = value;
  }
  return true;
}

export function migrationConfig(options: { database?: string } = {}): MigrationConnection {
  const explicitUrl = env('DATABASE_MIGRATION_URL', '');
  if (explicitUrl) {
    const url = new URL(explicitUrl);
    if (options.database) url.pathname = `/${options.database}`;
    return {
      host: url.hostname,
      port: Number(url.port || '5432'),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
      user: decodeURIComponent(url.username),
      url: url.toString(),
    };
  }
  const password = env('DATABASE_MIGRATION_PASSWORD', '');
  if (!password) throw new Error(MISSING_PASSWORD_MESSAGE);
  const parts = {
    host: env('DATABASE_HOST', 'localhost'),
    port: Number(env('DATABASE_PORT', '5432')),
    user: env('DATABASE_MIGRATION_USER', 'complaints_owner'),
    password,
    name: options.database ?? env('DATABASE_NAME', 'complaints'),
  };
  return { host: parts.host, port: parts.port, database: parts.name, user: parts.user, url: buildDatabaseUrl(parts) };
}

/** `host:port/database (user X)`; never contains the password. */
export function describeMigrationTarget(config: MigrationConnection): string {
  return `${config.host}:${config.port}/${config.database} (user ${config.user})`;
}

interface PgLikeError {
  code?: string;
  message?: string;
  errors?: PgLikeError[];
}

/** Clear, credential-free explanations for the connection failures an operator can fix. */
export function explainConnectionError(error: unknown, target: MigrationConnection): string {
  const err = (error ?? {}) as PgLikeError;
  const codes = [err.code, ...(err.errors ?? []).map((e) => e.code)];
  if (codes.includes('ECONNREFUSED')) {
    return `cannot reach PostgreSQL at ${target.host}:${target.port} — is the postgresql-x64-18 service running?`;
  }
  if (codes.includes('28P01')) {
    return `authentication failed for ${target.user} — has database/local_setup.sql been run, and do the passwords in backend/.env match?`;
  }
  if (codes.includes('3D000')) {
    return `database ${target.database} does not exist — run database/local_setup.sql`;
  }
  return err.message ?? String(error);
}
