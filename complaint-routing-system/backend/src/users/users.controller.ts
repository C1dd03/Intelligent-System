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
  'reviewers only: the seeded department this reviewer sees and decides complaints for (the fallback "Needs Manual Review" '
  + 'receives what the model could not route). Null or absent = not scoped (an unscoped reviewer sees every department)';

export class CreateUserDto {
  @ApiProperty({ pattern: '^[a-z0-9._-]{3,64}$', example: 'reviewer1' }) @IsString() username!: string;
  @ApiProperty({ example: 'Reviewer One', description: '1 to 100 characters' }) @IsString() display_name!: string;
  @ApiProperty({ enum: ['submitter', 'reviewer', 'admin'], description: 'admins may create submitter and reviewer accounts; superadmins also admin accounts; superadmin accounts only with the command-line tool (403)' }) @IsString() role!: string;
  @ApiProperty({ format: 'password', description: 'initial password, 12 to 128 characters, not equal to the username' }) @IsString() password!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Sanitation Department', description: DEPARTMENT_DESCRIPTION })
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() department_name?: string | null;
}

export class UpdateUserDto {
  @ApiPropertyOptional() @IsOptional() @IsString() display_name?: string;
  @ApiPropertyOptional({ enum: ['submitter', 'reviewer', 'admin'], description: 'changing a scoped reviewer to another role clears the department; admins assign submitter or reviewer only, superadmins also admin' }) @IsOptional() @IsString() role?: string;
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
@RequireActor('admin')
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'admin or superadmin only; an admin managing an admin account, or anyone touching a superadmin account (command-line only)' })
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List accounts (admin)' })
  @ApiOkResponse({ type: UserViewDto, isArray: true })
  list(): Promise<UserView[]> {
    return this.users.list();
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Create an account with an initial password (admin); there is no self-registration' })
  @ApiCreatedResponse({ type: UserViewDto })
  @ApiBadRequestResponse({ description: 'username, display name, role, password or department rule broken (a department needs role reviewer and a seeded name)' })
  @ApiConflictResponse({ description: 'username already exists' })
  create(@Body() body: CreateUserDto, @CurrentActor() admin: Actor): Promise<UserView> {
    return this.users.create(admin, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change display name, role, active flag or department (admin); users are never deleted' })
  @ApiOkResponse({ type: UserViewDto })
  @ApiBadRequestResponse({ description: 'empty body, invalid value, a department on a non-reviewer, or an admin changing their own role / deactivating themselves' })
  @ApiNotFoundResponse()
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: UpdateUserDto, @CurrentActor() admin: Actor): Promise<UserView> {
    return this.users.update(admin, id, body);
  }

  @Post(':id/password')
  @HttpCode(204)
  @ApiOperation({ summary: 'Reset a user\'s password (admin)' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'password rule broken' })
  @ApiNotFoundResponse()
  async resetPassword(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: ResetPasswordDto, @CurrentActor() admin: Actor): Promise<void> {
    await this.users.resetPassword(admin, id, body.new_password);
  }
}
