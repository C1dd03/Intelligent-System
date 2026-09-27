/**
 * Development identity placeholder (decision E1) -- NOT authentication.
 *
 * The caller identifies itself with the header `X-Actor-Id: <users.user_id>`.
 * ActorGuard resolves it to a `users` row, enforces the roles a route
 * declares, and attaches the actor to the request. Controllers read it with
 * `@CurrentActor()` and never touch the header. Roadmap step 4 replaces only
 * the guard's identity source with JWT; decorators, controllers and services
 * stay unchanged. Until then the backend stays bound to 127.0.0.1.
 *
 *   @RequireActor()                  any existing user
 *   @RequireActor('reviewer','admin') one of these roles
 *   @OptionalActor()                 header optional; when present it must resolve
 *   (no decorator)                   no actor is resolved
 */
import {
  CanActivate, createParamDecorator, CustomDecorator, ExecutionContext, Injectable, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { IncomingMessage } from 'node:http';

import { Actor, ActorRole, UsersRepository } from '../users/users.repository';
import { ForbiddenError, UnauthenticatedError } from './errors';

export const ACTOR_HEADER = 'x-actor-id';
const ACTOR_POLICY = 'actor-policy';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

@Injectable()
export class ActorGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly users: UsersRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<ActorPolicy | undefined>(ACTOR_POLICY, [
      context.getHandler(), context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<RequestWithActor>();
    request.actor = null;
    if (!policy) return true;

    const raw = request.headers[ACTOR_HEADER];
    const actorId = typeof raw === 'string' ? raw.trim() : '';
    if (!actorId) {
      if (!policy.required) return true;
      throw new UnauthenticatedError(`missing ${ACTOR_HEADER} header`);
    }
    if (!UUID.test(actorId)) throw new UnauthenticatedError(`malformed ${ACTOR_HEADER} header`);

    const actor = await this.users.findById(actorId);
    if (!actor) throw new UnauthenticatedError('unknown actor');
    if (policy.roles.length && !policy.roles.includes(actor.role)) {
      throw new ForbiddenError(`role ${actor.role} is not allowed here; allowed: ${policy.roles.join(', ')}`);
    }
    request.actor = actor;
    return true;
  }
}
