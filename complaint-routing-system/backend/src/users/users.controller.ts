import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, ValidateIf } from 'class-validator';

import { CurrentActor, RequireActor } from '../common/actor';
import { Actor, UserView } from './users.repository';
import { UsersService } from './users.service';

const DEPARTMENT_DESCRIPTION =
  'office staff (roles reviewer and department_admin) only: the office (a seeded department) whose complaints this account works; '
  + 'the fallback "Needs Manual Review" receives what the model could not route. Required for a new account. Null only on reviewers '
  + 'from before offices were required (they see every office)';

export class CreateUserDto {
  @ApiProperty({ pattern: '^[a-z0-9._-]{3,64}$', example: 'juan.publicworks' }) @IsString() username!: string;
  @ApiProperty({ example: 'Juan Dela Cruz', description: '1 to 100 characters' }) @IsString() display_name!: string;
  @ApiProperty({ enum: ['department_admin', 'reviewer'], description: 'both need department_name. Only the super administrator creates accounts, department admins and reviewers (a department admin: 403); super administrators are created with the command-line tool (403); the administrator role is retired and public users need no account (400)' }) @IsString() role!: string;
  @ApiProperty({ format: 'password', description: 'initial password, 12 to 128 characters, not equal to the username' }) @IsString() password!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Sanitation Department', description: DEPARTMENT_DESCRIPTION })
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() department_name?: string | null;
}

export class UpdateUserDto {
  @ApiPropertyOptional() @IsOptional() @IsString() display_name?: string;
  @ApiPropertyOptional({ enum: ['department_admin', 'reviewer'], description: 'super administrator only: switches office staff between department admin and reviewer, or turns an older account (administrator or public user) into office staff (needs department_name); no account is changed to the retired administrator role or to submitter (400)' }) @IsOptional() @IsString() role?: string;
  @ApiPropertyOptional({ description: 'false deactivates the account; existing tokens stop working at once' }) @IsOptional() @IsBoolean() is_active?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true, description: `${DEPARTMENT_DESCRIPTION}; null clears it` })
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() department_name?: string | null;
}

export class ResetPasswordDto {
  @ApiProperty({ format: 'password' }) @IsString() new_password!: string;
}

export class UserViewDto {
  @ApiProperty({ format: 'uuid' }) user_id!: string;
  @ApiProperty() username!: string;
  @ApiProperty() display_name!: string;
  @ApiProperty({ enum: ['submitter', 'reviewer', 'admin', 'superadmin', 'department_admin'] }) role!: string;
  @ApiProperty({ type: String, nullable: true, description: DEPARTMENT_DESCRIPTION }) department_name!: string | null;
  @ApiProperty() is_active!: boolean;
  @ApiProperty({ description: 'the hash itself is never returned' }) has_password!: boolean;
  @ApiProperty({ format: 'date-time' }) created_at_utc!: string;
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
@RequireActor('superadmin', 'department_admin')
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'the super administrator, or a department admin for the existing reviewers of their own office (no creating or reactivating accounts); nobody changes a super administrator account here (command-line only)' })
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List accounts: every account for the super administrator, the accounts of their own office for a department admin' })
  @ApiOkResponse({ type: UserViewDto, isArray: true })
  list(@CurrentActor() actor: Actor): Promise<UserView[]> {
    return this.users.list(actor);
  }

  @Post()
  @HttpCode(201)
  @RequireActor('superadmin')   // only the super administrator creates accounts, for now: refused before the body is read
  @ApiOperation({ summary: 'Create a department admin or reviewer with an initial password (super administrator only); there is no self-registration, and complainants need no account' })
  @ApiCreatedResponse({ type: UserViewDto })
  @ApiBadRequestResponse({ description: 'username, display name, role, password or department rule broken (office staff need a seeded department; other roles carry none); role submitter (public users need no account)' })
  @ApiConflictResponse({ description: 'username already exists' })
  create(@Body() body: CreateUserDto, @CurrentActor() admin: Actor): Promise<UserView> {
    return this.users.create(admin, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change display name, role, active flag or office (super administrator), or the display name of a reviewer of their own office and deactivating it (department admin; reactivating is for the super administrator); users are never deleted' })
  @ApiOkResponse({ type: UserViewDto })
  @ApiBadRequestResponse({ description: 'empty body, invalid value, a department on an account that is not office staff, or an admin changing their own role / deactivating themselves' })
  @ApiNotFoundResponse()
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: UpdateUserDto, @CurrentActor() admin: Actor): Promise<UserView> {
    return this.users.update(admin, id, body);
  }

  @Post(':id/password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Reset a user\'s password (super administrator; a department admin for the reviewers of their own office)' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'password rule broken' })
  @ApiNotFoundResponse()
  async resetPassword(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: ResetPasswordDto, @CurrentActor() admin: Actor): Promise<void> {
    await this.users.resetPassword(admin, id, body.new_password);
  }
}
