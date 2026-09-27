import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';

import { RoutingService } from '../routing/routing.service';

export class CategoryEntryDto {
  @ApiProperty({ example: 'Road Infrastructure' }) category!: string;
  @ApiProperty({ example: 'Public Works Department', description: 'the routing table entry (src/routing.py)' }) department!: string;
}

@ApiTags('reference')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly routing: RoutingService) {}

  @Get()
  @ApiOperation({ summary: 'The 10 categories and the department each routes to (read-only; seeded from src/routing.py)' })
  @ApiOkResponse({ type: CategoryEntryDto, isArray: true })
  async list(): Promise<CategoryEntryDto[]> {
    return (await this.routing.snapshot()).categoryEntries();
  }
}
