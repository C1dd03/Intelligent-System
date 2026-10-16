import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiQuery, ApiResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentActor, OptionalActor, RequireActor } from '../common/actor';
import { ForbiddenError } from '../common/errors';
import { isAdministrator } from '../users/account-rules';
import { Actor } from '../users/users.repository';
import { ComplaintsService } from './complaints.service';
import { ComplaintRecordDto, ListComplaintsQuery, SubmitComplaintDto, SubmitResultDto } from './dto';
import { ComplaintRecord, SubmitResult } from './record';

@ApiTags('complaints')
@Controller('complaints')
export class ComplaintsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Post()
  @HttpCode(201)
  @OptionalActor()
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Submit a complaint: stored exactly as typed, scored by the unchanged model, prediction stored as an immutable record',
    description: 'Public: anonymous submission is allowed. A bearer token is optional; when sent it must be valid and its user is recorded as the actor.',
  })
  @ApiCreatedResponse({ type: SubmitResultDto, description: 'always 201 once the complaint is stored; prediction_error explains a missing prediction' })
  @ApiBadRequestResponse({ description: 'blank text, text over the limit, unknown channel, unknown field' })
  @ApiUnauthorizedResponse({ description: 'a token was sent but is invalid or expired' })
  submit(@Body() body: SubmitComplaintDto, @CurrentActor() actor: Actor | null): Promise<SubmitResult> {
    return this.complaints.submit(body, actor);
  }

  @Get()
  @RequireActor('reviewer', 'admin')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'List complaint records, newest first (reviewer or admin); the prediction is withheld for blind, unreviewed complaints',
    description: 'A reviewer scoped to a department gets only that department\'s complaints: routed there by the latest prediction, '
      + 'finally sent there by the latest review, or (fallback department only) without any prediction yet. Admins and unscoped reviewers see all.',
  })
  @ApiQuery({ name: 'status', required: false, enum: ['pending', 'reviewed', 'referred', 'all'], description: 'referred = the latest review referred the complaint for manual handling' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1..500, default 50' })
  @ApiOkResponse({ type: ComplaintRecordDto, isArray: true })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'reviewer or admin only' })
  list(@Query() query: ListComplaintsQuery, @CurrentActor() actor: Actor): Promise<ComplaintRecord[]> {
    return this.complaints.list(query.status ?? 'pending', query.limit ?? 50, actor);
  }

  @Get(':id')
  @RequireActor('reviewer', 'admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'One complaint record (reviewer or admin, within the reviewer\'s department); ?reveal=1 shows a withheld prediction (admin only) and records that this admin has seen it' })
  @ApiQuery({ name: 'reveal', required: false, description: '1 to reveal a withheld prediction; admin only. Audited as prediction.revealed' })
  @ApiOkResponse({ type: ComplaintRecordDto })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'reviewer or admin only; reveal is admin-only; a department reviewer outside their department' })
  @ApiNotFoundResponse()
  get(
    @Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Query('reveal') reveal?: string,
  ): Promise<ComplaintRecord> {
    const wantsReveal = reveal === '1';
    if (wantsReveal && !isAdministrator(actor.role)) throw new ForbiddenError('reveal is admin-only');
    return wantsReveal ? this.complaints.revealRecord(id, actor) : this.complaints.getRecordFor(id, actor);
  }

  @Post(':id/prediction')
  @HttpCode(201)
  @RequireActor('reviewer', 'admin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Retry the prediction for a complaint that has none (e.g. the ML service was down at submission); such complaints belong to the fallback department' })
  @ApiCreatedResponse({ type: ComplaintRecordDto })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'reviewer or admin only; a department reviewer outside their department' })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'complaint already has a prediction' })
  @ApiResponse({ status: 502, description: 'ML response rejected (contract, consistency)' })
  @ApiResponse({ status: 503, description: 'ML service unavailable' })
  retry(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor): Promise<ComplaintRecord> {
    return this.complaints.retryPrediction(id, actor);
  }
}
