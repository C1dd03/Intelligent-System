/** Request and response models of the complaint endpoints (validated by the global ValidationPipe). */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

import { MAX_COMPLAINT_TEXT_CHARS } from '../common/text';
import { LOCATION_SOURCES, MAX_ACCURACY_M, MAX_LOCATION_LABEL_CHARS } from './location';

/** The complaint location, as sent and as returned (validated by complaints/location.ts). */
export class ComplaintLocationDto {
  @ApiProperty({ minimum: -90, maximum: 90, example: 40.7128, description: 'WGS84 degrees; stored to 6 decimals' }) latitude!: number;
  @ApiProperty({ minimum: -180, maximum: 180, example: -74.006, description: 'WGS84 degrees; stored to 6 decimals' }) longitude!: number;
  @ApiProperty({ enum: LOCATION_SOURCES, description: 'gps = the device position, not moved; map_pin = placed or moved on the map by the submitter' }) source!: string;
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, maximum: MAX_ACCURACY_M, description: 'metres, as reported by the browser; only with source gps' }) accuracy_m?: number | null;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: MAX_LOCATION_LABEL_CHARS, description: 'approximate address the submitter saw and confirmed (map lookup); not verified' }) label?: string | null;
}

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

  @ApiPropertyOptional({ type: ComplaintLocationDto, nullable: true, description: 'where the problem is (GPS or map pin, confirmed by the submitter); null or absent when the complaint is not about a specific place. Never sent to the model' })
  @IsOptional()
  location?: unknown;

  @ApiPropertyOptional({ format: 'uuid', description: 'a random id the submitting client creates once per complaint and repeats on retries: a repeated request returns the stored complaint (replayed = true) instead of storing a second one; the same key with different content is 409' })
  @IsOptional()
  @IsUUID()
  submission_key?: string;
}

export class ListComplaintsQuery {
  @ApiPropertyOptional({
    enum: ['pending', 'reviewed', 'referred', 'rejected', 'all'], default: 'pending',
    description: 'pending = waiting for an office (for a reviewer or department admin: the complaints with their office now, forwarded ones included); '
      + 'reviewed = decided; referred / rejected = the latest decision referred / rejected it',
  })
  @IsOptional()
  @IsIn(['pending', 'reviewed', 'referred', 'rejected', 'all'])
  status?: 'pending' | 'reviewed' | 'referred' | 'rejected' | 'all';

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
  @ApiProperty({ type: ComplaintLocationDto, nullable: true, description: 'where the problem is, as the submitter chose and confirmed it; null when none was given' }) location!: ComplaintLocationDto | null;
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
  @ApiProperty({
    enum: ['confirmed', 'corrected', 'referred', 'forwarded', 'rejected'],
    description: 'confirmed / corrected = approved by the office (with that category); forwarded = sent to final_department, another office; '
      + 'rejected = not a valid complaint (reason in correction_note); referred = sent for manual handling',
  }) decision!: string;
  @ApiProperty({ nullable: true, type: String }) final_category!: string | null;
  @ApiProperty({ description: 'the office: approved for, forwarded to, rejected by, or the fallback when referred' }) final_department!: string;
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
  @ApiProperty({ description: 'true while blind, not yet decided (a forward does not count) and not revealed' }) prediction_withheld!: boolean;
  @ApiProperty({ type: PredictionRecordDto, nullable: true, description: 'the latest prediction' }) prediction!: PredictionRecordDto | null;
  @ApiProperty({ type: PredictionRecordDto, isArray: true, description: 'ascending' }) predictions!: PredictionRecordDto[];
  @ApiProperty({ type: ReviewRecordDto, isArray: true, description: 'ascending by reviewed_at_utc, then review_id' }) reviews!: ReviewRecordDto[];
  @ApiProperty({ type: ReviewRecordDto, nullable: true }) latest_review!: ReviewRecordDto | null;
  @ApiProperty({ enum: ['pending', 'reviewed'], description: 'pending = waiting for an office (no review yet, or forwarded); reviewed = decided' }) status!: string;
}

export class PredictionErrorDto {
  @ApiProperty({ enum: ['unavailable', 'rejected', 'invalid_response', 'inconsistent'] }) reason!: string;
  @ApiProperty() message!: string;
}

export class SubmitResultDto extends ComplaintRecordDto {
  @ApiProperty({ type: PredictionErrorDto, nullable: true, description: 'null when the prediction was stored; otherwise why it was not (the complaint is stored either way)' })
  prediction_error!: PredictionErrorDto | null;

  @ApiProperty({ description: 'true when this request repeated an earlier submission (same submission_key, text and location): the stored complaint is returned and nothing new is stored' })
  replayed!: boolean;
}
