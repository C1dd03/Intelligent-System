import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';

import { RoutingService } from '../routing/routing.service';

export class DepartmentDto {
  @ApiProperty({ example: 'Public Works Department' }) name!: string;
  @ApiProperty({ example: 'publicworks@example.org' }) contact_email!: string;
  @ApiProperty({ description: 'true for exactly one department: Needs Manual Review' }) is_fallback!: boolean;
}

@ApiTags('reference')
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly routing: RoutingService) {}

  @Get()
  @ApiOperation({ summary: 'Departments with contacts (read-only; seeded from src/routing.py), sorted by name' })
  @ApiOkResponse({ type: DepartmentDto, isArray: true })
  async list(): Promise<DepartmentDto[]> {
    return (await this.routing.snapshot()).departments.map((d) => ({ ...d }));
  }
}
