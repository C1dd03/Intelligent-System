import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiQuery, ApiResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentActor, OptionalActor, RequireActor } from '../common/actor';
import { ForbiddenError } from '../common/errors';
import { Actor } from '../users/users.repository';
import { ComplaintsService } from './complaints.service';
import { ComplaintRecordDto, ListComplaintsQuery, SubmitComplaintDto, SubmitResultDto } from './dto';
import { ComplaintRecord, SubmitResult } from './record';

export const REVEAL_SUPERADMIN_ONLY = 'reveal is for the super administrator only';
export const SIGNED_IN_DO_NOT_SUBMIT =
  'signed-in accounts monitor complaints and do not submit them: complaints come from the public without signing in';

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
    description: 'Public and anonymous: complainants need no account. Signed-in accounts (reviewers and department admins, the super administrator) '
      + 'monitor complaints and do not submit them: a request with a valid token is refused (403); an invalid token is 401.',
  })
  @ApiCreatedResponse({ type: SubmitResultDto, description: 'always 201 once the complaint is stored; prediction_error explains a missing prediction' })
  @ApiBadRequestResponse({ description: 'blank text, text over the limit, unknown channel, unknown field' })
  @ApiUnauthorizedResponse({ description: 'a token was sent but is invalid or expired' })
  @ApiForbiddenResponse({ description: SIGNED_IN_DO_NOT_SUBMIT })
  submit(@Body() body: SubmitComplaintDto, @CurrentActor() actor: Actor | null): Promise<SubmitResult> {
    if (actor) throw new ForbiddenError(SIGNED_IN_DO_NOT_SUBMIT);
    return this.complaints.submit(body, null);
  }

  @Get()
  @RequireActor('reviewer', 'department_admin', 'superadmin')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'List complaint records, newest first (reviewer, department admin or super administrator); the prediction is withheld for blind, undecided complaints',
    description: 'For office staff (a reviewer or department admin), the pending queue holds the complaints that are with their office now (routed by the prediction, or forwarded to it); '
      + 'every other status lists all complaints routed or forwarded to the office. The super administrator sees all.',
  })
  @ApiQuery({ name: 'status', required: false, enum: ['pending', 'reviewed', 'referred', 'rejected', 'all'] })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1..500, default 50' })
  @ApiOkResponse({ type: ComplaintRecordDto, isArray: true })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'office staff (reviewer, department admin) or super administrator only' })
  list(@Query() query: ListComplaintsQuery, @CurrentActor() actor: Actor): Promise<ComplaintRecord[]> {
    return this.complaints.list(query.status ?? 'pending', query.limit ?? 50, actor);
  }

  @Get(':id')
  @RequireActor('reviewer', 'department_admin', 'superadmin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'One complaint record (reviewer or department admin within their office, or super administrator); ?reveal=1 shows a withheld prediction (super administrator only) and records that it was seen' })
  @ApiQuery({ name: 'reveal', required: false, description: '1 to reveal a withheld prediction; super administrator only. Audited as prediction.revealed' })
  @ApiOkResponse({ type: ComplaintRecordDto })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'office staff (reviewer, department admin) or super administrator only; reveal is for the super administrator; outside the caller\'s office' })
  @ApiNotFoundResponse()
  get(
    @Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Query('reveal') reveal?: string,
  ): Promise<ComplaintRecord> {
    const wantsReveal = reveal === '1';
    if (wantsReveal && actor.role !== 'superadmin') throw new ForbiddenError(REVEAL_SUPERADMIN_ONLY);
    return wantsReveal ? this.complaints.revealRecord(id, actor) : this.complaints.getRecordFor(id, actor);
  }

  @Post(':id/prediction')
  @HttpCode(201)
  @RequireActor('reviewer', 'department_admin', 'superadmin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Retry the prediction for a complaint that has none (e.g. the ML service was down at submission); such complaints belong to the fallback office' })
  @ApiCreatedResponse({ type: ComplaintRecordDto })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'office staff (reviewer, department admin) or super administrator only; outside the caller\'s office' })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'complaint already has a prediction' })
  @ApiResponse({ status: 502, description: 'ML response rejected (contract, consistency)' })
  @ApiResponse({ status: 503, description: 'ML service unavailable' })
  retry(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor): Promise<ComplaintRecord> {
    return this.complaints.retryPrediction(id, actor);
  }
}
