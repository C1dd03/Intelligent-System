import { Module } from '@nestjs/common';

import { ComplaintsModule } from '../complaints/complaints.module';
import { DashboardController } from './dashboard.controller';
import { DashboardRepository } from './dashboard.repository';

@Module({
  imports: [ComplaintsModule],   // ComplaintsService.scopeOf: the same office rule as the complaint lists
  controllers: [DashboardController],
  providers: [DashboardRepository],
})
export class DashboardModule {}
