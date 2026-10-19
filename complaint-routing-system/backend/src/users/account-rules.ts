/**
 * Who may manage which accounts. Pure; unit-tested.
 *
 * Three kinds of users (migration 007, office workflow):
 *   complainant          no account: anyone submits a complaint without signing in
 *   office admin         role `reviewer` with an office (users.department_name):
 *                        works the complaints routed or forwarded to that office
 *   super administrator  role `superadmin`: views every complaint, decision and the
 *                        audit trail, manages office admin accounts and the research
 *                        data tools; never decides a complaint
 *
 * The super administrator creates office admins and changes or deactivates
 * existing accounts. Superadmin accounts are created and changed only with the
 * command-line tool (users:create-admin, users:reset-password): no API path can
 * grant, change or remove the highest role. The roles `admin` (the retired
 * administrator) and `submitter` (public-user accounts, no longer needed) are
 * never given any more (400); accounts that have them stay valid records the
 * super administrator can rename, reset, deactivate or turn into office admins.
 *
 * Everyone may change their own display name and reset their own password;
 * nobody may change their own role or deactivate themselves (UsersService).
 */
import { ForbiddenError, ValidationError } from '../common/errors';
import { ActorRole } from './users.repository';

export const ADMIN_SCOPE_MESSAGE = 'accounts are managed by the super administrator';
export const SUPERADMIN_CLI_ONLY_MESSAGE = 'super administrator accounts are created and changed with the command-line tool only';
export const PUBLIC_USER_NO_ACCOUNT_MESSAGE =
  'public users do not need accounts: anyone can submit a complaint without signing in';
export const ADMIN_ROLE_RETIRED_MESSAGE =
  'the administrator role is retired: staff are office admins (role reviewer, with an office) and the super administrator';

/** The roles of EXISTING accounts an actor may change (rename, reset, deactivate, re-role). */
export function managedRoles(actorRole: ActorRole): readonly ActorRole[] {
  return actorRole === 'superadmin' ? ['submitter', 'reviewer', 'admin'] : [];
}

/** The roles an actor may give an account, on creation or by a role change: office admin only. */
export function grantableRoles(actorRole: ActorRole): readonly ActorRole[] {
  return actorRole === 'superadmin' ? ['reviewer'] : [];
}

/**
 * Throws unless `actorRole` may manage an account that has `currentRole`
 * (null when creating) and would have `nextRole` afterwards: ForbiddenError
 * for an account outside the actor's reach, ValidationError for a role that
 * no account receives any more.
 */
export function assertCanManage(actorRole: ActorRole, currentRole: ActorRole | null, nextRole: ActorRole | null): void {
  if (currentRole === 'superadmin' || nextRole === 'superadmin') throw new ForbiddenError(SUPERADMIN_CLI_ONLY_MESSAGE);
  if (currentRole !== null && !managedRoles(actorRole).includes(currentRole)) throw new ForbiddenError(ADMIN_SCOPE_MESSAGE);
  if (nextRole === null || nextRole === currentRole) return;
  if (nextRole === 'submitter') throw new ValidationError(PUBLIC_USER_NO_ACCOUNT_MESSAGE);
  if (nextRole === 'admin') throw new ValidationError(ADMIN_ROLE_RETIRED_MESSAGE);
  if (!grantableRoles(actorRole).includes(nextRole)) throw new ForbiddenError(ADMIN_SCOPE_MESSAGE);
}

/** Whether an actor's role is one a route declares (exact: there is no role hierarchy). */
export function roleSatisfies(actorRole: ActorRole, allowed: readonly ActorRole[]): boolean {
  return allowed.includes(actorRole);
}
