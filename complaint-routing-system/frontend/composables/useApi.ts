/**
 * The only place the frontend talks to the backend. One wrapper around $fetch
 * with the base URL from runtimeConfig.public.apiBase, the bearer token when
 * logged in, and errors normalised to ApiError. A 401 from any call except
 * /auth/login ends the session and sends the user to the login page.
 * Every endpoint is a typed function here, and nowhere else.
 */
import type {
  Actor, CategoryEntry, ChangePassword, ComplaintRecord, ComplaintStatus, CreateUser, DashboardSummary, Department, LoginResult,
  ResetPassword, ReviewRequest, SubmitComplaint, SubmitResult, UpdateUser, UserView,
} from '~/types';
import { toApiError } from '~/utils/errors';

type Method = 'GET' | 'POST' | 'PATCH';

export function useApi() {
  const config = useRuntimeConfig();
  const apiBase = config.public.apiBase as string;
  const auth = useAuthStore();

  async function request<T>(method: Method, path: string, body?: unknown, query?: Record<string, string | number>): Promise<T> {
    const headers: Record<string, string> = {};
    if (auth.isLoggedIn && auth.token) headers.Authorization = `Bearer ${auth.token}`;
    try {
      return await $fetch<T>(path, { baseURL: apiBase, method, body: body as Record<string, unknown> | undefined, query, headers });
    } catch (e) {
      const error = toApiError(e, apiBase);
      if (error.status === 401 && path !== '/auth/login') {
        auth.logout();
        const route = useRoute();
        await navigateTo({ path: '/login', query: { reason: 'expired', redirect: route.fullPath } });
      }
      throw error;
    }
  }

  return {
    // auth
    login: (username: string, password: string) => request<LoginResult>('POST', '/auth/login', { username, password }),
    me: () => request<Actor>('GET', '/auth/me'),
    changePassword: (body: ChangePassword) => request<void>('POST', '/auth/password', body),
    // complaints and reviews
    /** Decision G4: the form sends the text and the channel only; structured fields and pii_flag stay at their backend defaults. */
    submitComplaint: (body: Pick<SubmitComplaint, 'text' | 'channel'>) => request<SubmitResult>('POST', '/complaints', body),
    listComplaints: (status: ComplaintStatus, limit: number) => request<ComplaintRecord[]>('GET', '/complaints', undefined, { status, limit }),
    getComplaint: (id: string, reveal = false) => request<ComplaintRecord>('GET', `/complaints/${id}`, undefined, reveal ? { reveal: 1 } : undefined),
    retryPrediction: (id: string) => request<ComplaintRecord>('POST', `/complaints/${id}/prediction`),
    review: (id: string, body: ReviewRequest) => request<ComplaintRecord>('POST', `/complaints/${id}/reviews`, body),
    // reference data
    categories: () => request<CategoryEntry[]>('GET', '/categories'),
    departments: () => request<Department[]>('GET', '/departments'),
    // dashboard
    dashboardSummary: () => request<DashboardSummary>('GET', '/dashboard/summary'),
    // users (admin)
    listUsers: () => request<UserView[]>('GET', '/users'),
    createUser: (body: CreateUser) => request<UserView>('POST', '/users', body),
    updateUser: (id: string, body: UpdateUser) => request<UserView>('PATCH', `/users/${id}`, body),
    resetPassword: (id: string, body: ResetPassword) => request<void>('POST', `/users/${id}/password`, body),
  };
}
