import { Controller, Get, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiResponse, ApiTags } from '@nestjs/swagger';

import { HealthService, Readiness } from './health.service';

/** The part of the framework response used here (no framework types needed). */
interface StatusResponse {
  status(code: number): unknown;
}

export class HealthDto {
  @ApiProperty({ example: 'ok' }) status!: string;
  @ApiProperty({ example: 'backend' }) service!: string;
}

export class DatabaseCheckDto {
  @ApiProperty() ok!: boolean;
  @ApiPropertyOptional() error?: string;
}

export class MlCheckDto {
  @ApiProperty() ok!: boolean;
  @ApiPropertyOptional() model_version?: string;
  @ApiPropertyOptional() model_artifact_sha256?: string;
  @ApiPropertyOptional({ type: Number, nullable: true }) threshold_used?: number | null;
  @ApiPropertyOptional({ description: 'artifact hash equals ml/model/MODEL_MANIFEST.json' }) matches_manifest?: boolean;
  @ApiPropertyOptional() error?: string;
}

export class ReadinessDto {
  @ApiProperty({ enum: ['ready', 'not_ready'] }) status!: string;
  @ApiProperty({ type: DatabaseCheckDto }) database!: DatabaseCheckDto;
  @ApiProperty({ type: MlCheckDto }) ml_service!: MlCheckDto;
}

@ApiTags('service')
@Controller()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('health')
  @ApiOperation({ summary: 'Liveness' })
  @ApiOkResponse({ type: HealthDto })
  liveness(): HealthDto {
    return { status: 'ok', service: 'backend' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness: database reachable, ML service healthy and serving the audited artifact' })
  @ApiOkResponse({ type: ReadinessDto })
  @ApiResponse({ status: 503, type: ReadinessDto, description: 'at least one check failed' })
  async readiness(@Res({ passthrough: true }) response: StatusResponse): Promise<Readiness> {
    const readiness = await this.health.readiness();
    response.status(readiness.status === 'ready' ? 200 : 503);
    return readiness;
  }
}
