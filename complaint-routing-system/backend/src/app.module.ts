/**
 * Root module.
 *
 * Only the configuration module is registered: it loads backend/.env (see
 * .env.example) so that every service address -- the ML service URL, the
 * PostgreSQL connection, the frontend origin -- comes from the environment.
 *
 * Module folders exist under src/ with a README each describing their
 * responsibility and boundary. They are registered here as they are
 * implemented (roadmap steps 3-4):
 *
 *   database/     PostgreSQL connection; the only component that talks to the DB
 *   ml/           HTTP client for the internal ML service (ML_SERVICE_URL); never loads the model itself
 *   categories/   the 10 categories, read from the database seeds (generated from src/routing.py)
 *   departments/  departments, read from the database seeds
 *   routing/      category -> department lookup; no text inspection, no keywords
 *   complaints/   submitted complaints, stored exactly as typed
 *   predictions/  ML predictions as IMMUTABLE records (model version, hash, threshold, confidence)
 *   reviews/      human decisions, append-only, stored beside the prediction
 *   users/ auth/  accounts, roles (submitter, reviewer, admin), JWT
 *   dashboard/    read-only aggregates (override rate, pending queue, per-category counts)
 *   audit/        who did what, when
 */
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import configuration from './config/configuration';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: ['.env'],
    }),
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
