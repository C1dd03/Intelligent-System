import { Module } from '@nestjs/common';

import { RoutingModule } from '../routing/routing.module';
import { DepartmentsController } from './departments.controller';

@Module({
  imports: [RoutingModule],
  controllers: [DepartmentsController],
})
export class DepartmentsModule {}
