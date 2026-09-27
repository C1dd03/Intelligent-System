/**
 * Root module.
 *
 * Implemented (roadmap steps 2-3):
 *   config/        typed environment configuration (backend/.env)
 *   database/      runtime pg.Pool + DatabaseService (least-privilege role `complaints`);
 *                  the migration runner next to it uses the owner role and is never imported here
 *   ml/            HTTP client for the internal ML service (ML_SERVICE_URL); never loads the model
 *   routing/       category -> department lookup from the seeded table; no text inspection, no dispatch
 *   categories/    GET /api/categories (read-only)
 *   departments/   GET /api/departments (read-only)
 *   complaints/    submit (stored exactly as typed), read, retry prediction
 *   predictions/   ML predictions as IMMUTABLE records
 *   reviews/       human decisions, append-only, stored beside the prediction
 *   audit/         who did what, when (append-only)
 *   users/         read-only lookup for the development identity placeholder (X-Actor-Id)
 *   health/        GET /api/health, GET /api/ready
 *
 * Later steps: auth/ and user management (step 4), frontend (step 5), blind
 * assignment creation, label quality, exclusions and dataset export (step 6),
 * dashboard (later). Nothing here retrains the model, changes categories or
 * routing rules, or routes automatically.
 */
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { AuditModule } from './audit/audit.module';
import { CategoriesModule } from './categories/categories.module';
import { ActorGuard } from './common/actor';
import { ComplaintsModule } from './complaints/complaints.module';
import configuration from './config/configuration';
import { DatabaseModule } from './database/database.module';
import { DepartmentsModule } from './departments/departments.module';
import { HealthModule } from './health/health.module';
import { MlModule } from './ml/ml.module';
import { PredictionsModule } from './predictions/predictions.module';
import { ReviewsModule } from './reviews/reviews.module';
import { RoutingModule } from './routing/routing.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: ['.env'],
    }),
    DatabaseModule,
    MlModule,
    RoutingModule,
    CategoriesModule,
    DepartmentsModule,
    AuditModule,
    UsersModule,
    PredictionsModule,
    ComplaintsModule,
    ReviewsModule,
    HealthModule,
  ],
  controllers: [],
  providers: [{ provide: APP_GUARD, useClass: ActorGuard }],
})
export class AppModule {}
