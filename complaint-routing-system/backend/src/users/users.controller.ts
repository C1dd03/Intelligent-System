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
  'office admins (role reviewer) only: the office (a seeded department) whose complaints this account works; the fallback '
  + '"Needs Manual Review" receives what the model could not route. Required for a new office admin. Null only on accounts from '
  + 'before offices were required (they see every office)';

export class CreateUserDto {
  @ApiProperty({ pattern: '^[a-z0-9._-]{3,64}$', example: 'juan.publicworks' }) @IsString() username!: string;
  @ApiProperty({ example: 'Juan Dela Cruz', description: '1 to 100 characters' }) @IsString() display_name!: string;
  @ApiProperty({ enum: ['reviewer'], description: 'reviewer = office admin, with department_name. The super administrator creates office admins; super administrators are created with the command-line tool (403); the administrator role is retired and public users need no account (400)' }) @IsString() role!: string;
  @ApiProperty({ format: 'password', description: 'initial password, 12 to 128 characters, not equal to the username' }) @IsString() password!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Sanitation Department', description: DEPARTMENT_DESCRIPTION })
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() department_name?: string | null;
}

export class UpdateUserDto {
  @ApiPropertyOptional() @IsOptional() @IsString() display_name?: string;
  @ApiPropertyOptional({ enum: ['reviewer'], description: 'reviewer = office admin (needs department_name): turns an older account (administrator or public user) into an office admin; no account is changed to the retired administrator role or to submitter (400)' }) @IsOptional() @IsString() role?: string;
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
  @ApiProperty({ enum: ['submitter', 'reviewer', 'admin', 'superadmin'] }) role!: string;
  @ApiProperty({ type: String, nullable: true, description: DEPARTMENT_DESCRIPTION }) department_name!: string | null;
  @ApiProperty() is_active!: boolean;
  @ApiProperty({ description: 'the hash itself is never returned' }) has_password!: boolean;
  @ApiProperty({ format: 'date-time' }) created_at_utc!: string;
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
@RequireActor('superadmin')
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'super administrator only; nobody changes a super administrator account here (command-line only)' })
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List accounts (super administrator)' })
  @ApiOkResponse({ type: UserViewDto, isArray: true })
  list(): Promise<UserView[]> {
    return this.users.list();
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Create an office admin with an initial password (super administrator); there is no self-registration, and complainants need no account' })
  @ApiCreatedResponse({ type: UserViewDto })
  @ApiBadRequestResponse({ description: 'username, display name, role, password or department rule broken (a department needs role reviewer and a seeded name); role submitter (public users need no account)' })
  @ApiConflictResponse({ description: 'username already exists' })
  create(@Body() body: CreateUserDto, @CurrentActor() admin: Actor): Promise<UserView> {
    return this.users.create(admin, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change display name, role, active flag or office (super administrator); users are never deleted' })
  @ApiOkResponse({ type: UserViewDto })
  @ApiBadRequestResponse({ description: 'empty body, invalid value, a department on a non-reviewer, or an admin changing their own role / deactivating themselves' })
  @ApiNotFoundResponse()
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: UpdateUserDto, @CurrentActor() admin: Actor): Promise<UserView> {
    return this.users.update(admin, id, body);
  }

  @Post(':id/password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Reset a user\'s password (super administrator)' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'password rule broken' })
  @ApiNotFoundResponse()
  async resetPassword(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: ResetPasswordDto, @CurrentActor() admin: Actor): Promise<void> {
    await this.users.resetPassword(admin, id, body.new_password);
  }
}
