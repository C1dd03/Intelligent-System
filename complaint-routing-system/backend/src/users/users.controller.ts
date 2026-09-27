import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';

import { CurrentActor, RequireActor } from '../common/actor';
import { Actor, UserView } from './users.repository';
import { UsersService } from './users.service';

export class CreateUserDto {
  @ApiProperty({ pattern: '^[a-z0-9._-]{3,64}$', example: 'reviewer1' }) @IsString() username!: string;
  @ApiProperty({ example: 'Reviewer One', description: '1 to 100 characters' }) @IsString() display_name!: string;
  @ApiProperty({ enum: ['submitter', 'reviewer', 'admin'] }) @IsString() role!: string;
  @ApiProperty({ format: 'password', description: 'initial password, 12 to 128 characters, not equal to the username' }) @IsString() password!: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional() @IsOptional() @IsString() display_name?: string;
  @ApiPropertyOptional({ enum: ['submitter', 'reviewer', 'admin'] }) @IsOptional() @IsString() role?: string;
  @ApiPropertyOptional({ description: 'false deactivates the account; existing tokens stop working at once' }) @IsOptional() @IsBoolean() is_active?: boolean;
}

export class ResetPasswordDto {
  @ApiProperty({ format: 'password' }) @IsString() new_password!: string;
}

export class UserViewDto {
  @ApiProperty({ format: 'uuid' }) user_id!: string;
  @ApiProperty() username!: string;
  @ApiProperty() display_name!: string;
  @ApiProperty({ enum: ['submitter', 'reviewer', 'admin'] }) role!: string;
  @ApiProperty() is_active!: boolean;
  @ApiProperty({ description: 'the hash itself is never returned' }) has_password!: boolean;
  @ApiProperty({ format: 'date-time' }) created_at_utc!: string;
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
@RequireActor('admin')
@ApiUnauthorizedResponse()
@ApiForbiddenResponse({ description: 'admin only' })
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
  @ApiBadRequestResponse({ description: 'username, display name, role or password rule broken' })
  @ApiConflictResponse({ description: 'username already exists' })
  create(@Body() body: CreateUserDto, @CurrentActor() admin: Actor): Promise<UserView> {
    return this.users.create(admin, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change display name, role or active flag (admin); users are never deleted' })
  @ApiOkResponse({ type: UserViewDto })
  @ApiBadRequestResponse({ description: 'empty body, invalid value, or an admin changing their own role / deactivating themselves' })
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
