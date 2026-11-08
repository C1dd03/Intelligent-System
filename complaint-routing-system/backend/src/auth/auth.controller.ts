import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiResponse, ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsString } from 'class-validator';

import { CurrentActor, RequireActor } from '../common/actor';
import { Actor } from '../users/users.repository';
import { AuthService, LoginResult } from './auth.service';

export class LoginDto {
  @ApiProperty({ example: 'reviewer1' }) @IsString() username!: string;
  @ApiProperty({ format: 'password' }) @IsString() password!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ format: 'password' }) @IsString() current_password!: string;
  @ApiProperty({ format: 'password', description: '12 to 128 characters, not equal to the username' }) @IsString() new_password!: string;
}

export class ActorDto {
  @ApiProperty({ format: 'uuid' }) user_id!: string;
  @ApiProperty() username!: string;
  @ApiProperty() display_name!: string;
  @ApiProperty({ enum: ['submitter', 'reviewer', 'admin', 'superadmin', 'department_admin'] }) role!: string;
  @ApiProperty({ type: String, nullable: true, description: 'the department a reviewer is scoped to (sees and decides its complaints only); null for admins, submitters and unscoped reviewers' })
  department_name!: string | null;
}

export class LoginResultDto {
  @ApiProperty({ description: 'HS256 JWT; send as Authorization: Bearer <token>' }) access_token!: string;
  @ApiProperty({ example: 'Bearer' }) token_type!: string;
  @ApiProperty({ example: 28800, description: 'seconds (8 hours)' }) expires_in!: number;
  @ApiProperty({ type: ActorDto }) user!: ActorDto;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Log in with username and password; returns an 8-hour bearer token' })
  @ApiOkResponse({ type: LoginResultDto })
  @ApiUnauthorizedResponse({ description: 'invalid username or password (same answer for unknown user, inactive account, wrong password)' })
  @ApiResponse({ status: 429, description: 'too many failed logins for this username; try again after 15 minutes' })
  login(@Body() body: LoginDto): Promise<LoginResult> {
    return this.auth.login(body.username, body.password);
  }

  @Get('me')
  @RequireActor()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The logged-in user' })
  @ApiOkResponse({ type: ActorDto })
  @ApiUnauthorizedResponse()
  me(@CurrentActor() actor: Actor): Actor {
    return actor;
  }

  @Post('password')
  @HttpCode(204)
  @RequireActor()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change the own password (tokens already issued stay valid until they expire)' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'current password is incorrect, or the new password breaks the policy' })
  @ApiUnauthorizedResponse()
  async changePassword(@Body() body: ChangePasswordDto, @CurrentActor() actor: Actor): Promise<void> {
    await this.auth.changePassword(actor, body.current_password, body.new_password);
  }
}
