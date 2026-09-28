import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SESSION_KEY } from '~/stores/auth';
import authMiddleware from '~/middleware/auth.global';
import { FetchStub, httpError, loginResult, signIn, signOut, USERS } from './helpers';

const { navigateToMock, abortNavigationMock } = vi.hoisted(() => ({
  navigateToMock: vi.fn((target: unknown) => target),
  abortNavigationMock: vi.fn((err: unknown) => err),
}));
mockNuxtImport('navigateTo', () => navigateToMock);
mockNuxtImport('abortNavigation', () => abortNavigationMock);

describe('T4 auth store (session in sessionStorage)', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    sessionStorage.clear();
    signOut();
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('login stores token, expiry and user in sessionStorage; logout clears them', async () => {
    fetch.on('POST', '/auth/login', loginResult(USERS.reviewer));
    const auth = useAuthStore();
    const before = Date.now();
    await auth.login('rev1', 'a valid password here');
    expect(auth.isLoggedIn).toBe(true);
    expect(auth.role).toBe('reviewer');
    const stored = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '{}');
    expect(stored.token).toBe('token-reviewer');
    expect(stored.user).toEqual(USERS.reviewer);
    expect(stored.expiresAt).toBeGreaterThanOrEqual(before + 28800 * 1000);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    auth.logout();
    expect(auth.isLoggedIn).toBe(false);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('an expired expiresAt makes isLoggedIn false', () => {
    const auth = useAuthStore();
    auth.setSession(loginResult(USERS.reviewer));
    auth.expiresAt = Date.now() - 1000;
    expect(auth.isLoggedIn).toBe(false);
    expect(auth.role).toBeNull();
  });

  it('restore() confirms the session with /auth/me and clears it when that fails', async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: 'stale', expiresAt: Date.now() + 60000, user: USERS.reviewer }));
    fetch.on('GET', '/auth/me', () => { throw httpError(401, 'invalid or expired token', 'Unauthorized'); });
    const auth = useAuthStore();
    await auth.restore();
    expect(auth.isLoggedIn).toBe(false);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();

    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: 'fresh', expiresAt: Date.now() + 60000, user: USERS.reviewer }));
    fetch.on('GET', '/auth/me', USERS.reviewer);
    await auth.restore();
    expect(auth.isLoggedIn).toBe(true);
    expect(fetch.requests('GET', '/auth/me').at(-1)?.headers.Authorization).toBe('Bearer fresh');
  });
});

describe('T5 useApi', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    sessionStorage.clear();
    signOut();
    navigateToMock.mockClear();
    fetch = new FetchStub().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('adds Authorization only when logged in', async () => {
    fetch.on('GET', '/categories', []);
    await useApi().categories();
    expect(fetch.calls[0].headers.Authorization).toBeUndefined();
    signIn('reviewer');
    await useApi().categories();
    expect(fetch.calls[1].headers.Authorization).toBe('Bearer token-reviewer');
  });

  it('a 401 on a protected call logs out and redirects with reason=expired', async () => {
    signIn('reviewer');
    fetch.on('GET', '/complaints', () => { throw httpError(401, 'invalid or expired token', 'Unauthorized'); });
    await expect(useApi().listComplaints('pending', 100)).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore().isLoggedIn).toBe(false);
    expect(navigateToMock).toHaveBeenCalledTimes(1);
    const target = navigateToMock.mock.calls[0][0] as { path: string; query: Record<string, string> };
    expect(target.path).toBe('/login');
    expect(target.query.reason).toBe('expired');
    expect(typeof target.query.redirect).toBe('string');
  });

  it('a 401 on /auth/login does not redirect', async () => {
    fetch.on('POST', '/auth/login', () => { throw httpError(401, 'invalid username or password', 'Unauthorized'); });
    await expect(useApi().login('x', 'y')).rejects.toMatchObject({ status: 401, messages: ['invalid username or password'] });
    expect(navigateToMock).not.toHaveBeenCalled();
  });
});

describe('T6 middleware', () => {
  const to = (path: string, access: unknown) => ({ path, fullPath: path, meta: { access }, query: {}, params: {}, hash: '', name: undefined, matched: [], redirectedFrom: undefined }) as never;
  const from = to('/', 'public');
  beforeEach(() => {
    navigateToMock.mockClear();
    abortNavigationMock.mockClear();
  });

  it('anonymous on /review goes to /login?redirect=/review', async () => {
    signOut();
    const result = await authMiddleware(to('/review', ['reviewer', 'admin']), from);
    expect(navigateToMock).toHaveBeenCalledWith({ path: '/login', query: { redirect: '/review' } });
    expect(result).toEqual({ path: '/login', query: { redirect: '/review' } });
  });

  it('a submitter on /review sees the 403 view', async () => {
    signIn('submitter');
    await authMiddleware(to('/review', ['reviewer', 'admin']), from);
    expect(abortNavigationMock).toHaveBeenCalledTimes(1);
    const err = abortNavigationMock.mock.calls[0][0] as { statusCode: number; statusMessage: string };
    expect(err.statusCode).toBe(403);
    expect(err.statusMessage).toBe("You don't have access to this page.");
  });

  it('a reviewer on /admin sees the 403 view', async () => {
    signIn('reviewer');
    await authMiddleware(to('/admin', ['admin']), from);
    expect(abortNavigationMock).toHaveBeenCalledTimes(1);
    expect(navigateToMock).not.toHaveBeenCalled();
  });

  it('anyone may open /complaints/new; a logged-in user passes a user page', async () => {
    signOut();
    expect(await authMiddleware(to('/complaints/new', 'public'), from)).toBeUndefined();
    signIn('submitter');
    expect(await authMiddleware(to('/account/password', 'user'), from)).toBeUndefined();
    expect(navigateToMock).not.toHaveBeenCalled();
    expect(abortNavigationMock).not.toHaveBeenCalled();
  });
});
