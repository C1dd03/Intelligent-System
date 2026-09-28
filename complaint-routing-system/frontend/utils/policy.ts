/** Client-side mirrors of the backend account rules (src/auth/password-policy.ts). The backend's messages still win. */
import { codePointLength, isBlank } from './text';

export const USERNAME_PATTERN = /^[a-z0-9._-]{3,64}$/;
export const ROLES = ['submitter', 'reviewer', 'admin'] as const;
export type Role = (typeof ROLES)[number];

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
