/**
 * Command line of the migration/seed runner.
 *
 *   npm run db:migrate   apply pending migrations (each in its own transaction)
 *   npm run db:seed      load categories, departments, routing (idempotent)
 *   npm run db:status    show applied / pending migrations; exit 1 on problems
 *
 * Connects as the owner role from backend/.env (DATABASE_MIGRATION_*). Prints
 * the target as host:port/database (user), never a URL or a password.
 */
import { join } from 'node:path';

import { Client } from 'pg';

import { describeMigrationTarget, explainConnectionError, loadBackendEnv, migrationConfig, MigrationConnection } from './migration-config';
import { findDatabaseDir, migrate, seed, verify } from './migrator';

const USAGE = 'usage: ts-node src/database/cli.ts <migrate|seed|status>';

async function main(argv: string[]): Promise<number> {
  loadBackendEnv();
  const command = argv[0];
  if (!command || !['migrate', 'seed', 'status'].includes(command)) {
    console.error(USAGE);
    return 1;
  }

  let config: MigrationConnection;
  let databaseDir: string;
  try {
    config = migrationConfig();
    databaseDir = findDatabaseDir();
  } catch (error) {
    console.error((error as Error).message ?? String(error));
    return 1;
  }
  console.log(`target: ${describeMigrationTarget(config)}`);
  const migrationsDir = join(databaseDir, 'migrations');
  const client = new Client({ connectionString: config.url });

  try {
    try {
      await client.connect();
    } catch (error) {
      console.error(explainConnectionError(error, config));
      return 1;
    }

    if (command === 'migrate') {
      const applied = await migrate(client, migrationsDir);
      console.log(applied.length ? `applied: ${applied.join(', ')}` : 'nothing to apply; schema is up to date');
      return 0;
    }
    if (command === 'seed') {
      const counts = await seed(client, join(databaseDir, 'seeds'));
      console.log(`seeded: ${counts.categories} categories, ${counts.departments} departments, ${counts.category_routing} routing rows`);
      return 0;
    }
    const state = await verify(client, migrationsDir);
    for (const a of state.applied) console.log(`applied  ${a.filename}  ${a.applied_at_utc.toISOString()}`);
    for (const p of state.pending) console.log(`pending  ${p.filename}`);
    if (!state.applied.length && !state.pending.length) console.log('no migrations found');
    for (const problem of state.problems) console.error(`PROBLEM  ${problem}`);
    return state.problems.length ? 1 : 0;
  } catch (error) {
    console.error((error as Error).message ?? String(error));
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

void main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
