import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';

import { CurrentActor, RequireActor } from '../common/actor';
import { ComplaintRecordDto, ReviewRecordDto } from '../complaints/dto';
import { ComplaintRecord } from '../complaints/record';
import { LABEL_QUALITY } from '../datasets/labelled-records.repository';
import { Actor } from '../users/users.repository';
import { ReviewRow } from './reviews.repository';
import { ALREADY_EXCLUDED, EXCLUSION_REASON_REQUIRED, ReviewsService } from './reviews.service';

export class ReviewRequestDto {
  @ApiProperty({
    enum: ['confirmed', 'corrected', 'referred', 'blind_label'],
    description: 'confirmed = the predicted category; corrected = a different known category; referred = no category, fallback department; '
      + 'blind_label = the reviewer\'s own category on a blind complaint without a review (the suggestion was hidden); stored as confirmed when it '
      + 'equals the hidden prediction and corrected otherwise, with suggestion_shown = false. On such a complaint confirmed and corrected are refused.',
  })
  @IsString()
  decision!: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'required for corrected and blind_label; must be absent for referred' })
  @IsOptional()
  @IsString()
  final_category?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  correction_note?: string | null;
}

@ApiTags('reviews')
@Controller('complaints/:id/reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post()
  @HttpCode(201)
  @RequireActor('reviewer')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Record a human decision against the latest prediction (append-only; the prediction is never changed). reviewer_id is the token\'s user.',
    description: 'Reviewers only: admins supervise (history, dashboard, data quality) and do not decide. A reviewer scoped to a department '
      + 'may decide only complaints inside that department (403 otherwise); correcting to a category of another department is allowed and recorded.',
  })
  @ApiCreatedResponse({ type: ComplaintRecordDto, description: 'the record with the prediction revealed' })
  @ApiBadRequestResponse({ description: 'the oracle messages of store.add_review (e.g. corrected category equals the prediction; use confirmed) and the blind-labelling rules' })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'reviewer only; a department reviewer outside their department' })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'complaint has no prediction to review' })
  create(
    @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ReviewRequestDto, @CurrentActor() actor: Actor,
  ): Promise<ComplaintRecord> {
    return this.reviews.review(id, body, actor);
  }
}

export class SetLabelQualityDto {
  @ApiProperty({ enum: LABEL_QUALITY, description: 'double_review: a second, independent reviewer agreed; adjudicated: an admin resolved a disagreement' })
  @IsIn(LABEL_QUALITY)
  label_quality!: string;
}

export class ExcludeReviewDto {
  @ApiProperty({ description: 'why this label must not be used (e.g. test data, spam); 1 to 500 characters, not blank' })
  @IsString()
  reason!: string;
}

/** Data-quality edits (decision H3): admin only, the only review columns that ever change. */
@ApiTags('reviews')
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'admin only' })
@RequireActor('admin')
@Controller('reviews')
export class ReviewDataQualityController {
  constructor(private readonly reviews: ReviewsService) {}

  @Patch(':reviewId/label-quality')
  @ApiOperation({ summary: 'Set how far a label can be trusted (single_review < double_review < adjudicated); the decision itself never changes' })
  @ApiOkResponse({ type: ReviewRecordDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  setLabelQuality(
    @Param('reviewId', new ParseUUIDPipe()) reviewId: string, @Body() body: SetLabelQualityDto, @CurrentActor() actor: Actor,
  ): Promise<ReviewRow> {
    return this.reviews.setLabelQuality(reviewId, body.label_quality, actor);
  }

  @Post(':reviewId/exclusion')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exclude a review from dataset exports, with a reason. One-way: an exclusion cannot be undone' })
  @ApiOkResponse({ type: ReviewRecordDto })
  @ApiBadRequestResponse({ description: EXCLUSION_REASON_REQUIRED })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: ALREADY_EXCLUDED })
  exclude(
    @Param('reviewId', new ParseUUIDPipe()) reviewId: string, @Body() body: ExcludeReviewDto, @CurrentActor() actor: Actor,
  ): Promise<ReviewRow> {
    return this.reviews.exclude(reviewId, body.reason, actor);
  }
}
