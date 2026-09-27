/**
 * In-memory login rate limit keyed by username: after 5 failures within 15
 * minutes, further attempts for that username get 429 until the window has
 * passed; a success clears the count. Counts live in the process and reset
 * when the backend restarts, which is acceptable for a single local process.
 * The clock is injectable so tests can control time.
 */
import { Injectable } from '@nestjs/common';

import { TooManyRequestsError } from '../common/errors';

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LIMITED_MESSAGE = 'too many failed logins; try again later';

@Injectable()
export class LoginLimiter {
  private readonly failures = new Map<string, number[]>();

  /** The clock; tests replace it to control time. (A property rather than a constructor argument so Nest injects nothing.) */
  now: () => number = () => Date.now();

  private recent(username: string): number[] {
    const cutoff = this.now() - LOGIN_WINDOW_MS;
    const kept = (this.failures.get(username) ?? []).filter((t) => t > cutoff);
    if (kept.length) this.failures.set(username, kept);
    else this.failures.delete(username);
    return kept;
  }

  isBlocked(username: string): boolean {
    return this.recent(username).length >= LOGIN_MAX_FAILURES;
  }

  /** Throws 429 when the username is currently blocked. */
  check(username: string): void {
    if (this.isBlocked(username)) throw new TooManyRequestsError(LOGIN_LIMITED_MESSAGE);
  }

  recordFailure(username: string): void {
    this.failures.set(username, [...this.recent(username), this.now()]);
  }

  recordSuccess(username: string): void {
    this.failures.delete(username);
  }
}
