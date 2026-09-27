import { Module } from '@nestjs/common';

import { MlModule } from '../ml/ml.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({
  imports: [MlModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
