/** Request and response models of the data-quality endpoints (step 6). */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { LABEL_QUALITY } from './labelled-records.repository';

export class CreateExportDto {
  @ApiPropertyOptional({ maxLength: 500, default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: LABEL_QUALITY, default: 'single_review', description: 'single_review < double_review < adjudicated' })
  @IsOptional()
  @IsIn(LABEL_QUALITY)
  min_label_quality?: (typeof LABEL_QUALITY)[number];

  @ApiPropertyOptional({ default: false, description: 'only reviews made without seeing the suggestion (suggestion_shown = false)' })
  @IsOptional()
  @IsBoolean()
  blind_only?: boolean;
}

export class ExportCriteriaDto {
  @ApiProperty({ enum: LABEL_QUALITY }) min_label_quality!: string;
  @ApiProperty() blind_only!: boolean;
  @ApiProperty({ type: [String], example: ['confirmed', 'corrected'] }) decisions!: string[];
  @ApiProperty({ example: 'omitted' }) excluded_records!: string;
  @ApiProperty({ example: 0.8 }) near_duplicate_jaccard!: number;
}

export class ExportManifestDto {
  @ApiProperty({ example: 'v001' }) version_id!: string;
  @ApiProperty({ example: '2026-10-10T01:02:03+00:00' }) created_at_utc!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ type: ExportCriteriaDto }) criteria!: ExportCriteriaDto;
  @ApiProperty({ description: 'where the backend wrote the CSV' }) file!: string;
  @ApiProperty({ pattern: '^[0-9a-f]{64}$' }) sha256!: string;
  @ApiProperty() records!: number;
  @ApiProperty() referred_not_exported!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } }) by_category!: Record<string, number>;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } }) by_decision!: Record<string, number>;
  @ApiProperty() override_rows!: number;
  @ApiProperty({ description: 'rows labelled without seeing the suggestion' }) blind_rows!: number;
  @ApiProperty() duplicate_groups!: number;
  @ApiProperty() rows_in_duplicate_groups!: number;
  @ApiProperty({ type: [String] }) model_versions!: string[];
  @ApiProperty() note!: string;
}

export class DatasetVersionDto {
  @ApiProperty({ example: 'v001' }) version_id!: string;
  @ApiProperty() version_number!: number;
  @ApiProperty() created_at_utc!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ type: ExportCriteriaDto }) criteria!: ExportCriteriaDto;
  @ApiProperty() record_count!: number;
  @ApiProperty() duplicate_groups!: number;
  @ApiProperty({ pattern: '^[0-9a-f]{64}$' }) sha256!: string;
}

export class SampleBlindDto {
  @ApiProperty({ minimum: 1, maximum: 500 })
  @IsInt()
  @Min(1)
  @Max(500)
  count!: number;
}

export class SampleResultDto {
  @ApiProperty() requested!: number;
  @ApiProperty({ description: 'fewer than requested when fewer complaints are eligible' }) assigned!: number;
  @ApiProperty({ type: [String], format: 'uuid' }) complaint_ids!: string[];
}
