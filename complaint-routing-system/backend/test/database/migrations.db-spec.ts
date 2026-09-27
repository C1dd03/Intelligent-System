import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Client } from 'pg';

import { listMigrations, migrate, seed, verify } from '../../src/database/migrator';
import { MIGRATIONS_DIR, ownerClient, resetTestDatabase, SEEDS_DIR } from './support';

const TABLES = [
  'users', 'categories', 'departments', 'category_routing', 'complaints', 'predictions', 'reviews',
  'blind_assignments', 'dataset_versions', 'dataset_members', 'audit_log',
];
const TRIGGERS = [
  'predictions_no_update', 'predictions_no_delete', 'predictions_no_truncate',
  'reviews_decision_immutable', 'reviews_no_delete', 'reviews_no_truncate',
  'audit_log_no_update', 'audit_log_no_delete', 'audit_log_no_truncate',
];

describe('migrations', () => {
  let owner: Client;

  beforeAll(async () => {
    owner = await ownerClient();
    await resetTestDatabase(owner);
  });

  afterAll(async () => {
    await owner.end();
  });

  it('M1: a fresh migrate creates the 11 tables, the ledger and every trigger; a second migrate applies nothing', async () => {
    const { rows } = await owner.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
    );
    const tables = rows.map((r) => String(r.table_name));
    expect(tables.sort()).toEqual([...TABLES, 'schema_migrations'].sort());

    const triggers = await owner.query(
      'SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname',
    );
    expect(triggers.rows.map((r) => String(r.tgname)).sort()).toEqual([...TRIGGERS].sort());

    const state = await verify(owner, MIGRATIONS_DIR);
    expect(state.applied.map((a) => a.filename)).toEqual(listMigrations(MIGRATIONS_DIR).map((f) => f.filename));
    expect(state.pending).toEqual([]);
    expect(state.problems).toEqual([]);

    await expect(migrate(owner, MIGRATIONS_DIR)).resolves.toEqual([]);
  });

  it('M2: a changed checksum of an applied file is reported by name and nothing is applied', async () => {
    const [file] = listMigrations(MIGRATIONS_DIR);
    await owner.query("UPDATE schema_migrations SET sha256 = repeat('0', 64) WHERE filename = $1", [file.filename]);
    try {
      const state = await verify(owner, MIGRATIONS_DIR);
      expect(state.problems).toHaveLength(1);
      expect(state.problems[0]).toContain('001_initial_schema.sql');
      await expect(migrate(owner, MIGRATIONS_DIR)).rejects.toThrow(/001_initial_schema\.sql/);
      await expect(seed(owner, SEEDS_DIR)).rejects.toThrow(/001_initial_schema\.sql/);
      const ledger = await owner.query('SELECT filename FROM schema_migrations');
      expect(ledger.rows).toHaveLength(listMigrations(MIGRATIONS_DIR).length);
    } finally {
      await owner.query('UPDATE schema_migrations SET sha256 = $2 WHERE filename = $1', [file.filename, file.sha256]);
    }
    expect((await verify(owner, MIGRATIONS_DIR)).problems).toEqual([]);
  });

  it('M3: a broken later migration fails by name, is not recorded, and leaves no objects behind', async () => {
    await resetTestDatabase(owner);
    const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
    try {
      // every real migration (so the ledger has no problems) plus a broken one numbered after them
      const real = listMigrations(MIGRATIONS_DIR);
      for (const file of real) copyFileSync(file.path, join(dir, file.filename));
      const broken = `${String(real.length + 1).padStart(3, '0')}_broken.sql`;
      writeFileSync(
        join(dir, broken),
        'CREATE TABLE broken_marker (id int);\nCREATE TABLE definitely_broken (id int REFERENCES no_such_table(id));\n',
      );
      await expect(migrate(owner, dir)).rejects.toThrow(new RegExp(broken.replace('.', '\\.')));
      const ledger = await owner.query('SELECT filename FROM schema_migrations ORDER BY filename');
      expect(ledger.rows.map((r) => r.filename)).toEqual(real.map((f) => f.filename));
      const leftovers = await owner.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('broken_marker', 'definitely_broken')",
      );
      expect(leftovers.rows).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
