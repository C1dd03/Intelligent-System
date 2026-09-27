/**
 * Access tokens (decision F2): HS256 JWTs signed with JWT_SECRET, issuer
 * `complaint-routing-backend`, claims sub (user_id), iat, exp; 8 hours.
 * Sent as `Authorization: Bearer <token>`. No refresh tokens, no cookies.
 * The secret, algorithm and issuer are passed explicitly on every call.
 */
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { UnauthenticatedError } from '../common/errors';

export const AUTH_SECRET = 'AUTH_SECRET';
export const TOKEN_ISSUER = 'complaint-routing-backend';
export const ACCESS_TOKEN_TTL_SECONDS = 28800;

export interface AccessToken {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
}

@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService, @Inject(AUTH_SECRET) private readonly secret: string) {}

  /** `ttlSeconds` exists for tests (a negative value yields an already-expired token); production uses the default. */
  sign(userId: string, ttlSeconds: number = ACCESS_TOKEN_TTL_SECONDS): AccessToken {
    const access_token = this.jwt.sign({}, {
      secret: this.secret, algorithm: 'HS256', issuer: TOKEN_ISSUER, subject: userId, expiresIn: ttlSeconds,
    });
    return { access_token, token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_SECONDS };
  }

  /** Returns the user_id, or throws 401 `invalid or expired token`. */
  verify(token: string): string {
    try {
      const payload = this.jwt.verify<{ sub?: unknown }>(token, { secret: this.secret, algorithms: ['HS256'], issuer: TOKEN_ISSUER });
      if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('no subject');
      return payload.sub;
    } catch {
      throw new UnauthenticatedError('invalid or expired token');
    }
  }
}
