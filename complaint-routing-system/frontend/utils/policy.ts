/**
 * Client-side mirrors of the backend account rules (src/auth/password-policy.ts,
 * src/users/account-rules.ts). They only shape the interface: the backend
 * enforces every rule itself and its messages still win.
 *
 * Three kinds of users: complainants (no account), office admins (role
 * `reviewer`, linked to an office) and the super administrator. The roles
 * `admin` and `submitter` belong to older accounts only.
 */
import { codePointLength, isBlank } from './text';

export const USERNAME_PATTERN = /^[a-z0-9._-]{3,64}$/;
export const ROLES = ['submitter', 'reviewer', 'admin', 'superadmin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  submitter: 'Public user (old account)',
  reviewer: 'Office admin',
  admin: 'Administrator (retired role)',
  superadmin: 'Super administrator',
};

/** Exact roles, as ActorGuard: there is no role hierarchy. */
export function roleSatisfies(role: Role, allowed: readonly Role[]): boolean {
  return allowed.includes(role);
}

export const isSuperadmin = (role: Role | string | null | undefined): boolean => role === 'superadmin';

/** The only role the user API gives an account: office admin (with an office). */
export type ManagedRole = 'reviewer';

/** The roles an actor may give an account, on creation or by a role change. */
export function grantableRoles(actorRole: Role | null | undefined): ManagedRole[] {
  return actorRole === 'superadmin' ? ['reviewer'] : [];
}

/**
 * Why an actor cannot change this existing account, or null when it can (own
 * display name and password are always allowed). Older administrator and
 * public-user accounts stay manageable, so they can be deactivated or turned
 * into office admins.
 */
export function manageProblem(actorRole: Role | null | undefined, targetRole: Role): string | null {
  if (targetRole === 'superadmin') return 'Super administrator accounts are managed with the command-line tool only.';
  if (actorRole !== 'superadmin') return 'Accounts are managed by the super administrator.';
  return null;
}

export function usernameProblem(username: string): string | null {
  return USERNAME_PATTERN.test(username) ? null : 'Username: 3 to 64 lowercase letters, digits, dot, underscore or hyphen.';
}

export function displayNameProblem(displayName: string): string | null {
  if (isBlank(displayName)) return 'Display name must not be blank.';
  return codePointLength(displayName) <= 100 ? null : 'Display name must be at most 100 characters.';
}

export function passwordProblem(password: string, username: string): string | null {
  const n = codePointLength(password);
  if (n < 12 || n > 128) return 'Password must be 12 to 128 characters.';
  if (password === username) return 'Password must not equal the username.';
  return null;
}
