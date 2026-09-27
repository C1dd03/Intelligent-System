/**
 * Backend bootstrap -- STRUCTURE PHASE.
 *
 * Minimal so the service can start. Global prefix `/api`; port from PORT
 * (docker-compose sets 3001). Modules are added in later roadmap steps; none
 * of them may retrain the model, change categories or routing rules, or route
 * automatically.
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`backend listening on ${port} (structure phase: no routes yet)`);
}

void bootstrap();
