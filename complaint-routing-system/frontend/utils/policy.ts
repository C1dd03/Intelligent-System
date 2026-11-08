/**
 * Client-side mirrors of the backend account rules (src/auth/password-policy.ts,
 * src/users/account-rules.ts). They only shape the interface: the backend
 * enforces every rule itself and its messages still win.
 *
 * Four kinds of users: complainants (no account), and per office a reviewer
 * (role `reviewer`) and a department admin (role `department_admin`), both
 * linked to the office; and the super administrator. The roles `admin` and
 * `submitter` belong to older accounts only.
 */
import { codePointLength, isBlank } from './text';

export const USERNAME_PATTERN = /^[a-z0-9._-]{3,64}$/;
export const ROLES = ['submitter', 'reviewer', 'admin', 'superadmin', 'department_admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  submitter: 'Public user (old account)',
  reviewer: 'Reviewer',
  admin: 'Administrator (retired role)',
  superadmin: 'Super administrator',
  department_admin: 'Department admin',
};

/** Exact roles, as ActorGuard: there is no role hierarchy. */
export function roleSatisfies(role: Role, allowed: readonly Role[]): boolean {
  return allowed.includes(role);
}

export const isSuperadmin = (role: Role | string | null | undefined): boolean => role === 'superadmin';

/** Office staff: reviewers and department admins work the complaints of their office. */
export const OFFICE_ROLES = ['reviewer', 'department_admin'] as const;
export const isOfficeRole = (role: Role | string | null | undefined): boolean => role === 'reviewer' || role === 'department_admin';

/** The roles the user API gives an account: office staff, always with an office. */
export type ManagedRole = (typeof OFFICE_ROLES)[number];

/** The roles an actor may give an account, on creation or by a role change: only the super administrator, for now. */
export function grantableRoles(actorRole: Role | null | undefined): ManagedRole[] {
  return actorRole === 'superadmin' ? ['department_admin', 'reviewer'] : [];
}

/** Only the super administrator creates or reactivates accounts, for now; a department admin may deactivate its office's reviewers. */
export const canCreateAccounts = (actorRole: Role | string | null | undefined): boolean => actorRole === 'superadmin';

/** What the rules need to know about an account. */
export interface AccountRef {
  role: Role | string;
  department_name?: string | null;
}

/**
 * Why an actor cannot change this existing account, or null when it can (own
 * display name and password are always allowed). The super administrator
 * manages every account but superadmin ones (older administrator and
 * public-user accounts too, so they can be deactivated or turned into office
 * staff); a department admin the reviewers of their own office only.
 */
export function manageProblem(actor: AccountRef | null | undefined, target: AccountRef): string | null {
  if (target.role === 'superadmin') return 'Super administrator accounts are managed with the command-line tool only.';
  if (actor?.role === 'superadmin') return null;
  if (actor?.role === 'department_admin') {
    if (target.role !== 'reviewer') return 'Managed by the super administrator.';
    if (!actor.department_name || target.department_name !== actor.department_name) return 'Another office: managed by the super administrator.';
    return null;
  }
  return 'Accounts are managed by the super administrator.';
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
