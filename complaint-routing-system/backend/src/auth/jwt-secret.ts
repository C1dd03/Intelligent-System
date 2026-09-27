/** Start-up check of JWT_SECRET (called by main.ts before listen; not at module construction). */

export const JWT_SECRET_PLACEHOLDER = 'change-me-before-any-real-use';
export const JWT_SECRET_MIN_CHARS = 32;
export const JWT_SECRET_MESSAGE = 'JWT_SECRET must be set in backend/.env to a random value of at least 32 characters';

export function assertJwtSecret(secret: unknown): string {
  if (typeof secret !== 'string' || secret.length < JWT_SECRET_MIN_CHARS || secret === JWT_SECRET_PLACEHOLDER) {
    throw new Error(JWT_SECRET_MESSAGE);
  }
  return secret;
}
