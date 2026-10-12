import { forwardRef, Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { ComplaintsModule } from '../complaints/complaints.module';
import { PredictionsModule } from '../predictions/predictions.module';
import { RoutingModule } from '../routing/routing.module';
import { ReviewDataQualityController, ReviewsController } from './reviews.controller';
import { ReviewsRepository } from './reviews.repository';
import { ReviewsService } from './reviews.service';

@Module({
  imports: [AuditModule, PredictionsModule, RoutingModule, forwardRef(() => ComplaintsModule)],
  controllers: [ReviewsController, ReviewDataQualityController],
  providers: [ReviewsRepository, ReviewsService],
  exports: [ReviewsRepository],
})
export class ReviewsModule {}
