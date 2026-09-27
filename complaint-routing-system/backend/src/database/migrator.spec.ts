import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checksum, findDatabaseDir, listMigrations } from './migrator';

describe('checksum', () => {
  it('is identical for CRLF and LF versions of the same content', () => {
    const lf = 'CREATE TABLE t (\n  id int\n);\n';
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(checksum(crlf)).toBe(checksum(lf));
    expect(checksum(lf)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('differs for different content', () => {
    expect(checksum('CREATE TABLE a (id int);')).not.toBe(checksum('CREATE TABLE b (id int);'));
  });
});

describe('listMigrations', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('sorts .sql files ascending and ignores other files', () => {
    writeFileSync(join(dir, '002_second.sql'), 'SELECT 2;');
    writeFileSync(join(dir, '001_first.sql'), 'SELECT 1;');
    writeFileSync(join(dir, 'README.md'), '# notes');
    const files = listMigrations(dir);
    expect(files.map((f) => f.filename)).toEqual(['001_first.sql', '002_second.sql']);
    expect(files[0].sha256).toBe(checksum('SELECT 1;'));
  });

  it('rejects a badly named .sql file', () => {
    writeFileSync(join(dir, 'initial.sql'), 'SELECT 1;');
    expect(() => listMigrations(dir)).toThrow(/"initial\.sql" must match NNN_description\.sql/);
  });

  it('rejects a duplicate numeric prefix', () => {
    writeFileSync(join(dir, '001_a.sql'), 'SELECT 1;');
    writeFileSync(join(dir, '001_b.sql'), 'SELECT 1;');
    expect(() => listMigrations(dir)).toThrow(/duplicate migration number 001/);
  });
});

describe('findDatabaseDir', () => {
  it('locates complaint-routing-system/database from the backend sources', () => {
    expect(findDatabaseDir(__dirname).replace(/\\/g, '/')).toMatch(/complaint-routing-system\/database$/);
  });

  it('throws when no database directory exists above the start', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nodb-'));
    try {
      expect(() => findDatabaseDir(dir)).toThrow(/could not locate complaint-routing-system\/database/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
