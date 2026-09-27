/** Request and response models of the complaint endpoints (validated by the global ValidationPipe). */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, Min } from 'class-validator';

import { MAX_COMPLAINT_TEXT_CHARS } from '../common/text';

export const CHANNELS = ['web', 'mobile', 'api', 'test'] as const;
export type Channel = (typeof CHANNELS)[number];

export class SubmitComplaintDto {
  @ApiProperty({ description: `the complaint exactly as typed; at least one non-whitespace character, at most ${MAX_COMPLAINT_TEXT_CHARS} code points; never trimmed`, example: 'there is a large pothole on the main road near the bus stop' })
  @IsString()
  text!: string;

  @ApiPropertyOptional({ enum: CHANNELS, default: 'web' })
  @IsOptional()
  @IsIn(CHANNELS)
  channel?: Channel;

  @ApiPropertyOptional({ type: 'object', nullable: true, description: 'structured fields kept beside the text (e.g. a location picked from a list); never sent to the model', additionalProperties: true })
  @IsOptional()
  @IsObject()
  structured?: Record<string, unknown> | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  pii_flag?: boolean;
}

export class ListComplaintsQuery {
  @ApiPropertyOptional({ enum: ['pending', 'reviewed', 'all'], default: 'pending' })
  @IsOptional()
  @IsIn(['pending', 'reviewed', 'all'])
  status?: 'pending' | 'reviewed' | 'all';

  @ApiPropertyOptional({ type: Number, default: 50, minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}

export class ComplaintDto {
  @ApiProperty({ format: 'uuid' }) complaint_id!: string;
  @ApiProperty({ format: 'date-time' }) submitted_at_utc!: string;
  @ApiProperty({ enum: CHANNELS }) channel!: string;
  @ApiProperty({ description: 'exactly as submitted' }) raw_text!: string;
  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true }) structured!: Record<string, unknown> | null;
  @ApiProperty() pii_flag!: boolean;
  @ApiProperty({ format: 'date-time' }) created_at_utc!: string;
}

export class PredictionRecordDto {
  @ApiProperty({ format: 'uuid' }) prediction_id!: string;
  @ApiProperty({ format: 'uuid' }) complaint_id!: string;
  @ApiProperty({ example: 'linear_svm' }) model_name!: string;
  @ApiProperty({ example: 'linear_svm@2026-09-20T22:50:32+00:00' }) model_version!: string;
  @ApiProperty({ pattern: '^[0-9a-f]{64}$' }) model_artifact_sha256!: string;
  @ApiProperty({ nullable: true, type: Number, description: 'read from the model metadata (0.65); never an input' }) threshold_used!: number | null;
  @ApiProperty({ description: 'exactly the string passed to the model (= raw_text)' }) model_input_text!: string;
  @ApiProperty() normalized_text!: string;
  @ApiProperty({ nullable: true, type: String, description: 'one of the 10 categories, or null when the text is empty after normalisation' }) predicted_category!: string | null;
  @ApiProperty({ nullable: true, type: Number, minimum: 0, maximum: 1 }) confidence!: number | null;
  @ApiProperty({ enum: ['calibrated_probability', 'probability', 'decision_margin', 'not_applicable', 'unavailable', 'unknown'] }) confidence_type!: string;
  @ApiProperty() needs_manual_review!: boolean;
  @ApiProperty({ nullable: true, type: String }) review_reason!: string | null;
  @ApiProperty({ description: 'the routing table entry, or Needs Manual Review when referred; a suggestion, never dispatched' }) predicted_department!: string;
  @ApiProperty({ nullable: true, type: Number }) latency_ms!: number | null;
  @ApiProperty({ format: 'date-time' }) predicted_at_utc!: string;
}

export class ReviewRecordDto {
  @ApiProperty({ format: 'uuid' }) review_id!: string;
  @ApiProperty({ format: 'uuid' }) complaint_id!: string;
  @ApiProperty({ format: 'uuid' }) prediction_id!: string;
  @ApiProperty({ enum: ['confirmed', 'corrected', 'referred'] }) decision!: string;
  @ApiProperty({ nullable: true, type: String }) final_category!: string | null;
  @ApiProperty() final_department!: string;
  @ApiProperty() category_changed!: boolean;
  @ApiProperty() department_changed!: boolean;
  @ApiProperty() override!: boolean;
  @ApiProperty({ format: 'uuid' }) reviewer_id!: string;
  @ApiProperty({ format: 'date-time' }) reviewed_at_utc!: string;
  @ApiProperty({ nullable: true, type: String }) correction_note!: string | null;
  @ApiProperty() suggestion_shown!: boolean;
  @ApiProperty({ enum: ['single_review', 'double_review', 'adjudicated'] }) label_quality!: string;
  @ApiProperty() excluded!: boolean;
  @ApiProperty({ nullable: true, type: String }) exclusion_reason!: string | null;
  @ApiProperty({ format: 'date-time' }) created_at_utc!: string;
}

export class ComplaintRecordDto {
  @ApiProperty({ type: ComplaintDto }) complaint!: ComplaintDto;
  @ApiProperty({ description: 'a blind_assignments row exists' }) blind!: boolean;
  @ApiProperty({ description: 'true while blind, unreviewed and not revealed' }) prediction_withheld!: boolean;
  @ApiProperty({ type: PredictionRecordDto, nullable: true, description: 'the latest prediction' }) prediction!: PredictionRecordDto | null;
  @ApiProperty({ type: PredictionRecordDto, isArray: true, description: 'ascending' }) predictions!: PredictionRecordDto[];
  @ApiProperty({ type: ReviewRecordDto, isArray: true, description: 'ascending by reviewed_at_utc, then review_id' }) reviews!: ReviewRecordDto[];
  @ApiProperty({ type: ReviewRecordDto, nullable: true }) latest_review!: ReviewRecordDto | null;
  @ApiProperty({ enum: ['pending', 'reviewed'] }) status!: string;
}

export class PredictionErrorDto {
  @ApiProperty({ enum: ['unavailable', 'rejected', 'invalid_response', 'inconsistent'] }) reason!: string;
  @ApiProperty() message!: string;
}

export class SubmitResultDto extends ComplaintRecordDto {
  @ApiProperty({ type: PredictionErrorDto, nullable: true, description: 'null when the prediction was stored; otherwise why it was not (the complaint is stored either way)' })
  prediction_error!: PredictionErrorDto | null;
}
