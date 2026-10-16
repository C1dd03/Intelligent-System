/**
 * Root module.
 *
 * Implemented (roadmap steps 2-4):
 *   config/        typed environment configuration (backend/.env)
 *   auth/          login (scrypt password hashes), 8-hour HS256 bearer tokens, password change, login rate limit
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
 *   users/         accounts and roles (submitter, reviewer, admin): admin-only management, no deletion; first admin via CLI
 *   health/        GET /api/health, GET /api/ready
 *   dashboard/     GET /api/dashboard/summary: read-only aggregates for the frontend (step 5)
 *   datasets/      blind-labelling assignment, versioned labelled-data export with duplicate groups (step 6);
 *                  label quality and exclusions live in reviews/
 *   geocoding/     GET /api/geocode/search|reverse: rate-limited address lookup for the complaint map
 *   audit/         also GET /api/audit: the read-only audit trail for superadmins
 *
 * ActorGuard (common/actor.ts) is the global guard: bearer token -> user
 * re-read from the database -> roles declared by @RequireActor.
 *
 * Later steps: evaluation on collected labels (step 7). Nothing
 * here retrains the model, changes categories or routing rules, or routes
 * automatically.
 */
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';

import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CategoriesModule } from './categories/categories.module';
import { ActorGuard } from './common/actor';
import { ComplaintsModule } from './complaints/complaints.module';
import configuration from './config/configuration';
import { DashboardModule } from './dashboard/dashboard.module';
import { DatabaseModule } from './database/database.module';
import { DatasetsModule } from './datasets/datasets.module';
import { GeocodingModule } from './geocoding/geocoding.module';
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
    AuthModule,
    PredictionsModule,
    ComplaintsModule,
    ReviewsModule,
    HealthModule,
    DashboardModule,
    DatasetsModule,
    GeocodingModule,
  ],
  controllers: [],
  providers: [{ provide: APP_GUARD, useClass: ActorGuard }],
})
export class AppModule {}
