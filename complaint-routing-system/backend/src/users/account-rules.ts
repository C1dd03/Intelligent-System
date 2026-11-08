/**
 * Who may manage which accounts. Pure; unit-tested.
 *
 * Four kinds of users (migration 008, department admins):
 *   complainant          no account: anyone submits a complaint without signing in
 *   reviewer             role `reviewer` with an office (users.department_name):
 *                        works the complaints routed or forwarded to that office
 *   department admin     role `department_admin`, always with an office: everything
 *                        a reviewer does in that office, and manages the office's
 *                        reviewer accounts
 *   super administrator  role `superadmin`: views every complaint, decision and the
 *                        audit trail, manages department admin and reviewer accounts
 *                        and the research data tools; never decides a complaint
 *
 * The super administrator creates department admins and reviewers and changes
 * or deactivates existing accounts. For now (one department account per
 * office) only the super administrator creates or reactivates accounts. A
 * department admin renames, resets and deactivates the reviewers of their own
 * office only: never an account of another office, another department admin,
 * or a role above reviewer. Letting department admins create reviewers again
 * later is a change to `grantableRoles` and `assertCanChangeActive` only.
 * Superadmin accounts are created and changed only with the command-line tool
 * (users:create-admin, users:reset-password): no API path can grant, change or
 * remove the highest role. The roles `admin` (the retired administrator) and
 * `submitter` (public-user accounts, no longer needed) are never given any more
 * (400); accounts that have them stay valid records the super administrator can
 * rename, reset, deactivate or turn into office staff.
 *
 * Everyone may change their own display name and reset their own password;
 * nobody may change their own role or deactivate themselves (UsersService).
 */
import { ForbiddenError, ValidationError } from '../common/errors';
import { ActorRole } from './users.repository';

export const ADMIN_SCOPE_MESSAGE = 'accounts are managed by the super administrator';
export const DEPARTMENT_ADMIN_SCOPE_MESSAGE = 'a department admin manages the reviewers of their own office only';
export const NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE = 'accounts are created and reactivated by the super administrator only';
export const SUPERADMIN_CLI_ONLY_MESSAGE = 'super administrator accounts are created and changed with the command-line tool only';
export const PUBLIC_USER_NO_ACCOUNT_MESSAGE =
  'public users do not need accounts: anyone can submit a complaint without signing in';
export const ADMIN_ROLE_RETIRED_MESSAGE =
  'the administrator role is retired: staff are reviewers and department admins (each with an office) and the super administrator';

/** What the rules need to know about an account: its role and office. */
export interface AccountRef {
  role: ActorRole;
  department_name: string | null;
}

/** The roles of EXISTING accounts an actor may change (rename, reset, deactivate, re-role). */
export function managedRoles(actorRole: ActorRole): readonly ActorRole[] {
  if (actorRole === 'superadmin') return ['submitter', 'reviewer', 'department_admin', 'admin'];
  if (actorRole === 'department_admin') return ['reviewer'];
  return [];
}

/** The roles an actor may give an account, on creation or by a role change: the super administrator only, for now. */
export function grantableRoles(actorRole: ActorRole): readonly ActorRole[] {
  if (actorRole === 'superadmin') return ['department_admin', 'reviewer'];
  return [];
}

/** Throws unless the actor may create accounts at all (checked before the request is validated): the super administrator only, for now. */
export function assertCanCreate(actorRole: ActorRole): void {
  if (actorRole !== 'superadmin') {
    throw new ForbiddenError(actorRole === 'department_admin' ? NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE : ADMIN_SCOPE_MESSAGE);
  }
}

/**
 * Throws unless the actor may change an account's active flag from `currentActive` to `nextActive`: a department admin
 * may deactivate a reviewer of their office but not reactivate one, since that would add an account (the super
 * administrator's decision, like creating one).
 */
export function assertCanChangeActive(actorRole: ActorRole, currentActive: boolean, nextActive: boolean): void {
  if (actorRole !== 'superadmin' && !currentActive && nextActive) throw new ForbiddenError(NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE);
}

/**
 * Throws unless `actor` may manage an account that is `current` (null when
 * creating) and would be `next` afterwards: ForbiddenError for an account
 * outside the actor's reach (a department admin: another office, before or
 * after the change), ValidationError for a role that no account receives any more.
 */
export function assertCanManage(actor: AccountRef, current: AccountRef | null, next: AccountRef | null): void {
  if (current?.role === 'superadmin' || next?.role === 'superadmin') throw new ForbiddenError(SUPERADMIN_CLI_ONLY_MESSAGE);
  if (actor.role === 'department_admin' && current === null) throw new ForbiddenError(NEW_ACCOUNTS_SUPERADMIN_ONLY_MESSAGE);
  const scopeMessage = actor.role === 'department_admin' ? DEPARTMENT_ADMIN_SCOPE_MESSAGE : ADMIN_SCOPE_MESSAGE;
  if (current !== null && !managedRoles(actor.role).includes(current.role)) throw new ForbiddenError(scopeMessage);
  if (actor.role === 'department_admin') {
    const ownOffice = (a: AccountRef | null): boolean => a === null || (actor.department_name !== null && a.department_name === actor.department_name);
    if (!ownOffice(current) || !ownOffice(next)) throw new ForbiddenError(scopeMessage);
  }
  if (next === null || next.role === current?.role) return;
  if (next.role === 'submitter') throw new ValidationError(PUBLIC_USER_NO_ACCOUNT_MESSAGE);
  if (next.role === 'admin') throw new ValidationError(ADMIN_ROLE_RETIRED_MESSAGE);
  if (!grantableRoles(actor.role).includes(next.role)) throw new ForbiddenError(scopeMessage);
}

/** Whether an actor's role is one a route declares (exact: there is no role hierarchy). */
export function roleSatisfies(actorRole: ActorRole, allowed: readonly ActorRole[]): boolean {
  return allowed.includes(actorRole);
}
