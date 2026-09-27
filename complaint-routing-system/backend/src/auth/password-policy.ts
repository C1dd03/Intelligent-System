/**
 * Password and account-name rules, used by every endpoint that sets a
 * password or creates a user. No composition rules: length (in Unicode code
 * points, like Python's len) and "not the username" only.
 */
import { ValidationError } from '../common/errors';

export const PASSWORD_MIN_CHARS = 12;
export const PASSWORD_MAX_CHARS = 128;
export const USERNAME_PATTERN = /^[a-z0-9._-]{3,64}$/;
export const DISPLAY_NAME_MAX_CHARS = 100;

const codePoints = (s: string): number => Array.from(s).length;

/** Throws ValidationError (400) when the password breaks a rule; returns it unchanged otherwise. */
export function checkPassword(password: unknown, username: string): string {
  if (typeof password !== 'string' || codePoints(password) < PASSWORD_MIN_CHARS || codePoints(password) > PASSWORD_MAX_CHARS) {
    throw new ValidationError(`password must be ${PASSWORD_MIN_CHARS} to ${PASSWORD_MAX_CHARS} characters`);
  }
  if (password === username) throw new ValidationError('password must not equal the username');
  return password;
}

export function checkUsername(username: unknown): string {
  if (typeof username !== 'string' || !USERNAME_PATTERN.test(username)) {
    throw new ValidationError('username must match ^[a-z0-9._-]{3,64}$ (lowercase letters, digits, dot, underscore, hyphen)');
  }
  return username;
}

export function checkDisplayName(displayName: unknown): string {
  if (typeof displayName !== 'string' || !/\S/.test(displayName) || codePoints(displayName) > DISPLAY_NAME_MAX_CHARS) {
    throw new ValidationError(`display_name must be 1 to ${DISPLAY_NAME_MAX_CHARS} characters and not blank`);
  }
  return displayName;
}
