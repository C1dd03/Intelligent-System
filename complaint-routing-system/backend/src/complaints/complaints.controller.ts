import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiQuery, ApiResponse, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentActor, OptionalActor, RequireActor } from '../common/actor';
import { Actor } from '../users/users.repository';
import { ComplaintsService } from './complaints.service';
import { ComplaintRecordDto, ListComplaintsQuery, SubmitComplaintDto, SubmitResultDto } from './dto';
import { ComplaintRecord, SubmitResult } from './record';

const ACTOR_HEADER_DOC = {
  name: 'X-Actor-Id',
  description: 'users.user_id of the caller. Development identity placeholder until roadmap step 4 (JWT); not authentication.',
};

@ApiTags('complaints')
@Controller('complaints')
export class ComplaintsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Post()
  @HttpCode(201)
  @OptionalActor()
  @ApiOperation({ summary: 'Submit a complaint: stored exactly as typed, scored by the unchanged model, prediction stored as an immutable record' })
  @ApiHeader({ ...ACTOR_HEADER_DOC, required: false })
  @ApiCreatedResponse({ type: SubmitResultDto, description: 'always 201 once the complaint is stored; prediction_error explains a missing prediction' })
  @ApiBadRequestResponse({ description: 'blank text, text over the limit, unknown channel, unknown field' })
  @ApiUnauthorizedResponse({ description: 'X-Actor-Id present but unknown' })
  submit(@Body() body: SubmitComplaintDto, @CurrentActor() actor: Actor | null): Promise<SubmitResult> {
    return this.complaints.submit(body, actor);
  }

  @Get()
  @ApiOperation({ summary: 'List complaint records, newest first; the prediction is withheld for blind, unreviewed complaints' })
  @ApiQuery({ name: 'status', required: false, enum: ['pending', 'reviewed', 'all'] })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1..500, default 50' })
  @ApiOkResponse({ type: ComplaintRecordDto, isArray: true })
  list(@Query() query: ListComplaintsQuery): Promise<ComplaintRecord[]> {
    return this.complaints.list(query.status ?? 'pending', query.limit ?? 50);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One complaint record; ?reveal=1 shows a withheld prediction' })
  @ApiQuery({ name: 'reveal', required: false, description: '1 to reveal a withheld prediction' })
  @ApiOkResponse({ type: ComplaintRecordDto })
  @ApiNotFoundResponse()
  get(@Param('id', new ParseUUIDPipe()) id: string, @Query('reveal') reveal?: string): Promise<ComplaintRecord> {
    return this.complaints.getRecord(id, reveal === '1');
  }

  @Post(':id/prediction')
  @HttpCode(201)
  @RequireActor('reviewer', 'admin')
  @ApiOperation({ summary: 'Retry the prediction for a complaint that has none (e.g. the ML service was down at submission)' })
  @ApiHeader({ ...ACTOR_HEADER_DOC, required: true })
  @ApiCreatedResponse({ type: ComplaintRecordDto })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'reviewer or admin only' })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'complaint already has a prediction' })
  @ApiResponse({ status: 502, description: 'ML response rejected (contract, consistency)' })
  @ApiResponse({ status: 503, description: 'ML service unavailable' })
  retry(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor): Promise<ComplaintRecord> {
    return this.complaints.retryPrediction(id, actor);
  }
}
