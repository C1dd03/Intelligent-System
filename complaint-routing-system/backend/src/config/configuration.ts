/**
 * Environment configuration for running directly on the host.
 *
 * Every service address and database setting comes from the environment
 * (backend/.env, template in backend/.env.example); the only values in this
 * file are localhost development defaults. The confidence threshold is NOT a
 * backend setting: the ML service reports it from the model metadata.
 */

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
}

const env = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value !== undefined && value.trim() !== '' ? value.trim() : fallback;
};

export function buildDatabaseUrl(db: Omit<DatabaseConfig, 'url'>): string {
  const user = encodeURIComponent(db.user);
  const password = encodeURIComponent(db.password);
  return `postgres://${user}:${password}@${db.host}:${db.port}/${db.name}`;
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
  };
}

/** A view of the configuration that is safe to log (no secrets). */
export function describeConfig(config: AppConfig): Record<string, string> {
  return {
    backend: `http://${config.host}:${config.port}/api`,
    frontendOrigin: config.frontendOrigin,
    mlServiceUrl: config.mlServiceUrl,
    database: `${config.database.host}:${config.database.port}/${config.database.name} (user ${config.database.user})`,
  };
}
