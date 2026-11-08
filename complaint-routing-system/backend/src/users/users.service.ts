/**
 * User management (decision F3, office workflow, department admins):
 * create, update (display name, role, active flag, office), reset password.
 * No deletion. Nobody can change their own role or deactivate themselves.
 *
 * Who manages whom (account-rules.ts): the super administrator creates
 * department admins and reviewers and manages existing accounts; only the super
 * administrator creates or reactivates accounts (for now); a department admin
 * renames, resets and deactivates the reviewers of their own office only (and
 * lists only their office's accounts); superadmin accounts are handled by the
 * command-line tool only; the retired administrator role and public-user
 * accounts are never given (400). Changing one's own display name or resetting
 * one's own password is always allowed.
 *
 * Offices: only office staff (reviewers and department admins) carry a
 * department (their office), one of the seeded departments (the fallback
 * "Needs Manual Review" included: it triages what the model could not route).
 * A new account needs an office (400), and so does an account turned into
 * office staff. Changing office staff to another role clears the office in
 * the same write.
 */
import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { checkDisplayName, checkPassword, checkUsername } from '../auth/password-policy';
import { hashPassword } from '../auth/password';
import { ConflictError, NotFoundError, ValidationError } from '../common/errors';
import { DatabaseService } from '../database/database.service';
import { RoutingService } from '../routing/routing.service';
import { assertCanChangeActive, assertCanCreate, assertCanManage } from './account-rules';
import { Actor, ActorRole, isOfficeRole, ROLES, UserPatch, UsersRepository, UserView } from './users.repository';

export const SELF_CHANGE_MESSAGE = 'admins cannot change their own role or deactivate themselves';
export const DEPARTMENT_OFFICE_STAFF_ONLY = 'department_name applies to reviewers and department admins only';
export const OFFICE_REQUIRED_MESSAGE = 'reviewers and department admins belong to an office: department_name is required';

/** A requested office as the account rules see it (anything but a string is checked later, as 400). */
const officeOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);

@Injectable()
export class UsersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly users: UsersRepository,
    private readonly routing: RoutingService,
    private readonly audit: AuditService,
  ) {}

  /** Every account for the super administrator; a department admin sees the accounts of their own office only. */
  list(actor: Actor): Promise<UserView[]> {
    if (actor.role !== 'department_admin') return this.users.list();
    return actor.department_name ? this.users.listByDepartment(actor.department_name) : Promise.resolve([]);
  }

  async create(
    admin: Actor, input: { username: unknown; display_name: unknown; role: unknown; password: unknown; department_name?: unknown },
  ): Promise<UserView> {
    assertCanCreate(admin.role);   // only the super administrator creates accounts (for now), before anything is validated
    const username = checkUsername(input.username);
    const displayName = checkDisplayName(input.display_name);
    const role = checkRole(input.role);
    // a department admin's new reviewer would belong to the admin's office (refused for now: assertCanManage)
    const requested = input.department_name === undefined && admin.role === 'department_admin' ? admin.department_name : input.department_name ?? null;
    assertCanManage(admin, null, { role, department_name: officeOf(requested) });
    const password = checkPassword(input.password, username);
    const departmentName = await this.checkDepartment(requested, role);
    if (isOfficeRole(role) && departmentName === null) throw new ValidationError(OFFICE_REQUIRED_MESSAGE);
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
    // the role and office the account will have after this write
    const nextRole = changes.role ?? current.role;
    const requestedDepartment = patch.department_name !== undefined ? officeOf(patch.department_name) : current.department_name ?? null;
    if (!ownDisplayNameOnly) assertCanManage(admin, current, { role: nextRole, department_name: requestedDepartment });
    if (changes.is_active !== undefined) assertCanChangeActive(admin.role, current.is_active, changes.is_active);

    // the department is checked against the role the user will have after this write
    if (patch.department_name !== undefined) {
      changes.department_name = await this.checkDepartment(patch.department_name, nextRole);
    } else if (!isOfficeRole(nextRole) && current.department_name) {
      changes.department_name = null;
    }
    // becoming office staff, or changing the office of office staff, needs an office
    const nextDepartment = changes.department_name !== undefined ? changes.department_name : current.department_name ?? null;
    if (isOfficeRole(nextRole) && (changes.role !== undefined || patch.department_name !== undefined) && nextDepartment === null) {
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
    if (userId !== admin.user_id) assertCanManage(admin, user, user);
    const password = checkPassword(newPassword, user.username);
    const hash = await hashPassword(password);
    await this.db.withTransaction(async (client) => {
      await this.users.setPasswordHash(client, userId, hash);
      await this.audit.record(client, { actorUserId: admin.user_id, action: 'user.password_reset', entityType: 'user', entityId: userId, details: {} });
    });
  }

  /** Null passes for every role; a name must be a seeded department and the role an office staff role. */
  private async checkDepartment(value: unknown, role: ActorRole): Promise<string | null> {
    if (value === null) return null;
    if (typeof value !== 'string' || !/\S/.test(value)) throw new ValidationError('department_name must be a department name or null');
    if (!isOfficeRole(role)) throw new ValidationError(DEPARTMENT_OFFICE_STAFF_ONLY);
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
