/**
 * Builds the real Nest application for the HTTP tests with five overrides:
 * the pool points at the test database as the RUNTIME role, the ML base URL
 * points at the stub ML server, AUTH_SECRET is a fixed test secret, dataset
 * exports go to a fresh temporary directory (never the repository), and
 * address lookups are off or go to a test's own stub (never the public
 * service). DATABASE_NAME is never mutated.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client, Pool } from 'pg';
import request from 'supertest';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { hashPassword } from '../../src/auth/password';
import { AUTH_SECRET, TokenService } from '../../src/auth/token.service';
import configuration, { buildDatabaseUrl } from '../../src/config/configuration';
import { PG_POOL } from '../../src/database/database.module';
import { EXPORTS_DIR_PATH } from '../../src/datasets/export.service';
import { GEOCODER_SETTINGS, GeocoderSettings } from '../../src/geocoding/geocoding.service';
import { ML_BASE_URL, MlClient } from '../../src/ml/ml-client';
import { ActorRole } from '../../src/users/users.repository';
import { TEST_DB } from '../database/support';

export const TEST_SECRET = 'http-test-secret-with-at-least-32-characters-0123456789';

export interface TestApp {
  app: INestApplication;
  http: ReturnType<typeof request>;
  pool: Pool;
  mlClient: MlClient;
  tokens: TokenService;
  /** where this app writes dataset exports (a per-app temporary directory unless given) */
  exportsDir: string;
  /** `Bearer <token>` for an existing user id (the guard re-reads the user, so the row must exist). */
  bearer(userId: string, ttlSeconds?: number): string;
  close(): Promise<void>;
}

/** The runtime role's URL, with the database replaced by the test database. */
export const runtimeTestUrl = (): string => buildDatabaseUrl({ ...configuration().database, name: TEST_DB });

/** Address lookups are off unless a test points them at its own stub (never the public service). */
export const GEOCODER_OFF: GeocoderSettings = { baseUrl: null, userAgent: 'complaint-routing-system/test' };

export async function createTestApp(
  mlBaseUrl: string, givenExportsDir?: string, geocoder: GeocoderSettings = GEOCODER_OFF,
): Promise<TestApp> {
  // a directory this harness creates is removed again by close(); a given one is the caller's
  const exportsDir = givenExportsDir ?? mkdtempSync(join(tmpdir(), 'crs-exports-'));
  const pool = new Pool({ connectionString: runtimeTestUrl(), max: 3 });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PG_POOL).useValue(pool)
    .overrideProvider(ML_BASE_URL).useValue(mlBaseUrl)
    .overrideProvider(AUTH_SECRET).useValue(TEST_SECRET)
    .overrideProvider(EXPORTS_DIR_PATH).useValue(exportsDir)
    .overrideProvider(GEOCODER_SETTINGS).useValue(geocoder)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  const tokens = app.get(TokenService);
  return {
    app,
    http: request(app.getHttpServer()),
    pool,
    mlClient: app.get(MlClient),
    tokens,
    exportsDir,
    bearer: (userId, ttlSeconds) => `Bearer ${tokens.sign(userId, ttlSeconds).access_token}`,
    close: async () => {
      await app.close();                                 // DatabaseService.onModuleDestroy ends the pool
      if (!givenExportsDir) rmSync(exportsDir, { recursive: true, force: true });
    },
  };
}

export interface LoginUser {
  user_id: string;
  username: string;
  password: string;
  role: ActorRole;
}

let counter = 0;

/** A user with a known password, inserted through the runtime client; office staff may get an office (a department admin needs one). */
export async function createLoginUser(
  client: Client, role: ActorRole, password = 'correct horse battery staple', departmentName: string | null = null,
): Promise<LoginUser> {
  const username = `${role}_${Date.now().toString(36)}_${++counter}`;
  const { rows } = await client.query(
    'INSERT INTO users (username, display_name, role, password_hash, department_name) VALUES ($1, $2, $3, $4, $5) RETURNING user_id',
    [username, `Test ${role}`, role, await hashPassword(password), departmentName],
  );
  return { user_id: String(rows[0].user_id), username, password, role };
}
