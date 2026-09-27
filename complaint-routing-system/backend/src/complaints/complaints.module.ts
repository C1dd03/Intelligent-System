import { forwardRef, Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { MlModule } from '../ml/ml.module';
import { PredictionsModule } from '../predictions/predictions.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { RoutingModule } from '../routing/routing.module';
import { ComplaintsController } from './complaints.controller';
import { ComplaintsRepository } from './complaints.repository';
import { ComplaintsService } from './complaints.service';

@Module({
  imports: [AuditModule, MlModule, PredictionsModule, forwardRef(() => ReviewsModule), RoutingModule],
  controllers: [ComplaintsController],
  providers: [ComplaintsRepository, ComplaintsService],
  exports: [ComplaintsRepository, ComplaintsService],
})
export class ComplaintsModule {}
