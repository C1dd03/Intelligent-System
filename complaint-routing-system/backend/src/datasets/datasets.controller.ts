import { Body, Controller, Get, HttpCode, Param, Post, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiProduces, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentActor, RequireActor } from '../common/actor';
import { Actor } from '../users/users.repository';
import { DatasetsService, DatasetVersionView, FILE_CHANGED } from './datasets.service';
import { CreateExportDto, DatasetVersionDto, ExportManifestDto } from './dto';
import { ExportManifest, ExportService } from './export.service';

@ApiTags('datasets')
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'super administrator only' })
@RequireActor('superadmin')
@Controller('datasets')
export class DatasetsController {
  constructor(private readonly exports: ExportService, private readonly datasets: DatasetsService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Export the labelled complaints as a new dataset version (CSV + manifest); never trains or changes the model',
    description: 'One row per complaint whose latest review is confirmed or corrected, not excluded and at or above min_label_quality; referred complaints are counted, not exported. Rows carry text_hash and duplicate_group: split any future training by duplicate_group.',
  })
  @ApiCreatedResponse({ type: ExportManifestDto })
  @ApiBadRequestResponse()
  @ApiServiceUnavailableResponse({ description: 'the export directory is not available; check EXPORTS_DIR on the server (no version is recorded)' })
  create(@Body() body: CreateExportDto, @CurrentActor() actor: Actor): Promise<ExportManifest> {
    return this.exports.exportDataset({
      description: body.description ?? '', minLabelQuality: body.min_label_quality ?? 'single_review', blindOnly: body.blind_only ?? false,
    }, actor);
  }

  @Get()
  @ApiOperation({ summary: 'Recorded dataset versions, newest first (the file path is never exposed)' })
  @ApiOkResponse({ type: DatasetVersionDto, isArray: true })
  list(): Promise<DatasetVersionView[]> {
    return this.datasets.list();
  }

  @Get(':versionId/file')
  @ApiOperation({ summary: 'Download the CSV of a version, after checking it against the SHA-256 recorded at export time' })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'text/csv; charset=utf-8, as an attachment' })
  @ApiNotFoundResponse({ description: 'unknown version' })
  @ApiConflictResponse({ description: `${FILE_CHANGED}; audited as dataset.integrity_failed` })
  async file(@Param('versionId') versionId: string, @CurrentActor() actor: Actor): Promise<StreamableFile> {
    const { fileName, content } = await this.datasets.file(versionId, actor);
    return new StreamableFile(content, { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${fileName}"`, length: content.length });
  }

  @Get(':versionId/manifest')
  @ApiOperation({ summary: 'The manifest written beside the CSV of a version, after checking it against the SHA-256 recorded at export time' })
  @ApiOkResponse({ type: ExportManifestDto })
  @ApiNotFoundResponse({ description: 'unknown version' })
  @ApiConflictResponse({ description: `${FILE_CHANGED} (also for versions exported before the manifest hash was recorded); audited as dataset.integrity_failed` })
  manifest(@Param('versionId') versionId: string, @CurrentActor() actor: Actor): Promise<ExportManifest> {
    return this.datasets.manifest(versionId, actor);
  }
}
