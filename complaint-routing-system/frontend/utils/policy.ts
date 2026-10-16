/**
 * Client-side mirrors of the backend account rules (src/auth/password-policy.ts,
 * src/users/account-rules.ts). They only shape the interface: the backend
 * enforces every rule itself and its messages still win.
 */
import { codePointLength, isBlank } from './text';

export const USERNAME_PATTERN = /^[a-z0-9._-]{3,64}$/;
export const ROLES = ['submitter', 'reviewer', 'admin', 'superadmin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  submitter: 'Public user',
  reviewer: 'Department reviewer',
  admin: 'Administrator',
  superadmin: 'Super administrator',
};

/** A superadmin passes every page open to admins; a reviewer-only page admits reviewers only (as ActorGuard). */
export function roleSatisfies(role: Role, allowed: readonly Role[]): boolean {
  return allowed.includes(role) || (role === 'superadmin' && allowed.includes('admin'));
}

export const isAdministrator = (role: Role | null | undefined): boolean => role === 'admin' || role === 'superadmin';

/** A role the user API can grant (superadmins come from the command line only). */
export type ManagedRole = Exclude<Role, 'superadmin'>;

/** The roles an actor may create or assign through the user API. */
export function manageableRoles(actorRole: Role | null | undefined): ManagedRole[] {
  if (actorRole === 'superadmin') return ['submitter', 'reviewer', 'admin'];
  if (actorRole === 'admin') return ['submitter', 'reviewer'];
  return [];
}

/** Why an actor cannot manage this account, or null when it can (own display name and password are always allowed). */
export function manageProblem(actorRole: Role | null | undefined, targetRole: Role): string | null {
  if (targetRole === 'superadmin') return 'Super administrator accounts are managed with the command-line tool only.';
  if (!manageableRoles(actorRole).includes(targetRole)) return 'Administrator accounts are managed by a super administrator.';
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
