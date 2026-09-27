/**
 * Builds the real Nest application for the HTTP tests with two overrides:
 * the pool points at the test database as the RUNTIME role, and the ML base
 * URL points at the stub ML server. DATABASE_NAME is never mutated.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import configuration, { buildDatabaseUrl } from '../../src/config/configuration';
import { PG_POOL } from '../../src/database/database.module';
import { ML_BASE_URL, MlClient } from '../../src/ml/ml-client';
import { TEST_DB } from '../database/support';

export interface TestApp {
  app: INestApplication;
  http: ReturnType<typeof request>;
  pool: Pool;
  mlClient: MlClient;
  close(): Promise<void>;
}

/** The runtime role's URL, with the database replaced by the test database. */
export const runtimeTestUrl = (): string => buildDatabaseUrl({ ...configuration().database, name: TEST_DB });

export async function createTestApp(mlBaseUrl: string): Promise<TestApp> {
  const pool = new Pool({ connectionString: runtimeTestUrl(), max: 3 });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PG_POOL).useValue(pool)
    .overrideProvider(ML_BASE_URL).useValue(mlBaseUrl)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return {
    app,
    http: request(app.getHttpServer()),
    pool,
    mlClient: app.get(MlClient),
    close: async () => { await app.close(); },   // DatabaseService.onModuleDestroy ends the pool
  };
}
