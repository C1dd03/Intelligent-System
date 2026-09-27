import { Module } from '@nestjs/common';

import { RoutingModule } from '../routing/routing.module';
import { CategoriesController } from './categories.controller';

@Module({
  imports: [RoutingModule],
  controllers: [CategoriesController],
})
export class CategoriesModule {}
