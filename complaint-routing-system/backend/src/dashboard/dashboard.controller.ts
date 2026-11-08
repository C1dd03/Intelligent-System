import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';

import { CurrentActor, RequireActor } from '../common/actor';
import { ComplaintsService } from '../complaints/complaints.service';
import { Actor } from '../users/users.repository';
import { DashboardRepository, DashboardSummary } from './dashboard.repository';

export class DecisionCountsDto {
  @ApiProperty() confirmed!: number;
  @ApiProperty() corrected!: number;
  @ApiProperty() referred!: number;
}

export class BlindLabelCountsDto {
  @ApiProperty({ description: 'blind label equal to the hidden suggestion (stored as confirmed); an independent human label, not a confirmation of a visible suggestion' }) matched!: number;
  @ApiProperty({ description: 'blind label different from the hidden suggestion (stored as corrected)' }) differed!: number;
  @ApiProperty({ description: 'referred without seeing the suggestion' }) referred!: number;
}

export class CategoryCountsDto {
  @ApiProperty({ example: 'Road Infrastructure' }) category!: string;
  @ApiProperty({ description: 'complaints whose latest prediction has this category' }) predicted!: number;
  @ApiProperty({ description: 'complaints whose latest review has this final_category' }) final!: number;
}

export class DashboardSummaryDto {
  @ApiProperty({ type: String, nullable: true, example: 'Public Works Department', description: 'the office these figures cover (office staff: their own office, enforced here); null = every office (the super administrator)' }) department!: string | null;
  @ApiProperty({ description: 'the complaints covered: all of them for the super administrator; for an office those that are with it now (its queue and the complaints it decided last)' }) complaints!: number;
  @ApiProperty({ description: 'complaints whose latest review is a decision (anything but a forward)' }) reviewed!: number;
  @ApiProperty({ description: 'complaints - reviewed: waiting for an office (no review yet, or forwarded)' }) pending!: number;
  @ApiProperty({ description: 'of the pending: forwarded and waiting at the receiving office (for an office: forwarded to it)' }) forwarded!: number;
  @ApiProperty({ description: 'latest decision rejected: not a valid complaint (kept, never exported)' }) rejected!: number;
  @ApiProperty({ type: DecisionCountsDto, description: 'counts over the latest review per complaint, by stored decision; includes blind labels (= with_suggestion_shown + blind_labels)' }) decisions!: DecisionCountsDto;
  @ApiProperty({ type: BlindLabelCountsDto, description: 'latest reviews made without seeing the suggestion (suggestion_shown = false)' }) blind_labels!: BlindLabelCountsDto;
  @ApiProperty({ type: DecisionCountsDto, description: 'latest reviews made with the suggestion visible (suggestion_shown = true)' }) with_suggestion_shown!: DecisionCountsDto;
  @ApiProperty({ type: Number, nullable: true, description: 'latest confirmed/corrected/referred reviews with override = true / those reviews, 4 decimals; null when there are none. The share of reviewed complaints where the reviewer changed the category or department; NOT a model accuracy figure' }) override_rate!: number | null;
  @ApiProperty({ description: 'the covered complaints assigned to blind labelling' }) blind_assigned!: number;
  @ApiProperty({ description: 'latest reviews with excluded = true' }) excluded!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'rows in dataset_versions (system-wide); null for an office' }) dataset_versions!: number | null;
  @ApiProperty({ type: String, isArray: true, description: 'distinct predictions.model_version of the covered complaints, sorted' }) model_versions_seen!: string[];
  @ApiProperty({ type: CategoryCountsDto, isArray: true, description: 'all 10 categories sorted by name' }) by_category!: CategoryCountsDto[];
}

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardRepository,
    private readonly complaints: ComplaintsService,
  ) {}

  @Get('summary')
  @RequireActor('reviewer', 'department_admin', 'superadmin')
  @ApiOperation({ summary: 'Read-only aggregates: queue size, decisions over the latest review per complaint, override rate, per-category counts. Office staff get the figures of their own office only (the complaints that are with it now); the super administrator those of every office. Contains no complaint text and no model-performance figure.' })
  @ApiOkResponse({ type: DashboardSummaryDto })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'office staff (reviewer, department admin) or super administrator only' })
  async summary(@CurrentActor() actor: Actor): Promise<DashboardSummary> {
    // the same office rule as the complaint lists: the super administrator sees every office
    return this.dashboard.summary(await this.complaints.scopeOf(actor));
  }
}
