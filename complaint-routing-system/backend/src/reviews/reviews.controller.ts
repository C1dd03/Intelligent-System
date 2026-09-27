import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse,
  ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

import { CurrentActor, RequireActor } from '../common/actor';
import { ComplaintRecordDto } from '../complaints/dto';
import { ComplaintRecord } from '../complaints/record';
import { Actor } from '../users/users.repository';
import { ReviewsService } from './reviews.service';

export class ReviewRequestDto {
  @ApiProperty({ enum: ['confirmed', 'corrected', 'referred'], description: 'confirmed = the predicted category; corrected = a different known category; referred = no category, fallback department' })
  @IsString()
  decision!: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'required for corrected; must be absent for referred' })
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
  @RequireActor('reviewer', 'admin')
  @ApiOperation({ summary: 'Record a human decision against the latest prediction (append-only; the prediction is never changed)' })
  @ApiHeader({ name: 'X-Actor-Id', required: true, description: 'users.user_id of the reviewer. Development identity placeholder until roadmap step 4 (JWT); not authentication.' })
  @ApiCreatedResponse({ type: ComplaintRecordDto, description: 'the record with the prediction revealed' })
  @ApiBadRequestResponse({ description: 'the oracle messages of store.add_review, e.g. corrected category equals the prediction; use confirmed' })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'reviewer or admin only' })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'complaint has no prediction to review' })
  create(
    @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ReviewRequestDto, @CurrentActor() actor: Actor,
  ): Promise<ComplaintRecord> {
    return this.reviews.review(id, body, actor);
  }
}
