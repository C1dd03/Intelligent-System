/**
 * Runtime database connection (roadmap step 3).
 *
 * One pg.Pool for the whole app, built from configuration().database.url,
 * i.e. the least-privilege runtime role (DATABASE_USER, default `complaints`).
 * It never uses owner credentials and never imports migration-config.ts. The
 * pool connects lazily, so the app starts even when PostgreSQL is down and
 * GET /api/ready reports it.
 */
import { Global, Module } from '@nestjs/common';
import { Pool } from 'pg';

import configuration from '../config/configuration';
import { DatabaseService } from './database.service';
import { PG_POOL } from './tokens';

export { PG_POOL } from './tokens';

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: (): Pool => new Pool({ connectionString: configuration().database.url, max: 5, connectionTimeoutMillis: 5000 }),
    },
    DatabaseService,
  ],
  exports: [PG_POOL, DatabaseService],
})
export class DatabaseModule {}
