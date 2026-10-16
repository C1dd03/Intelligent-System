import { Module } from '@nestjs/common';

import configuration from '../config/configuration';
import { GeocodingController } from './geocoding.controller';
import { GEOCODER_SETTINGS, GeocoderSettings, GeocodingService } from './geocoding.service';

@Module({
  controllers: [GeocodingController],
  providers: [
    { provide: GEOCODER_SETTINGS, useFactory: (): GeocoderSettings => configuration().geocoder },
    GeocodingService,
  ],
})
export class GeocodingModule {}
