/**
 * Export the backend's OpenAPI document to contracts/openapi/backend.openapi.json
 * (decision E5), generated from the controllers with @nestjs/swagger.
 *
 *   npm run openapi:export           write the file
 *   npm run openapi:check            exit 1 when the file is stale
 *
 * The app is created but never started: no database or ML connection is made.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { findSystemRoot } from '../common/paths';

async function render(): Promise<string> {
  // abortOnError: false so a wiring error is thrown and printed instead of a silent process.exit(1)
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  try {
    configureApp(app);
    const config = new DocumentBuilder()
      .setTitle('Complaint Routing System backend')
      .setVersion('0.1.0')
      .setDescription(
        'Public API served by the NestJS backend. Complaints are stored exactly as typed, scored by the unchanged ML model ' +
        'through the internal ML service, and the prediction is stored as an immutable record; human reviews are append-only. ' +
        'Authentication: JWT bearer tokens (HS256, 8 hours) from POST /api/auth/login, sent as Authorization: Bearer <token>. ' +
        'Roles: submitter, reviewer, admin. Accounts are created by admins; there is no self-registration.',
      )
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    return JSON.stringify(document, null, 2) + '\n';
  } finally {
    await app.close();
  }
}

async function main(argv: string[]): Promise<number> {
  const target = join(findSystemRoot(__dirname), 'contracts', 'openapi', 'backend.openapi.json');
  const shown = relative(findSystemRoot(__dirname), target);
  const rendered = await render();
  if (argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    } catch {
      current = '';
    }
    if (current !== rendered) {
      console.log(`STALE   ${shown} (run npm run openapi:export)`);
      return 1;
    }
    console.log(`OK      ${shown} matches the application`);
    return 0;
  }
  writeFileSync(target, rendered, 'utf8');
  console.log(`WROTE   ${shown}`);
  return 0;
}

void main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
