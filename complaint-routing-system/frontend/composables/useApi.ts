/**
 * The only place the frontend talks to the backend. One wrapper around $fetch
 * with the base URL from runtimeConfig.public.apiBase, the bearer token when
 * logged in, and errors normalised to ApiError. A 401 from any call except
 * /auth/login ends the session and sends the user to the login page.
 * Every endpoint is a typed function here, and nowhere else.
 */
import type {
  Actor, AuditEntry, CategoryEntry, ChangePassword, ComplaintRecord, ComplaintStatus, CreateExport, CreateUser, DashboardSummary,
  DatasetVersion, Department, ExportManifest, LabelQuality, LoginResult, PlaceResult, ResetPassword, ReverseResult, ReviewRecord,
  ReviewRequest, SampleResult, SubmitComplaint, SubmitResult, UpdateUser, UserView,
} from '~/types';
import { toApiError, withReadableBody } from '~/utils/errors';

type Method = 'GET' | 'POST' | 'PATCH';

export function useApi() {
  const config = useRuntimeConfig();
  const apiBase = config.public.apiBase as string;
  const auth = useAuthStore();

  async function request<T>(
    method: Method, path: string, body?: unknown, query?: Record<string, string | number>, responseType?: 'blob',
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (auth.isLoggedIn && auth.token) headers.Authorization = `Bearer ${auth.token}`;
    try {
      return await $fetch<T>(path, {
        baseURL: apiBase, method, body: body as Record<string, unknown> | undefined, query, headers, ...(responseType ? { responseType } : {}),
      });
    } catch (e) {
      // a failed blob download carries its JSON error body as a Blob
      const error = toApiError(responseType === 'blob' ? await withReadableBody(e) : e, apiBase);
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
    /**
     * Decision G4: the form sends the text, the channel, the confirmed location (or none) and the
     * submission_key it repeats on retries; structured fields and pii_flag stay at their backend defaults.
     */
    submitComplaint: (body: Pick<SubmitComplaint, 'text' | 'channel' | 'location' | 'submission_key'>) => request<SubmitResult>('POST', '/complaints', body),
    listComplaints: (status: ComplaintStatus, limit: number) => request<ComplaintRecord[]>('GET', '/complaints', undefined, { status, limit }),
    getComplaint: (id: string, reveal = false) => request<ComplaintRecord>('GET', `/complaints/${id}`, undefined, reveal ? { reveal: 1 } : undefined),
    retryPrediction: (id: string) => request<ComplaintRecord>('POST', `/complaints/${id}/prediction`),
    review: (id: string, body: ReviewRequest) => request<ComplaintRecord>('POST', `/complaints/${id}/reviews`, body),
    // data quality (step 6; admin only)
    assignBlind: (id: string) => request<ComplaintRecord>('POST', `/complaints/${id}/blind`),
    sampleBlind: (count: number) => request<SampleResult>('POST', '/blind-assignments/sample', { count }),
    setLabelQuality: (reviewId: string, labelQuality: LabelQuality) => request<ReviewRecord>('PATCH', `/reviews/${reviewId}/label-quality`, { label_quality: labelQuality }),
    excludeReview: (reviewId: string, reason: string) => request<ReviewRecord>('POST', `/reviews/${reviewId}/exclusion`, { reason }),
    createExport: (body: CreateExport) => request<ExportManifest>('POST', '/datasets', body),
    listDatasets: () => request<DatasetVersion[]>('GET', '/datasets'),
    /** The CSV as a Blob, fetched with the bearer token (a plain link could not send it). */
    downloadDataset: (versionId: string) => request<Blob>('GET', `/datasets/${versionId}/file`, undefined, undefined, 'blob'),
    // reference data
    categories: () => request<CategoryEntry[]>('GET', '/categories'),
    departments: () => request<Department[]>('GET', '/departments'),
    // address lookup for the complaint map (public; the backend proxies and rate-limits it)
    geocodeSearch: (q: string, near?: { lat: number; lng: number }) =>
      request<PlaceResult[]>('GET', '/geocode/search', undefined, near ? { q, lat: near.lat, lng: near.lng } : { q }),
    geocodeReverse: (lat: number, lng: number) => request<ReverseResult>('GET', '/geocode/reverse', undefined, { lat, lng }),
    // dashboard
    dashboardSummary: () => request<DashboardSummary>('GET', '/dashboard/summary'),
    // audit trail (superadmin)
    auditTrail: (query: { limit?: number; before_id?: string; action?: string; entity_id?: string } = {}) =>
      request<AuditEntry[]>('GET', '/audit', undefined, Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string | number>),
    // users (admin)
    listUsers: () => request<UserView[]>('GET', '/users'),
    createUser: (body: CreateUser) => request<UserView>('POST', '/users', body),
    updateUser: (id: string, body: UpdateUser) => request<UserView>('PATCH', `/users/${id}`, body),
    resetPassword: (id: string, body: ResetPassword) => request<void>('POST', `/users/${id}/password`, body),
  };
}
