/**
 * Shared application configuration for the running app, the HTTP tests and
 * the OpenAPI export: global prefix, CORS, validation, error mapping,
 * shutdown hooks.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DomainExceptionFilter } from './common/domain-exception.filter';

export function configureApp(app: INestApplication): INestApplication {
  const config = app.get(ConfigService);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: config.get<string>('frontendOrigin', 'http://localhost:3000') });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new DomainExceptionFilter());
  app.enableShutdownHooks();
  return app;
}
