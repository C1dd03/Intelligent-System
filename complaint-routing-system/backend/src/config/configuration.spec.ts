import { homedir } from 'node:os';
import { join } from 'node:path';

import { findSystemRoot } from '../common/paths';
import configuration, {
  buildDatabaseUrl, DEFAULT_GEOCODER_URL, DEFAULT_GEOCODER_USER_AGENT, defaultExportsDir, describeConfig,
} from './configuration';

const KEYS = [
  'PORT', 'BACKEND_HOST', 'FRONTEND_ORIGIN', 'ML_SERVICE_URL', 'JWT_SECRET',
  'DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_USER', 'DATABASE_PASSWORD', 'DATABASE_NAME', 'DATABASE_URL',
  'EXPORTS_DIR', 'LOCALAPPDATA', 'GEOCODER_URL', 'GEOCODER_USER_AGENT',
];

describe('configuration (host development defaults)', () => {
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

  it('defaults every service to localhost', () => {
    const config = configuration();
    expect(config.port).toBe(3001);
    expect(config.host).toBe('127.0.0.1');
    expect(config.frontendOrigin).toBe('http://localhost:3000');
    expect(config.mlServiceUrl).toBe('http://localhost:8000');
    expect(config.database).toMatchObject({ host: 'localhost', port: 5432, user: 'complaints', name: 'complaints' });
    expect(config.database.url).toBe('postgres://complaints:@localhost:5432/complaints');
  });

  it('reads the environment and builds the database URL from its parts', () => {
    process.env.PORT = '3005';
    process.env.ML_SERVICE_URL = 'http://127.0.0.1:8100';
    process.env.DATABASE_HOST = 'db.local';
    process.env.DATABASE_PORT = '5433';
    process.env.DATABASE_USER = 'app user';
    process.env.DATABASE_PASSWORD = 'p@ss/word';
    process.env.DATABASE_NAME = 'complaints_dev';
    const config = configuration();
    expect(config.port).toBe(3005);
    expect(config.mlServiceUrl).toBe('http://127.0.0.1:8100');
    expect(config.database.url).toBe('postgres://app%20user:p%40ss%2Fword@db.local:5433/complaints_dev');
    expect(buildDatabaseUrl(config.database)).toBe(config.database.url);
  });

  it('lets DATABASE_URL override the parts', () => {
    process.env.DATABASE_URL = 'postgres://u:p@localhost:5432/other';
    expect(configuration().database.url).toBe('postgres://u:p@localhost:5432/other');
  });

  it('never exposes secrets in the loggable view and has no threshold setting', () => {
    process.env.JWT_SECRET = 'top-secret';
    process.env.DATABASE_PASSWORD = 'db-secret';
    const config = configuration();
    const shown = JSON.stringify(describeConfig(config));
    expect(shown).not.toContain('top-secret');
    expect(shown).not.toContain('db-secret');
    expect(Object.keys(config)).not.toContain('threshold');
  });

  it('U4 writes exports to %LOCALAPPDATA%\\ComplaintRouting\\exports by default, outside the (OneDrive-synced) repository', () => {
    process.env.LOCALAPPDATA = 'C:\\Users\\someone\\AppData\\Local';
    expect(configuration().exportsDir).toBe(join('C:\\Users\\someone\\AppData\\Local', 'ComplaintRouting', 'exports'));
    expect(defaultExportsDir()).toBe(configuration().exportsDir);
    delete process.env.LOCALAPPDATA;
    const fallback = configuration().exportsDir;
    expect(fallback).toBe(join(homedir(), 'AppData', 'Local', 'ComplaintRouting', 'exports'));
    expect(fallback.startsWith(findSystemRoot(__dirname))).toBe(false);
  });

  it('U4 uses EXPORTS_DIR as given when it is set', () => {
    process.env.EXPORTS_DIR = 'D:\\private\\exports';
    expect(configuration().exportsDir).toBe('D:\\private\\exports');
  });

  it('defaults the address lookup to Nominatim with an identifying User-Agent', () => {
    expect(configuration().geocoder).toEqual({ baseUrl: DEFAULT_GEOCODER_URL, userAgent: DEFAULT_GEOCODER_USER_AGENT });
    expect(describeConfig(configuration()).geocoder).toBe(DEFAULT_GEOCODER_URL);
  });

  it('reads GEOCODER_URL (trailing slash dropped) and GEOCODER_USER_AGENT; GEOCODER_URL=off disables lookups', () => {
    process.env.GEOCODER_URL = 'https://geocoder.example.org/';
    process.env.GEOCODER_USER_AGENT = 'complaints/1.0 (ops@example.org)';
    expect(configuration().geocoder).toEqual({ baseUrl: 'https://geocoder.example.org', userAgent: 'complaints/1.0 (ops@example.org)' });
    process.env.GEOCODER_URL = 'OFF';
    expect(configuration().geocoder.baseUrl).toBeNull();
    expect(describeConfig(configuration()).geocoder).toBe('off');
  });
});
