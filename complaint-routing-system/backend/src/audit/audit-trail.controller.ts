/**
 * GET /api/audit (superadmin only): the append-only audit trail, newest first,
 * for system-wide oversight. Read-only; there is still no update or delete.
 * Audit details never contain complaint text or password material
 * (AuditService refuses those keys), and this view adds only the acting
 * account's username.
 */
import { Controller, Get, Injectable, Query } from '@nestjs/common';
import {
  ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

import { RequireActor } from '../common/actor';
import { DatabaseService } from '../database/database.service';

export class AuditQuery {
  @ApiPropertyOptional({ type: Number, default: 100, minimum: 1, maximum: 500 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
  limit?: number;

  @ApiPropertyOptional({ format: 'date-time', description: 'only entries strictly older than this time' })
  @IsOptional() @IsDateString()
  before?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'paging: only entries listed after this one (pass the last audit_id of the previous page)' })
  @IsOptional() @IsUUID()
  before_id?: string;

  @ApiPropertyOptional({ example: 'user.updated', description: 'exact action name' })
  @IsOptional() @IsString() @MaxLength(64) @Matches(/^[a-z_]+\.[a-z_]+$/)
  action?: string;

  @ApiPropertyOptional({ description: 'exact entity id (a complaint, review, user or dataset version id)' })
  @IsOptional() @IsString() @MaxLength(64)
  entity_id?: string;
}

export class AuditEntryDto {
  @ApiProperty({ format: 'uuid' }) audit_id!: string;
  @ApiProperty({ format: 'date-time' }) occurred_at_utc!: string;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) actor_user_id!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'the acting account; null for anonymous submissions and command-line actions' }) actor_username!: string | null;
  @ApiProperty({ example: 'review.recorded' }) action!: string;
  @ApiProperty({ example: 'review' }) entity_type!: string;
  @ApiProperty({ type: String, nullable: true }) entity_id!: string | null;
  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true, description: 'never complaint text or password material' }) details!: Record<string, unknown> | null;
}

export interface AuditEntry {
  audit_id: string;
  occurred_at_utc: string;
  actor_user_id: string | null;
  actor_username: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
}

@Injectable()
export class AuditTrailService {
  constructor(private readonly db: DatabaseService) {}

  async list(query: AuditQuery): Promise<AuditEntry[]> {
    const conditions: string[] = [];
    const values: unknown[] = [query.limit ?? 100];
    if (query.before) { values.push(query.before); conditions.push(`a.occurred_at_utc < $${values.length}`); }
    // keyset on (time, id): entries of one transaction share a timestamp, and the ISO time is rounded to ms
    if (query.before_id) {
      values.push(query.before_id);
      conditions.push(`(a.occurred_at_utc, a.audit_id) < (SELECT p.occurred_at_utc, p.audit_id FROM audit_log p WHERE p.audit_id = $${values.length})`);
    }
    if (query.action) { values.push(query.action); conditions.push(`a.action = $${values.length}`); }
    if (query.entity_id) { values.push(query.entity_id); conditions.push(`a.entity_id = $${values.length}`); }
    const { rows } = await this.db.query<AuditEntry & { occurred_at_utc: Date }>(
      `SELECT a.audit_id, a.occurred_at_utc, a.actor_user_id, u.username AS actor_username, a.action, a.entity_type, a.entity_id, a.details
       FROM audit_log a LEFT JOIN users u ON u.user_id = a.actor_user_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY a.occurred_at_utc DESC, a.audit_id DESC LIMIT $1`,
      values,
    );
    return rows.map((r) => ({ ...r, occurred_at_utc: new Date(r.occurred_at_utc).toISOString() }));
  }
}

@ApiTags('audit')
@ApiBearerAuth()
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'superadmin only' })
@RequireActor('superadmin')
@Controller('audit')
export class AuditTrailController {
  constructor(private readonly trail: AuditTrailService) {}

  @Get()
  @ApiOperation({ summary: 'The audit trail, newest first (superadmin only): who did what, when; read-only' })
  @ApiOkResponse({ type: AuditEntryDto, isArray: true })
  list(@Query() query: AuditQuery): Promise<AuditEntry[]> {
    return this.trail.list(query);
  }
}
