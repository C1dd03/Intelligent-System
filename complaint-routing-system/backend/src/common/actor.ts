/**
 * Identity and access (decisions F2 and F4).
 *
 * The caller sends `Authorization: Bearer <token>`, an HS256 JWT issued by
 * POST /api/auth/login. ActorGuard verifies the token (TokenService), re-reads
 * the user from the database on every request (so deactivation and role
 * changes apply at once), requires the account to be active, enforces the
 * roles a route declares, and attaches the actor to the request. Controllers
 * read it with `@CurrentActor()` and never touch the header.
 *
 *   @RequireActor()                         any active, logged-in user
 *   @RequireActor('reviewer','superadmin')  one of these roles (reviewer, super
 *                                           administrator); no role hierarchy: a
 *                                           department admin is listed where allowed
 *   @OptionalActor()                  token optional; when present it must be valid
 *   (no decorator)                    public; no actor is resolved
 *
 * Failures: missing token on a required route 401 `missing bearer token`;
 * malformed, expired or wrongly signed token, unknown or inactive user 401;
 * disallowed role 403. There is no other identity source: the step 3
 * development header X-Actor-Id grants nothing.
 */
import {
  CanActivate, createParamDecorator, CustomDecorator, ExecutionContext, Injectable, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { IncomingMessage } from 'node:http';

import { TokenService } from '../auth/token.service';
import { roleSatisfies } from '../users/account-rules';
import { Actor, ActorRole, UsersRepository } from '../users/users.repository';
import { ForbiddenError, UnauthenticatedError } from './errors';

const ACTOR_POLICY = 'actor-policy';

export interface ActorPolicy {
  required: boolean;
  roles: ActorRole[];
}

export const RequireActor = (...roles: ActorRole[]): CustomDecorator<string> =>
  SetMetadata<string, ActorPolicy>(ACTOR_POLICY, { required: true, roles });

export const OptionalActor = (): CustomDecorator<string> =>
  SetMetadata<string, ActorPolicy>(ACTOR_POLICY, { required: false, roles: [] });

/** The HTTP request as this module sees it (no framework types needed). */
export type RequestWithActor = IncomingMessage & { actor?: Actor | null };

export const CurrentActor = createParamDecorator((_data: unknown, context: ExecutionContext): Actor | null => {
  const request = context.switchToHttp().getRequest<RequestWithActor>();
  return request.actor ?? null;
});

/** The token from `Authorization: Bearer <token>`, or null when the header is absent or not a bearer scheme. */
export function bearerToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string') return null;
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(value);
  return match ? match[1] : null;
}

@Injectable()
export class ActorGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly users: UsersRepository,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<ActorPolicy | undefined>(ACTOR_POLICY, [
      context.getHandler(), context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<RequestWithActor>();
    request.actor = null;
    if (!policy) return true;

    const token = bearerToken(request.headers.authorization);
    if (!token) {
      if (!policy.required) return true;
      throw new UnauthenticatedError('missing bearer token');
    }

    const userId = this.tokens.verify(token);
    const account = await this.users.findById(userId);
    if (!account || !account.is_active) throw new UnauthenticatedError('unknown or inactive user');
    const actor: Actor = {
      user_id: account.user_id, username: account.username, display_name: account.display_name, role: account.role,
      department_name: account.department_name ?? null,
    };
    if (policy.roles.length && !roleSatisfies(actor.role, policy.roles)) {
      throw new ForbiddenError(`role ${actor.role} is not allowed here; allowed: ${policy.roles.join(', ')}`);
    }
    request.actor = actor;
    return true;
  }
}
