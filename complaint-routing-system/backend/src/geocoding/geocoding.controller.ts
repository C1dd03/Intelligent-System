import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiQuery, ApiResponse, ApiTags,
} from '@nestjs/swagger';

import { GeocodingService, parseCoordinates, PlaceResult } from './geocoding.service';

export class PlaceResultDto {
  @ApiProperty({ description: 'the place as the lookup service names it (OpenStreetMap data)' }) label!: string;
  @ApiProperty() latitude!: number;
  @ApiProperty() longitude!: number;
}

export class ReverseResultDto {
  @ApiProperty({ type: String, nullable: true, description: 'approximate address of the point; null when none is known' }) label!: string | null;
}

/**
 * Public, like complaint submission: the anonymous complaint form uses it.
 * Results are © OpenStreetMap contributors (ODbL).
 */
@ApiTags('geocoding')
@Controller('geocode')
export class GeocodingController {
  constructor(private readonly geocoding: GeocodingService) {}

  @Get('search')
  @ApiOperation({ summary: 'Find a place by name for the complaint map (public; at most 5 results; rate-limited upstream)' })
  @ApiQuery({ name: 'q', description: '3 to 200 characters' })
  @ApiQuery({ name: 'lat', required: false, description: 'bias results towards this point (with lng)' })
  @ApiQuery({ name: 'lng', required: false })
  @ApiOkResponse({ type: PlaceResultDto, isArray: true })
  @ApiBadRequestResponse()
  @ApiResponse({ status: 429, description: 'the lookup is busy' })
  @ApiResponse({ status: 502, description: 'the lookup service failed' })
  @ApiResponse({ status: 503, description: 'lookups are not configured' })
  search(@Query('q') q: unknown, @Query('lat') lat?: string, @Query('lng') lng?: string): Promise<PlaceResult[]> {
    const near = lat !== undefined || lng !== undefined ? parseCoordinates(lat, lng) : undefined;
    return this.geocoding.search(q, near);
  }

  @Get('reverse')
  @ApiOperation({ summary: 'Approximate address of a point for the location confirmation (public; rate-limited upstream)' })
  @ApiQuery({ name: 'lat' })
  @ApiQuery({ name: 'lng' })
  @ApiOkResponse({ type: ReverseResultDto })
  @ApiBadRequestResponse()
  @ApiResponse({ status: 429, description: 'the lookup is busy' })
  @ApiResponse({ status: 502, description: 'the lookup service failed; keep the coordinates' })
  @ApiResponse({ status: 503, description: 'lookups are not configured' })
  reverse(@Query('lat') lat?: string, @Query('lng') lng?: string): Promise<{ label: string | null }> {
    const point = parseCoordinates(lat, lng);
    return this.geocoding.reverse(point.lat, point.lng);
  }
}
