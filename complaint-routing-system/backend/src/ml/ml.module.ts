import { Module } from '@nestjs/common';

import configuration from '../config/configuration';
import { ML_BASE_URL, MlClient } from './ml-client';

@Module({
  providers: [
    { provide: ML_BASE_URL, useFactory: (): string => configuration().mlServiceUrl.replace(/\/+$/, '') },
    MlClient,
  ],
  exports: [MlClient, ML_BASE_URL],
})
export class MlModule {}
