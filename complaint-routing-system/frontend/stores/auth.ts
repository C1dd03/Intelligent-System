/**
 * Session (decision G2): token, expiry and user in Pinia, persisted to
 * sessionStorage under one key so each tab has its own session and closing
 * the tab ends it. Never localStorage, never cookies. Cleared on logout, on a
 * 401 from a protected call (composables/useApi.ts) and when the expiry passes.
 */
import { defineStore } from 'pinia';

import type { Actor, LoginResult } from '~/types';

export const SESSION_KEY = 'crs.session';

interface StoredSession {
  token: string;
  expiresAt: number;
  user: Actor;
}

function readStorage(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof parsed.token !== 'string' || typeof parsed.expiresAt !== 'number' || !parsed.user) return null;
    return parsed as StoredSession;
  } catch {
    return null;
  }
}

function writeStorage(session: StoredSession | null): void {
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable: the in-memory state still works for this page */
  }
}

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(null);
  const expiresAt = ref<number | null>(null);
  const user = ref<Actor | null>(null);
  const restored = ref(false);

  const isLoggedIn = computed(() => token.value !== null && expiresAt.value !== null && expiresAt.value > Date.now());
  const role = computed(() => (isLoggedIn.value ? user.value?.role ?? null : null));

  function setSession(result: LoginResult): void {
    token.value = result.access_token;
    expiresAt.value = Date.now() + result.expires_in * 1000;
    user.value = result.user;
    writeStorage({ token: token.value, expiresAt: expiresAt.value, user: result.user });
  }

  function logout(): void {
    token.value = null;
    expiresAt.value = null;
    user.value = null;
    writeStorage(null);
  }

  async function login(username: string, password: string): Promise<Actor> {
    const apiBase = useRuntimeConfig().public.apiBase as string;
    const result = await $fetch<LoginResult>('/auth/login', { baseURL: apiBase, method: 'POST', body: { username, password } });
    setSession(result);
    return result.user;
  }

  /** Reads sessionStorage, then confirms the token with GET /auth/me; any failure clears the session. */
  async function restore(): Promise<void> {
    restored.value = true;
    const stored = readStorage();
    if (!stored || stored.expiresAt <= Date.now()) {
      logout();
      return;
    }
    token.value = stored.token;
    expiresAt.value = stored.expiresAt;
    user.value = stored.user;
    try {
      const apiBase = useRuntimeConfig().public.apiBase as string;
      const me = await $fetch<Actor>('/auth/me', { baseURL: apiBase, headers: { Authorization: `Bearer ${stored.token}` } });
      user.value = me;
      writeStorage({ token: stored.token, expiresAt: stored.expiresAt, user: me });
    } catch {
      logout();
    }
  }

  return { token, expiresAt, user, restored, isLoggedIn, role, login, logout, restore, setSession };
});
