/**
 * Admin user management (decision F3): create, update (display name, role,
 * active flag), reset password. No deletion. An admin cannot change their own
 * role or deactivate themselves, so one active admin always remains.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { checkDisplayName, checkPassword, checkUsername } from '../auth/password-policy';
import { hashPassword } from '../auth/password';
import { ConflictError, NotFoundError, ValidationError } from '../common/errors';
import { DatabaseService } from '../database/database.service';
import { Actor, ActorRole, ROLES, UserPatch, UsersRepository, UserView } from './users.repository';

export const SELF_CHANGE_MESSAGE = 'admins cannot change their own role or deactivate themselves';

@Injectable()
export class UsersService {
  constructor(private readonly db: DatabaseService, private readonly users: UsersRepository, private readonly audit: AuditService) {}

  list(): Promise<UserView[]> {
    return this.users.list();
  }

  async create(admin: Actor, input: { username: unknown; display_name: unknown; role: unknown; password: unknown }): Promise<UserView> {
    const username = checkUsername(input.username);
    const displayName = checkDisplayName(input.display_name);
    const role = checkRole(input.role);
    const password = checkPassword(input.password, username);
    if (await this.users.findByUsername(username)) throw new ConflictError('username already exists');
    const passwordHash = await hashPassword(password);
    try {
      return await this.db.withTransaction(async (client) => {
        const user = await this.users.create(client, { username, display_name: displayName, role, password_hash: passwordHash });
        await this.audit.record(client, {
          actorUserId: admin.user_id, action: 'user.created', entityType: 'user', entityId: user.user_id, details: { role },
        });
        return user;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new ConflictError('username already exists');
      throw error;
    }
  }

  async update(admin: Actor, userId: string, patch: { display_name?: unknown; role?: unknown; is_active?: unknown }): Promise<UserView> {
    const changes: UserPatch = {};
    if (patch.display_name !== undefined) changes.display_name = checkDisplayName(patch.display_name);
    if (patch.role !== undefined) changes.role = checkRole(patch.role);
    if (patch.is_active !== undefined) {
      if (typeof patch.is_active !== 'boolean') throw new ValidationError('is_active must be a boolean');
      changes.is_active = patch.is_active;
    }
    if (!Object.keys(changes).length) throw new ValidationError('no fields to update');
    if (userId === admin.user_id && (changes.role !== undefined || changes.is_active !== undefined)) {
      throw new ValidationError(SELF_CHANGE_MESSAGE);
    }
    if (!(await this.users.findById(userId))) throw new NotFoundError('unknown user');

    return this.db.withTransaction(async (client) => {
      const user = await this.users.update(client, userId, changes);
      if (!user) throw new NotFoundError('unknown user');
      const details: Record<string, unknown> = { changed: Object.keys(changes) };
      if (changes.role !== undefined) details.role = changes.role;
      if (changes.is_active !== undefined) details.is_active = changes.is_active;
      await this.audit.record(client, { actorUserId: admin.user_id, action: 'user.updated', entityType: 'user', entityId: userId, details });
      return user;
    });
  }

  async resetPassword(admin: Actor, userId: string, newPassword: unknown): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundError('unknown user');
    const password = checkPassword(newPassword, user.username);
    const hash = await hashPassword(password);
    await this.db.withTransaction(async (client) => {
      await this.users.setPasswordHash(client, userId, hash);
      await this.audit.record(client, { actorUserId: admin.user_id, action: 'user.password_reset', entityType: 'user', entityId: userId, details: {} });
    });
  }
}

export function checkRole(role: unknown): ActorRole {
  if (typeof role !== 'string' || !(ROLES as readonly string[]).includes(role)) {
    throw new ValidationError(`role must be one of ${ROLES.join(', ')}`);
  }
  return role as ActorRole;
}
