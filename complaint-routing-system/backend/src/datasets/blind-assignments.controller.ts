import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CurrentActor, RequireActor } from '../common/actor';
import { ComplaintRecordDto } from '../complaints/dto';
import { ComplaintRecord } from '../complaints/record';
import { ComplaintsService } from '../complaints/complaints.service';
import { Actor } from '../users/users.repository';
import { ASSIGN_AFTER_REVIEW, ASSIGN_WITHOUT_PREDICTION, BlindAssignmentsService, SampleResult } from './blind-assignments.service';
import { SampleBlindDto, SampleResultDto } from './dto';

/** The part of the HTTP response this controller touches (no framework types needed). */
interface StatusResponse {
  status(code: number): unknown;
}

@ApiTags('blind labelling')
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'super administrator only' })
@RequireActor('superadmin')
@Controller()
export class BlindAssignmentsController {
  constructor(private readonly blind: BlindAssignmentsService, private readonly complaints: ComplaintsService) {}

  @Post('complaints/:id/blind')
  @HttpCode(201)
  @ApiOperation({ summary: 'Assign one complaint to blind labelling: reviewers then decide without seeing the suggestion' })
  @ApiCreatedResponse({ type: ComplaintRecordDto, description: 'assigned now; the record as the super administrator sees it (prediction withheld)' })
  @ApiOkResponse({ type: ComplaintRecordDto, description: 'already assigned; nothing changed' })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: `${ASSIGN_AFTER_REVIEW}; ${ASSIGN_WITHOUT_PREDICTION}` })
  async assign(
    @Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Res({ passthrough: true }) res: StatusResponse,
  ): Promise<ComplaintRecord> {
    const created = await this.blind.assign(id, actor);
    if (!created) res.status(200);
    return this.complaints.getRecord(id, false);
  }

  @Post('blind-assignments/sample')
  @HttpCode(201)
  @ApiOperation({ summary: 'Assign a uniform random sample of eligible complaints (a prediction, no review, not yet assigned) to blind labelling' })
  @ApiCreatedResponse({ type: SampleResultDto })
  @ApiBadRequestResponse({ description: 'count must be an integer from 1 to 500' })
  sample(@Body() body: SampleBlindDto, @CurrentActor() actor: Actor): Promise<SampleResult> {
    return this.blind.sample(body.count, actor);
  }
}
