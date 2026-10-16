/**
 * Backend bootstrap.
 *
 * Runs directly on the host: listens on BACKEND_HOST:PORT (default
 * 127.0.0.1:3001) with the global prefix `/api`, allows the frontend origin
 * through CORS, and logs the resolved service addresses (no secrets).
 * Identity is JWT bearer tokens (8 h) issued by POST /api/auth/login; the
 * process refuses to start without a real JWT_SECRET. The backend stays on
 * 127.0.0.1 (exposing it to a network is a later, separate decision). Nothing
 * here retrains the model, changes categories or routing rules, or routes
 * automatically.
 *
 *   npm run start:dev     (from backend/, after npm install and copying .env.example to .env)
 */
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { assertJwtSecret } from './auth/jwt-secret';
import { AppConfig, describeConfig } from './config/configuration';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const port = config.get<number>('port', 3001);
  const host = config.get<string>('host', '127.0.0.1');
  const frontendOrigin = config.get<string>('frontendOrigin', 'http://localhost:3000');

  assertJwtSecret(config.get<string>('jwtSecret', ''));
  configureApp(app);
  await app.listen(port, host);

  const resolved: AppConfig = {
    port,
    host,
    frontendOrigin,
    mlServiceUrl: config.get<string>('mlServiceUrl', 'http://localhost:8000'),
    jwtSecret: '',
    database: config.get<AppConfig['database']>('database')!,
    exportsDir: config.get<string>('exportsDir')!,
    geocoder: config.get<AppConfig['geocoder']>('geocoder')!,
  };
  // eslint-disable-next-line no-console
  console.log('backend listening', JSON.stringify(describeConfig(resolved)));
  // eslint-disable-next-line no-console
  console.log('identity: JWT bearer tokens (8 h); accounts are created by admins');
}

void bootstrap();
