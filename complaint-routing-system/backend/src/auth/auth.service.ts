/**
 * Login and password change (decisions F1-F3). Every login failure answers the
 * same 401 `invalid username or password`; the precise reason goes only to
 * the audit log. No password or hash is ever returned, logged or audited.
 */
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { AuditService } from '../audit/audit.service';
import { UnauthenticatedError, ValidationError } from '../common/errors';
import { DatabaseService } from '../database/database.service';
import { Actor, UsersRepository } from '../users/users.repository';
import { LoginLimiter } from './login-limiter';
import { checkPassword } from './password-policy';
import { hashPassword, verifyPassword } from './password';
import { AccessToken, TokenService } from './token.service';

export const LOGIN_FAILED_MESSAGE = 'invalid username or password';
export type LoginFailureReason = 'unknown_user' | 'inactive' | 'no_password' | 'wrong_password' | 'rate_limited';

export interface LoginResult extends AccessToken {
  user: Actor;
}

@Injectable()
export class AuthService {
  /** A real hash to verify against when the user is unknown, so the timing matches a wrong password. */
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly users: UsersRepository,
    private readonly tokens: TokenService,
    private readonly limiter: LoginLimiter,
    private readonly audit: AuditService,
  ) {}

  async login(username: string, password: string): Promise<LoginResult> {
    if (this.limiter.isBlocked(username)) {
      await this.failed(username, 'rate_limited');
      this.limiter.check(username); // throws 429
    }
    const account = await this.users.findByUsername(username);
    if (!account) {
      await verifyPassword(password, await this.dummy());
      return this.reject(username, 'unknown_user');
    }
    if (!account.is_active) return this.reject(username, 'inactive');
    if (!account.password_hash) return this.reject(username, 'no_password');
    if (!(await verifyPassword(password, account.password_hash))) return this.reject(username, 'wrong_password');

    this.limiter.recordSuccess(username);
    await this.audit.record(this.db, {
      actorUserId: account.user_id, action: 'auth.login_succeeded', entityType: 'user', entityId: account.user_id, details: {},
    });
    const actor: Actor = {
      user_id: account.user_id, username: account.username, display_name: account.display_name, role: account.role,
      department_name: account.department_name ?? null,
    };
    return { ...this.tokens.sign(account.user_id), user: actor };
  }

  async changePassword(actor: Actor, currentPassword: string, newPassword: string): Promise<void> {
    const account = await this.users.findByUsername(actor.username);
    if (!account || !(await verifyPassword(currentPassword, account.password_hash))) {
      throw new ValidationError('current password is incorrect');
    }
    checkPassword(newPassword, actor.username);
    const hash = await hashPassword(newPassword);
    await this.db.withTransaction(async (client) => {
      await this.users.setPasswordHash(client, actor.user_id, hash);
      await this.audit.record(client, {
        actorUserId: actor.user_id, action: 'user.password_changed', entityType: 'user', entityId: actor.user_id, details: {},
      });
    });
  }

  private async reject(username: string, reason: LoginFailureReason): Promise<never> {
    this.limiter.recordFailure(username);
    await this.failed(username, reason);
    throw new UnauthenticatedError(LOGIN_FAILED_MESSAGE);
  }

  private failed(username: string, reason: LoginFailureReason): Promise<void> {
    return this.audit.record(this.db, {
      actorUserId: null, action: 'auth.login_failed', entityType: 'user', entityId: null, details: { username, reason },
    });
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPassword(randomUUID());
    return this.dummyHash;
  }
}
