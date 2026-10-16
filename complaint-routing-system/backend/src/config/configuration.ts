/**
 * Environment configuration for running directly on the host.
 *
 * Every service address and database setting comes from the environment
 * (backend/.env, template in backend/.env.example); the only values in this
 * file are localhost development defaults. The confidence threshold is NOT a
 * backend setting: the ML service reports it from the model metadata.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  name: string;
  /** Connection URL; DATABASE_URL when set, otherwise built from the parts above. */
  url: string;
}

export interface AppConfig {
  /** Backend listen port (default 3001; the frontend calls http://localhost:3001/api). */
  port: number;
  /** Backend bind address (default 127.0.0.1: reachable from this machine only). */
  host: string;
  /** Browser origin allowed by CORS (the Nuxt dev server). */
  frontendOrigin: string;
  /** Internal Python ML service; the backend is its only client. */
  mlServiceUrl: string;
  jwtSecret: string;
  database: DatabaseConfig;
  /**
   * Where dataset exports (CSV + manifest) are written: EXPORTS_DIR, default
   * %LOCALAPPDATA%\ComplaintRouting\exports (defaultExportsDir). Exports contain
   * raw complaint text, so the default is per user, local and outside the
   * OneDrive-synced repository.
   */
  exportsDir: string;
  /**
   * Address lookup for the complaint map (geocoding/): GEOCODER_URL, default
   * OpenStreetMap Nominatim, `off` disables lookups; GEOCODER_USER_AGENT
   * identifies this application to the service (its policy requires it; put a
   * contact address in it).
   */
  geocoder: { baseUrl: string | null; userAgent: string };
}

export const DEFAULT_GEOCODER_URL = 'https://nominatim.openstreetmap.org';
export const DEFAULT_GEOCODER_USER_AGENT = 'complaint-routing-system/0.1 (development; set GEOCODER_USER_AGENT with a contact address)';

const env = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value !== undefined && value.trim() !== '' ? value.trim() : fallback;
};

export function buildDatabaseUrl(db: Omit<DatabaseConfig, 'url'>): string {
  const user = encodeURIComponent(db.user);
  const password = encodeURIComponent(db.password);
  return `postgres://${user}:${password}@${db.host}:${db.port}/${db.name}`;
}

/**
 * %LOCALAPPDATA%\ComplaintRouting\exports for the current Windows user: local
 * application data (not roaming, not synced by OneDrive), readable only by
 * that user, SYSTEM and Administrators. Falls back to
 * <home>\AppData\Local\... when LOCALAPPDATA is not set.
 */
export function defaultExportsDir(): string {
  const localAppData = env('LOCALAPPDATA', '') || join(homedir(), 'AppData', 'Local');
  return join(localAppData, 'ComplaintRouting', 'exports');
}

export default function configuration(): AppConfig {
  const database = {
    host: env('DATABASE_HOST', 'localhost'),
    port: Number(env('DATABASE_PORT', '5432')),
    user: env('DATABASE_USER', 'complaints'),
    password: env('DATABASE_PASSWORD', ''),
    name: env('DATABASE_NAME', 'complaints'),
  };
  return {
    port: Number(env('PORT', '3001')),
    host: env('BACKEND_HOST', '127.0.0.1'),
    frontendOrigin: env('FRONTEND_ORIGIN', 'http://localhost:3000'),
    mlServiceUrl: env('ML_SERVICE_URL', 'http://localhost:8000'),
    jwtSecret: env('JWT_SECRET', ''),
    database: { ...database, url: env('DATABASE_URL', buildDatabaseUrl(database)) },
    exportsDir: env('EXPORTS_DIR', '') || defaultExportsDir(),
    geocoder: {
      baseUrl: env('GEOCODER_URL', DEFAULT_GEOCODER_URL).toLowerCase() === 'off' ? null : env('GEOCODER_URL', DEFAULT_GEOCODER_URL).replace(/\/+$/, ''),
      userAgent: env('GEOCODER_USER_AGENT', DEFAULT_GEOCODER_USER_AGENT),
    },
  };
}

/** A view of the configuration that is safe to log (no secrets). */
export function describeConfig(config: AppConfig): Record<string, string> {
  return {
    backend: `http://${config.host}:${config.port}/api`,
    frontendOrigin: config.frontendOrigin,
    mlServiceUrl: config.mlServiceUrl,
    database: `${config.database.host}:${config.database.port}/${config.database.name} (user ${config.database.user})`,
    exportsDir: config.exportsDir,
    geocoder: config.geocoder.baseUrl ?? 'off',
  };
}
