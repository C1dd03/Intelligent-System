import { Module } from '@nestjs/common';

import { PredictionsRepository } from './predictions.repository';

@Module({
  providers: [PredictionsRepository],
  exports: [PredictionsRepository],
})
export class PredictionsModule {}
