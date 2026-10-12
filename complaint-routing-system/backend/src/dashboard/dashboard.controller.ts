import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';

import { RequireActor } from '../common/actor';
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
  @ApiProperty({ description: 'all complaints' }) complaints!: number;
  @ApiProperty({ description: 'complaints with at least one review' }) reviewed!: number;
  @ApiProperty({ description: 'complaints - reviewed' }) pending!: number;
  @ApiProperty({ type: DecisionCountsDto, description: 'counts over the latest review per complaint, by stored decision; includes blind labels (= with_suggestion_shown + blind_labels)' }) decisions!: DecisionCountsDto;
  @ApiProperty({ type: BlindLabelCountsDto, description: 'latest reviews made without seeing the suggestion (suggestion_shown = false)' }) blind_labels!: BlindLabelCountsDto;
  @ApiProperty({ type: DecisionCountsDto, description: 'latest reviews made with the suggestion visible (suggestion_shown = true)' }) with_suggestion_shown!: DecisionCountsDto;
  @ApiProperty({ type: Number, nullable: true, description: 'latest reviews with override = true / latest reviews, 4 decimals; null when there are none. The share of reviewed complaints where the reviewer changed the category or department; NOT a model accuracy figure' }) override_rate!: number | null;
  @ApiProperty({ description: 'rows in blind_assignments' }) blind_assigned!: number;
  @ApiProperty({ description: 'latest reviews with excluded = true' }) excluded!: number;
  @ApiProperty({ description: 'rows in dataset_versions' }) dataset_versions!: number;
  @ApiProperty({ type: String, isArray: true, description: 'distinct predictions.model_version, sorted' }) model_versions_seen!: string[];
  @ApiProperty({ type: CategoryCountsDto, isArray: true, description: 'all 10 categories sorted by name' }) by_category!: CategoryCountsDto[];
}

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardRepository) {}

  @Get('summary')
  @RequireActor('reviewer', 'admin')
  @ApiOperation({ summary: 'Read-only aggregates: queue size, decisions over the latest review per complaint, override rate, per-category counts. Contains no complaint text and no model-performance figure.' })
  @ApiOkResponse({ type: DashboardSummaryDto })
  @ApiUnauthorizedResponse()
  @ApiForbiddenResponse({ description: 'reviewer or admin only' })
  summary(): Promise<DashboardSummary> {
    return this.dashboard.summary();
  }
}
