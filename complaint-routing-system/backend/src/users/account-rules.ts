/**
 * Who may manage which accounts (migration 006). Pure; unit-tested.
 *
 *   admin       manages submitter and reviewer accounts
 *   superadmin  also manages admin accounts
 *   superadmin accounts themselves are created and changed only with the
 *   command-line tool (users:create-admin --role superadmin): no API path can
 *   grant or remove the highest role
 *
 * Everyone may change their own display name and reset their own password;
 * nobody may change their own role or deactivate themselves (UsersService).
 * Reviewers and submitters cannot reach the user API at all (ActorGuard).
 */
import { ForbiddenError } from '../common/errors';
import { ActorRole } from './users.repository';

export const ADMIN_SCOPE_MESSAGE =
  'administrators manage submitter and reviewer accounts only; administrator accounts are managed by a super administrator';
export const SUPERADMIN_CLI_ONLY_MESSAGE = 'super administrator accounts are created and changed with the command-line tool only';

/** The roles an actor may create, assign, or whose accounts it may change. */
export function managedRoles(actorRole: ActorRole): readonly ActorRole[] {
  if (actorRole === 'superadmin') return ['submitter', 'reviewer', 'admin'];
  if (actorRole === 'admin') return ['submitter', 'reviewer'];
  return [];
}

/**
 * Throws ForbiddenError unless `actorRole` may manage an account that has
 * `currentRole` (null when creating) and would have `nextRole` afterwards.
 */
export function assertCanManage(actorRole: ActorRole, currentRole: ActorRole | null, nextRole: ActorRole | null): void {
  const involved = [currentRole, nextRole].filter((r): r is ActorRole => r !== null);
  if (involved.includes('superadmin')) throw new ForbiddenError(SUPERADMIN_CLI_ONLY_MESSAGE);
  const allowed = managedRoles(actorRole);
  if (!involved.every((role) => allowed.includes(role))) throw new ForbiddenError(ADMIN_SCOPE_MESSAGE);
}

/**
 * Whether an actor's role satisfies a route's declared roles. A superadmin
 * satisfies every route open to admins (system-wide oversight); a route that
 * names only 'reviewer' (recording review decisions) admits reviewers only.
 */
export function roleSatisfies(actorRole: ActorRole, allowed: readonly ActorRole[]): boolean {
  if (allowed.includes(actorRole)) return true;
  return actorRole === 'superadmin' && allowed.includes('admin');
}

/** admin or superadmin: the roles that supervise. */
export const isAdministrator = (role: ActorRole): boolean => role === 'admin' || role === 'superadmin';
