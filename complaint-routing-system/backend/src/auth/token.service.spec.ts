import { JwtService } from '@nestjs/jwt';

import { UnauthenticatedError } from '../common/errors';
import { ACCESS_TOKEN_TTL_SECONDS, TOKEN_ISSUER, TokenService } from './token.service';

const SECRET = 'unit-test-secret-with-at-least-32-characters-0123456789';
const USER = '2bb8b528-7182-4498-9d53-f93281ad5ad1';

describe('U2 TokenService', () => {
  const jwt = new JwtService({});
  const service = new TokenService(jwt, SECRET);

  it('a signed token round-trips with the expected claims', () => {
    const token = service.sign(USER);
    expect(token).toMatchObject({ token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_SECONDS });
    expect(service.verify(token.access_token)).toBe(USER);
    const payload = jwt.decode(token.access_token) as { sub: string; iss: string; iat: number; exp: number };
    expect(payload.sub).toBe(USER);
    expect(payload.iss).toBe(TOKEN_ISSUER);
    expect(payload.exp - payload.iat).toBe(ACCESS_TOKEN_TTL_SECONDS);
    const header = JSON.parse(Buffer.from(token.access_token.split('.')[0], 'base64url').toString()) as { alg: string };
    expect(header.alg).toBe('HS256');
  });

  const rejects = (token: string): void => {
    expect(() => service.verify(token)).toThrow(UnauthenticatedError);
    expect(() => service.verify(token)).toThrow('invalid or expired token');
  };

  it('rejects an expired token', () => rejects(service.sign(USER, -10).access_token));

  it('rejects a token signed with another secret', () => {
    rejects(new TokenService(jwt, 'another-secret-that-is-also-long-enough-0123456789').sign(USER).access_token);
  });

  it('rejects a wrong issuer', () => {
    rejects(jwt.sign({}, { secret: SECRET, algorithm: 'HS256', issuer: 'someone-else', subject: USER, expiresIn: 60 }));
  });

  it('rejects alg none', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ sub: USER, iss: TOKEN_ISSUER, iat: 1, exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url');
    rejects(`${header}.${body}.`);
  });

  it('rejects an HS512 token even with the right secret', () => {
    rejects(jwt.sign({}, { secret: SECRET, algorithm: 'HS512', issuer: TOKEN_ISSUER, subject: USER, expiresIn: 60 }));
  });

  it('rejects garbage and a token without a subject', () => {
    rejects('not.a.token');
    rejects('');
    rejects(jwt.sign({}, { secret: SECRET, algorithm: 'HS256', issuer: TOKEN_ISSUER, expiresIn: 60 }));
  });
});
