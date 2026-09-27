import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';

import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginLimiter } from './login-limiter';
import { AUTH_SECRET, TokenService } from './token.service';

/**
 * Authentication (roadmap step 4). AUTH_SECRET is provided from the
 * configuration; it is validated in main.ts (assertJwtSecret) before the
 * server listens, not here, so the OpenAPI export and the tests can build the
 * app without a production secret.
 */
@Module({
  imports: [JwtModule.register({}), AuditModule, UsersModule],
  controllers: [AuthController],
  providers: [
    { provide: AUTH_SECRET, inject: [ConfigService], useFactory: (config: ConfigService): string => config.get<string>('jwtSecret', '') },
    TokenService,
    LoginLimiter,
    AuthService,
  ],
  exports: [TokenService, AUTH_SECRET],
})
export class AuthModule {}
