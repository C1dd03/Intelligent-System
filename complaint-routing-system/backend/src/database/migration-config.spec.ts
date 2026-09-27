import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describeMigrationTarget, explainConnectionError, loadBackendEnv, migrationConfig, MISSING_PASSWORD_MESSAGE } from './migration-config';

const KEYS = [
  'DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_NAME', 'DATABASE_URL',
  'DATABASE_MIGRATION_USER', 'DATABASE_MIGRATION_PASSWORD', 'DATABASE_MIGRATION_URL',
];

describe('migrationConfig (owner role for the runner)', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('defaults the user to complaints_owner and localhost:5432/complaints', () => {
    process.env.DATABASE_MIGRATION_PASSWORD = 'owner-secret';
    const config = migrationConfig();
    expect(config).toMatchObject({ host: 'localhost', port: 5432, database: 'complaints', user: 'complaints_owner' });
    expect(config.url).toBe('postgres://complaints_owner:owner-secret@localhost:5432/complaints');
  });

  it('throws the documented message when no password is set', () => {
    expect(() => migrationConfig()).toThrow(MISSING_PASSWORD_MESSAGE);
  });

  it('lets options.database replace the database name (test database)', () => {
    process.env.DATABASE_MIGRATION_PASSWORD = 'owner-secret';
    const config = migrationConfig({ database: 'complaints_test' });
    expect(config.database).toBe('complaints_test');
    expect(config.url).toBe('postgres://complaints_owner:owner-secret@localhost:5432/complaints_test');
  });

  it('DATABASE_MIGRATION_URL overrides the parts and DATABASE_URL is ignored', () => {
    process.env.DATABASE_URL = 'postgres://complaints:runtime-secret@runtime-host:5433/runtime_db';
    process.env.DATABASE_MIGRATION_URL = 'postgres://owner:url-secret@db.local:5444/complaints';
    process.env.DATABASE_MIGRATION_PASSWORD = 'ignored-when-url-set';
    const config = migrationConfig({ database: 'complaints_test' });
    expect(config).toMatchObject({ host: 'db.local', port: 5444, database: 'complaints_test', user: 'owner' });
    expect(config.url).toBe('postgres://owner:url-secret@db.local:5444/complaints_test');
    expect(config.url).not.toContain('runtime');
  });

  it('describeMigrationTarget never contains the password', () => {
    process.env.DATABASE_MIGRATION_PASSWORD = 'owner-secret';
    const shown = describeMigrationTarget(migrationConfig());
    expect(shown).toBe('localhost:5432/complaints (user complaints_owner)');
    expect(shown).not.toContain('owner-secret');
  });

  it('explains connection failures without credentials', () => {
    process.env.DATABASE_MIGRATION_PASSWORD = 'owner-secret';
    const target = migrationConfig();
    expect(explainConnectionError({ code: 'ECONNREFUSED' }, target)).toMatch(/cannot reach PostgreSQL at localhost:5432/);
    expect(explainConnectionError({ errors: [{ code: 'ECONNREFUSED' }] }, target)).toMatch(/postgresql-x64-18 service/);
    expect(explainConnectionError({ code: '28P01' }, target)).toMatch(/authentication failed for complaints_owner/);
    expect(explainConnectionError({ code: '3D000' }, target)).toMatch(/database complaints does not exist/);
    for (const code of ['ECONNREFUSED', '28P01', '3D000']) {
      expect(explainConnectionError({ code }, target)).not.toContain('owner-secret');
    }
  });
});

describe('loadBackendEnv', () => {
  it('sets missing variables on the process.env this code sees and keeps existing ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'backend-env-'));
    const file = join(dir, '.env');
    writeFileSync(file, 'LOAD_ENV_TEST_NEW=from-file\nLOAD_ENV_TEST_KEEP=from-file\n');
    process.env.LOAD_ENV_TEST_KEEP = 'from-shell';
    try {
      expect(loadBackendEnv(file)).toBe(true);
      expect(process.env.LOAD_ENV_TEST_NEW).toBe('from-file');
      expect(process.env.LOAD_ENV_TEST_KEEP).toBe('from-shell');
    } finally {
      delete process.env.LOAD_ENV_TEST_NEW;
      delete process.env.LOAD_ENV_TEST_KEEP;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns false when the file does not exist', () => {
    expect(loadBackendEnv(join(tmpdir(), 'no-such-dir', '.env'))).toBe(false);
  });
});
