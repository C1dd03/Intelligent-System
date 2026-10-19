/**
 * User management by the super administrator (decision F3, office workflow):
 * create, update (display name, role, active flag, office), reset password.
 * No deletion. Nobody can change their own role or deactivate themselves.
 *
 * Who manages whom (account-rules.ts): the super administrator creates office
 * admins (role reviewer) and manages existing accounts; superadmin accounts are
 * handled by the command-line tool only; the retired administrator role and
 * public-user accounts are never given (400). Changing one's own display name
 * or resetting one's own password is always allowed.
 *
 * Offices: only an office admin carries a department (its office), one of the
 * seeded departments (the fallback "Needs Manual Review" included: it triages
 * what the model could not route). A new office admin needs an office (400),
 * and so does an account turned into one. Changing an office admin to another
 * role clears the office in the same write.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { checkDisplayName, checkPassword, checkUsername } from '../auth/password-policy';
import { hashPassword } from '../auth/password';
import { ConflictError, NotFoundError, ValidationError } from '../common/errors';
import { DatabaseService } from '../database/database.service';
import { RoutingService } from '../routing/routing.service';
import { assertCanManage } from './account-rules';
import { Actor, ActorRole, ROLES, UserPatch, UsersRepository, UserView } from './users.repository';

export const SELF_CHANGE_MESSAGE = 'admins cannot change their own role or deactivate themselves';
export const DEPARTMENT_REVIEWER_ONLY = 'department_name applies to reviewers only';
export const OFFICE_REQUIRED_MESSAGE = 'an office admin belongs to an office: department_name is required';

@Injectable()
export class UsersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly users: UsersRepository,
    private readonly routing: RoutingService,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<UserView[]> {
    return this.users.list();
  }

  async create(
    admin: Actor, input: { username: unknown; display_name: unknown; role: unknown; password: unknown; department_name?: unknown },
  ): Promise<UserView> {
    const username = checkUsername(input.username);
    const displayName = checkDisplayName(input.display_name);
    const role = checkRole(input.role);
    assertCanManage(admin.role, null, role);
    const password = checkPassword(input.password, username);
    const departmentName = await this.checkDepartment(input.department_name ?? null, role);
    if (role === 'reviewer' && departmentName === null) throw new ValidationError(OFFICE_REQUIRED_MESSAGE);
    if (await this.users.findByUsername(username)) throw new ConflictError('username already exists');
    const passwordHash = await hashPassword(password);
    try {
      return await this.db.withTransaction(async (client) => {
        const user = await this.users.create(client, {
          username, display_name: displayName, role, password_hash: passwordHash, department_name: departmentName,
        });
        await this.audit.record(client, {
          actorUserId: admin.user_id, action: 'user.created', entityType: 'user', entityId: user.user_id,
          details: { role, department_name: departmentName },
        });
        return user;
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new ConflictError('username already exists');
      throw error;
    }
  }

  async update(
    admin: Actor, userId: string, patch: { display_name?: unknown; role?: unknown; is_active?: unknown; department_name?: unknown },
  ): Promise<UserView> {
    const changes: UserPatch = {};
    if (patch.display_name !== undefined) changes.display_name = checkDisplayName(patch.display_name);
    if (patch.role !== undefined) changes.role = checkRole(patch.role);
    if (patch.is_active !== undefined) {
      if (typeof patch.is_active !== 'boolean') throw new ValidationError('is_active must be a boolean');
      changes.is_active = patch.is_active;
    }
    if (patch.department_name !== undefined && !(patch.department_name === null || typeof patch.department_name === 'string')) {
      throw new ValidationError('department_name must be a department name or null');
    }
    if (patch.department_name === undefined && !Object.keys(changes).length) throw new ValidationError('no fields to update');
    if (userId === admin.user_id && (changes.role !== undefined || changes.is_active !== undefined)) {
      throw new ValidationError(SELF_CHANGE_MESSAGE);
    }
    const current = await this.users.findById(userId);
    if (!current) throw new NotFoundError('unknown user');
    const ownDisplayNameOnly = userId === admin.user_id && Object.keys(changes).every((k) => k === 'display_name')
      && patch.department_name === undefined;
    if (!ownDisplayNameOnly) assertCanManage(admin.role, current.role, changes.role ?? current.role);

    // the department is checked against the role the user will have after this write
    const nextRole = changes.role ?? current.role;
    if (patch.department_name !== undefined) {
      changes.department_name = await this.checkDepartment(patch.department_name, nextRole);
    } else if (nextRole !== 'reviewer' && current.department_name) {
      changes.department_name = null;
    }
    // becoming an office admin, or changing an office admin's office, needs an office
    const nextDepartment = changes.department_name !== undefined ? changes.department_name : current.department_name ?? null;
    if (nextRole === 'reviewer' && (changes.role !== undefined || patch.department_name !== undefined) && nextDepartment === null) {
      throw new ValidationError(OFFICE_REQUIRED_MESSAGE);
    }

    return this.db.withTransaction(async (client) => {
      const user = await this.users.update(client, userId, changes);
      if (!user) throw new NotFoundError('unknown user');
      const details: Record<string, unknown> = { changed: Object.keys(changes) };
      if (changes.role !== undefined) details.role = changes.role;
      if (changes.is_active !== undefined) details.is_active = changes.is_active;
      if (changes.department_name !== undefined) details.department_name = changes.department_name;
      await this.audit.record(client, { actorUserId: admin.user_id, action: 'user.updated', entityType: 'user', entityId: userId, details });
      return user;
    });
  }

  async resetPassword(admin: Actor, userId: string, newPassword: unknown): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user) throw new NotFoundError('unknown user');
    if (userId !== admin.user_id) assertCanManage(admin.role, user.role, user.role);
    const password = checkPassword(newPassword, user.username);
    const hash = await hashPassword(password);
    await this.db.withTransaction(async (client) => {
      await this.users.setPasswordHash(client, userId, hash);
      await this.audit.record(client, { actorUserId: admin.user_id, action: 'user.password_reset', entityType: 'user', entityId: userId, details: {} });
    });
  }

  /** Null passes for every role; a name must be a seeded department and the role must be reviewer. */
  private async checkDepartment(value: unknown, role: ActorRole): Promise<string | null> {
    if (value === null) return null;
    if (typeof value !== 'string' || !/\S/.test(value)) throw new ValidationError('department_name must be a department name or null');
    if (role !== 'reviewer') throw new ValidationError(DEPARTMENT_REVIEWER_ONLY);
    const table = await this.routing.snapshot();
    if (!table.departments.some((d) => d.name === value)) {
      throw new ValidationError(`unknown department '${value}'; known: ${table.departments.map((d) => `'${d.name}'`).join(', ')}`);
    }
    return value;
  }
}

export function checkRole(role: unknown): ActorRole {
  if (typeof role !== 'string' || !(ROLES as readonly string[]).includes(role)) {
    throw new ValidationError(`role must be one of ${ROLES.join(', ')}`);
  }
  return role as ActorRole;
}
