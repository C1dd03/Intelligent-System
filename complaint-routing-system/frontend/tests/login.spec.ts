/**
 * T19 the sign-in page: the behaviour its redesign must keep (submit, redirect,
 * error messages, autocomplete) and the design (show-password button, wording,
 * identity panel, theme colours only). The API is mocked: no sign-in is attempted.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AuthLayout from '~/layouts/auth.vue';
import LoginPage from '~/pages/login.vue';
import { networkMessage } from '~/utils/errors';
import { FetchStub, flush, httpError, loginResult, networkError, signOut, USERS } from './helpers';

const { navigateToMock } = vi.hoisted(() => ({ navigateToMock: vi.fn((target: unknown) => target) }));
mockNuxtImport('navigateTo', () => navigateToMock);

const usernameInput = (w: VueWrapper) => w.find('[data-testid="username"] input');
const passwordInput = (w: VueWrapper) => w.find('[data-testid="password"] input');

async function fillAndSubmit(w: VueWrapper): Promise<void> {
  await usernameInput(w).setValue('typed.name');
  await passwordInput(w).setValue('a typed password');
  await w.find('form').trigger('submit');
  await flush(20);
}

describe('T19 sign-in page: behaviour', () => {
  let fetch: FetchStub;
  beforeEach(() => {
    sessionStorage.clear();
    signOut();
    navigateToMock.mockClear();
    fetch = new FetchStub().install();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    signOut();
  });

  it('the Sign in button is disabled until both fields are filled', async () => {
    const w = await mountSuspended(LoginPage, { route: '/login' });
    const button = () => w.find('[data-testid="sign-in"]');
    expect(button().attributes('disabled')).toBeDefined();
    await usernameInput(w).setValue('typed.name');
    expect(button().attributes('disabled')).toBeDefined();
    await passwordInput(w).setValue('a typed password');
    expect(button().attributes('disabled')).toBeUndefined();
    await usernameInput(w).setValue('');
    expect(button().attributes('disabled')).toBeDefined();
  });

  it('success sends one POST /auth/login with what was typed, then goes to the start page', async () => {
    fetch.on('POST', '/auth/login', loginResult(USERS.roadsAdmin));
    const w = await mountSuspended(LoginPage, { route: '/login' });
    await fillAndSubmit(w);
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.requests('POST', '/auth/login')[0].body).toEqual({ username: 'typed.name', password: 'a typed password' });
    expect(navigateToMock).toHaveBeenCalledTimes(1);
    expect(navigateToMock).toHaveBeenCalledWith('/', { replace: true });
  });

  it.each([
    ['/login?redirect=/review', '/review'],
    ['/login?redirect=https://example.org', '/'],
  ])('%s goes to %s after signing in', async (route, target) => {
    fetch.on('POST', '/auth/login', loginResult(USERS.roadsAdmin));
    const w = await mountSuspended(LoginPage, { route });
    await fillAndSubmit(w);
    expect(navigateToMock).toHaveBeenCalledWith(target, { replace: true });
  });

  it.each([
    [401, 'invalid username or password', 'Invalid username or password.'],
    [429, 'too many attempts', 'Too many failed sign-in attempts. Try again in 15 minutes.'],
  ])('a %i shows its own message in the alert and stays on the page', async (status, backendMessage, shown) => {
    fetch.on('POST', '/auth/login', () => { throw httpError(status, backendMessage); });
    const w = await mountSuspended(LoginPage, { route: '/login' });
    await fillAndSubmit(w);
    const alert = w.find('[data-testid="login-error"]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toContain(shown);
    expect(navigateToMock).not.toHaveBeenCalled();
  });

  it('any other failure shows the backend\'s message; a network failure the same message as toApiError', async () => {
    fetch.on('POST', '/auth/login', () => { throw httpError(503, 'the service is restarting'); });
    const w = await mountSuspended(LoginPage, { route: '/login' });
    await fillAndSubmit(w);
    expect(w.find('[data-testid="login-error"]').text()).toContain('the service is restarting');

    fetch.on('POST', '/auth/login', () => { throw networkError(); });
    await w.find('form').trigger('submit');
    await flush(20);
    expect(w.find('[data-testid="login-error"]').text()).toContain(networkMessage(useRuntimeConfig().public.apiBase as string));
    expect(navigateToMock).not.toHaveBeenCalled();
  });

  it('?reason=expired says the session has ended', async () => {
    const w = await mountSuspended(LoginPage, { route: '/login?reason=expired' });
    expect(w.text()).toContain('Your session has ended. Please sign in again.');
    expect(fetch.calls).toHaveLength(0);
  });

  it('the fields keep their autocomplete values', async () => {
    const w = await mountSuspended(LoginPage, { route: '/login' });
    expect(usernameInput(w).attributes('autocomplete')).toBe('username');
    expect(passwordInput(w).attributes('autocomplete')).toBe('current-password');
  });
});

describe('T19 sign-in page: design', () => {
  const ROOT = resolve(__dirname, '..');
  const revealButton = (w: VueWrapper) => w.find('[data-testid="password"] button');
  let fetch: FetchStub;
  beforeEach(() => {
    sessionStorage.clear();
    signOut();
    navigateToMock.mockClear();
    fetch = new FetchStub().install();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    signOut();
  });

  it('the show-password button changes the input, its label and its pressed state, and sends nothing', async () => {
    const w = await mountSuspended(LoginPage, { route: '/login' });
    await passwordInput(w).setValue('a typed password');
    expect(revealButton(w).attributes('type')).toBe('button');
    expect(passwordInput(w).attributes('type')).toBe('password');
    expect(revealButton(w).attributes('aria-label')).toBe('Show password');
    expect(revealButton(w).attributes('aria-pressed')).toBe('false');

    await revealButton(w).trigger('click');
    expect(passwordInput(w).attributes('type')).toBe('text');
    expect(revealButton(w).attributes('aria-label')).toBe('Hide password');
    expect(revealButton(w).attributes('aria-pressed')).toBe('true');

    await revealButton(w).trigger('click');
    expect(passwordInput(w).attributes('type')).toBe('password');
    expect(revealButton(w).attributes('aria-label')).toBe('Show password');
    expect(revealButton(w).attributes('aria-pressed')).toBe('false');
    expect(fetch.calls).toHaveLength(0);
  });

  it('a submit hides the password again, also when the sign-in fails', async () => {
    fetch.on('POST', '/auth/login', () => { throw httpError(401, 'invalid username or password'); });
    const w = await mountSuspended(LoginPage, { route: '/login' });
    await revealButton(w).trigger('click');
    expect(passwordInput(w).attributes('type')).toBe('text');
    await fillAndSubmit(w);
    expect(fetch.requests('POST', '/auth/login')).toHaveLength(1);
    expect(passwordInput(w).attributes('type')).toBe('password');
    expect(revealButton(w).attributes('aria-pressed')).toBe('false');
  });

  it('residents are sent to the complaint form', async () => {
    const w = await mountSuspended(LoginPage, { route: '/login' });
    const link = w.find('a[href="/complaints/new"]');
    expect(link.exists()).toBe(true);
    expect(link.text()).toBe('Submit a complaint');
  });

  it('the agreed wording is there and the old caption is gone', async () => {
    const w = await mountSuspended(LoginPage, { route: '/login' });
    expect(w.find('h1').text()).toBe('Sign in');
    expect(w.text()).toContain('For office staff and the super administrator.');
    expect(w.text()).toContain("Reporting a problem? You don't need an account.");
    expect(w.text()).toContain('Accounts are created and reset by the super administrator.');
    expect(w.find('[data-testid="username"] label').text()).toBe('Username');
    expect(w.find('[data-testid="password"] label').text()).toBe('Password');
    expect(w.find('[data-testid="sign-in"]').text()).toBe('Sign in');
    expect(w.text()).not.toContain('Accounts are created by an administrator.');
    expect(w.text()).not.toContain('Submitting a complaint does not require an account.');
  });

  it('offers no recovery, registration or account hints', async () => {
    const w = await mountSuspended(LoginPage, { route: '/login' });
    const text = w.text().toLowerCase();
    for (const word of ['forgot', 'remember me', 'register', 'sign up', '.admin']) expect(text).not.toContain(word);
  });

  it('the layout shows the system name, the description and the three steps in order, renders the slot, and has no h1', async () => {
    const w = await mountSuspended(AuthLayout, { slots: { default: () => 'the form slot' } });
    expect(w.text()).toContain('Complaint Routing System');
    expect(w.text()).toContain('Public service complaints, decided by the office responsible.');
    expect(w.findAll('ol li').map((li) => li.text())).toEqual([
      'A resident reports a problem',
      'The model suggests an office',
      'The office reviews and decides',
    ]);
    expect(w.text()).toContain('the form slot');
    expect(w.findAll('h1')).toHaveLength(0);
    expect(w.findAll('.auth-identity a, .auth-identity button, .auth-identity input')).toHaveLength(0);
  });

  it.each(['layouts/auth.vue', 'pages/login.vue'])('%s takes its colours from the theme and loads nothing from elsewhere', (file) => {
    const styles = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
    expect(styles).toContain('--v-theme-primary');
    expect(styles).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(styles).not.toMatch(/\b(rgb|hsl)a?\(\s*[\d.]/i);
    expect(styles).not.toMatch(/https?:/i);
  });
});
