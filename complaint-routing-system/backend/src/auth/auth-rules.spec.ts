import { TooManyRequestsError, ValidationError } from '../common/errors';
import { assertJwtSecret, JWT_SECRET_MESSAGE, JWT_SECRET_PLACEHOLDER } from './jwt-secret';
import { LOGIN_WINDOW_MS, LoginLimiter } from './login-limiter';
import { checkDisplayName, checkPassword, checkUsername } from './password-policy';

describe('U3 assertJwtSecret', () => {
  it('rejects empty, placeholder and 31 characters; accepts 32', () => {
    expect(() => assertJwtSecret('')).toThrow(JWT_SECRET_MESSAGE);
    expect(() => assertJwtSecret(undefined)).toThrow(JWT_SECRET_MESSAGE);
    expect(() => assertJwtSecret(JWT_SECRET_PLACEHOLDER)).toThrow(JWT_SECRET_MESSAGE);
    expect(() => assertJwtSecret('a'.repeat(31))).toThrow(JWT_SECRET_MESSAGE);
    expect(assertJwtSecret('a'.repeat(32))).toBe('a'.repeat(32));
  });
});

describe('U4 LoginLimiter', () => {
  let now: number;
  let limiter: LoginLimiter;

  beforeEach(() => {
    now = 1_700_000_000_000;
    limiter = new LoginLimiter();
    limiter.now = () => now;
  });

  it('blocks after 5 failures and refuses the 6th attempt', () => {
    for (let i = 0; i < 5; i++) {
      expect(limiter.isBlocked('alice')).toBe(false);
      limiter.recordFailure('alice');
    }
    expect(limiter.isBlocked('alice')).toBe(true);
    expect(() => limiter.check('alice')).toThrow(TooManyRequestsError);
    expect(() => limiter.check('alice')).toThrow('too many failed logins; try again later');
  });

  it('unblocks once the 15-minute window has passed', () => {
    for (let i = 0; i < 5; i++) limiter.recordFailure('alice');
    now += LOGIN_WINDOW_MS - 1;
    expect(limiter.isBlocked('alice')).toBe(true);
    now += 2;
    expect(limiter.isBlocked('alice')).toBe(false);
    expect(() => limiter.check('alice')).not.toThrow();
  });

  it('a success resets the count', () => {
    for (let i = 0; i < 4; i++) limiter.recordFailure('alice');
    limiter.recordSuccess('alice');
    for (let i = 0; i < 4; i++) limiter.recordFailure('alice');
    expect(limiter.isBlocked('alice')).toBe(false);
  });

  it('other usernames are unaffected', () => {
    for (let i = 0; i < 5; i++) limiter.recordFailure('alice');
    expect(limiter.isBlocked('bob')).toBe(false);
    expect(() => limiter.check('bob')).not.toThrow();
  });
});

describe('U5 password policy and account-name rules', () => {
  it('passwords: 11 rejected, 12 accepted, 129 rejected, 12 emoji accepted, equal to username rejected', () => {
    expect(() => checkPassword('a'.repeat(11), 'alice')).toThrow('password must be 12 to 128 characters');
    expect(checkPassword('a'.repeat(12), 'alice')).toBe('a'.repeat(12));
    expect(checkPassword('a'.repeat(128), 'alice')).toHaveLength(128);
    expect(() => checkPassword('a'.repeat(129), 'alice')).toThrow(ValidationError);
    const emoji = '\u{1F511}'.repeat(12);
    expect(emoji.length).toBe(24);
    expect(checkPassword(emoji, 'alice')).toBe(emoji);
    expect(() => checkPassword('alice.the.reviewer', 'alice.the.reviewer')).toThrow('password must not equal the username');
    expect(() => checkPassword(12345678901234 as unknown, 'alice')).toThrow(ValidationError);
  });

  it('usernames: uppercase, too short and too long are rejected', () => {
    expect(() => checkUsername('Admin')).toThrow(ValidationError);
    expect(() => checkUsername('ab')).toThrow(ValidationError);
    expect(() => checkUsername('a'.repeat(65))).toThrow(ValidationError);
    expect(() => checkUsername('with space')).toThrow(ValidationError);
    expect(checkUsername('reviewer_1.b-c')).toBe('reviewer_1.b-c');
    expect(checkUsername('a'.repeat(64))).toHaveLength(64);
  });

  it('display names: blank and over 100 code points are rejected', () => {
    expect(() => checkDisplayName('   ')).toThrow(ValidationError);
    expect(() => checkDisplayName('x'.repeat(101))).toThrow(ValidationError);
    expect(checkDisplayName('Reviewer One')).toBe('Reviewer One');
  });
});
