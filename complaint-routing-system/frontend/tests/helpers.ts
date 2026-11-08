/**
 * Test helpers: a programmable $fetch stub (the API is always mocked; no test
 * reaches the backend, the ML service or the database) and session helpers.
 */
import { vi } from 'vitest';

import type { Actor, ComplaintRecord, LoginResult, PredictionRecord } from '~/types';

export interface RecordedCall {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
  query: Record<string, unknown> | undefined;
}

export type Handler = (call: RecordedCall) => unknown;

export class FetchStub {
  readonly calls: RecordedCall[] = [];
  private readonly handlers = new Map<string, Handler>();

  on(method: string, path: string, handler: Handler | unknown): this {
    this.handlers.set(`${method.toUpperCase()} ${path}`, typeof handler === 'function' ? (handler as Handler) : () => handler);
    return this;
  }

  install(): this {
    vi.stubGlobal('$fetch', async (input: string, options: Record<string, unknown> = {}) => {
      const method = String(options.method ?? 'GET').toUpperCase();
      const path = pathOf(input, options.baseURL as string | undefined);
      const call: RecordedCall = {
        method, path, body: options.body, headers: (options.headers as Record<string, string>) ?? {}, query: options.query as Record<string, unknown> | undefined,
      };
      this.calls.push(call);
      const handler = this.handlers.get(`${method} ${path}`) ?? this.handlers.get(`${method} ${path.replace(/\/[0-9a-f-]{36}(\/|$)/, '/:id$1')}`);
      if (!handler) throw httpError(404, `no stub for ${method} ${path}`);
      return handler(call);
    });
    return this;
  }

  requests(method: string, path: string): RecordedCall[] {
    return this.calls.filter((c) => c.method === method.toUpperCase() && c.path === path);
  }
}

function pathOf(input: string, baseURL?: string): string {
  let url = input;
  if (baseURL && url.startsWith(baseURL)) url = url.slice(baseURL.length);
  url = url.replace(/^https?:\/\/[^/]+\/api/, '');
  const q = url.indexOf('?');
  return q >= 0 ? url.slice(0, q) : url;
}

/** An error shaped like ofetch's FetchError for a JSON error body. */
export function httpError(status: number, message: string | string[], error = 'Error'): Error & { response: { status: number }; data: unknown } {
  const err = new Error(typeof message === 'string' ? message : message.join('; ')) as Error & { response: { status: number }; data: unknown };
  err.response = { status };
  err.data = { statusCode: status, message, error };
  return err;
}

/**
 * An error shaped like ofetch's for a `responseType: 'blob'` request: `data`,
 * `response` and `status` are read-only getters, and the body is a real Blob.
 */
export function blobHttpError(status: number, body: string, type = 'application/json'): Error {
  const err = new Error(`[GET] request failed: ${status}`);
  const data = new Blob([body], { type });
  Object.defineProperty(err, 'data', { get: () => data, enumerable: true });
  Object.defineProperty(err, 'response', { get: () => ({ status }), enumerable: true });
  Object.defineProperty(err, 'status', { get: () => status, enumerable: true });
  return err;
}

/** A network failure: no response at all. */
export const networkError = (): Error => Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' });

export const USERS: Record<string, Actor> = {
  submitter: { user_id: '11111111-1111-4111-8111-111111111111', username: 'sub1', display_name: 'Sub One', role: 'submitter', department_name: null },
  reviewer: { user_id: '22222222-2222-4222-8222-222222222222', username: 'rev1', display_name: 'Rev One', role: 'reviewer', department_name: null },
  admin: { user_id: '33333333-3333-4333-8333-333333333333', username: 'adm1', display_name: 'Adm One', role: 'admin', department_name: null },
  superadmin: { user_id: '55555555-5555-4555-8555-555555555555', username: 'super1', display_name: 'Super One', role: 'superadmin', department_name: null },
  /** a reviewer scoped to one department (sees and decides its complaints only) */
  sanitation: { user_id: '44444444-4444-4444-8444-444444444444', username: 'sanitation', display_name: 'Sanitation Department', role: 'reviewer', department_name: 'Sanitation Department' },
  /** a department admin: works the office's complaints and manages its reviewers */
  roadsAdmin: { user_id: '77777777-7777-4777-8777-777777777777', username: 'publicworks.admin', display_name: 'Public Works Department admin', role: 'department_admin', department_name: 'Public Works Department' },
};

export const loginResult = (user: Actor): LoginResult => ({ access_token: `token-${user.role}`, token_type: 'Bearer', expires_in: 28800, user });

/** Puts a session into the store without calling the API. */
export function signIn(role: keyof typeof USERS): Actor {
  const auth = useAuthStore();
  auth.setSession(loginResult(USERS[role]));
  auth.restored = true;
  return USERS[role];
}

export function signOut(): void {
  const auth = useAuthStore();
  auth.logout();
  auth.restored = true;
}

export const CATEGORIES = [
  { category: 'Building Maintenance', department: 'Facilities Maintenance Department' },
  { category: 'Graffiti & Vandalism', department: 'Facilities Maintenance Department' },
  { category: 'Noise & Disturbance', department: 'Police Department (Non-Emergency)' },
  { category: 'Parking & Vehicles', department: 'Traffic & Parking Management' },
  { category: 'Parks & Grounds', department: 'Parks & Recreation Department' },
  { category: 'Public Health & Pests', department: 'Health & Safety Office' },
  { category: 'Road Infrastructure', department: 'Public Works Department' },
  { category: 'Street Lighting & Signals', department: 'Public Works Department' },
  { category: 'Waste & Sanitation', department: 'Sanitation Department' },
  { category: 'Water & Sewer', department: 'Water Services Department' },
];

export const DEPARTMENTS = [
  { name: 'Facilities Maintenance Department', contact_email: 'facilities@example.org', is_fallback: false },
  { name: 'Health & Safety Office', contact_email: 'healthsafety@example.org', is_fallback: false },
  { name: 'Needs Manual Review', contact_email: 'servicedesk@example.org', is_fallback: true },
  { name: 'Parks & Recreation Department', contact_email: 'parks@example.org', is_fallback: false },
  { name: 'Police Department (Non-Emergency)', contact_email: 'police-nonemergency@example.org', is_fallback: false },
  { name: 'Public Works Department', contact_email: 'publicworks@example.org', is_fallback: false },
  { name: 'Sanitation Department', contact_email: 'sanitation@example.org', is_fallback: false },
  { name: 'Traffic & Parking Management', contact_email: 'parking@example.org', is_fallback: false },
  { name: 'Water Services Department', contact_email: 'water@example.org', is_fallback: false },
];

export const POTHOLE = 'there is a large pothole on the main road near the bus stop';

export function prediction(overrides: Record<string, unknown> = {}): PredictionRecord {
  return {
    prediction_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    complaint_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    model_name: 'linear_svm',
    model_version: 'linear_svm@2026-09-20T22:50:32+00:00',
    model_artifact_sha256: 'eff6b4de528b3dea6b87efc981ce0d76fd83853732a063b0c92b072cd1aede25',
    threshold_used: 0.65,
    model_input_text: POTHOLE,
    normalized_text: POTHOLE,
    predicted_category: 'Road Infrastructure',
    confidence: 0.9959,
    confidence_type: 'calibrated_probability',
    needs_manual_review: false,
    review_reason: null,
    predicted_department: 'Public Works Department',
    latency_ms: 7.3,
    predicted_at_utc: '2026-09-27T12:00:00.000Z',
    ...overrides,
  } as PredictionRecord;
}

export function record(overrides: Record<string, unknown> = {}, predictionOverrides: Record<string, unknown> | null = {}): ComplaintRecord {
  const p = predictionOverrides === null ? null : prediction(predictionOverrides);
  return {
    complaint: {
      complaint_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', submitted_at_utc: '2026-09-27T11:59:00.000Z', channel: 'web', raw_text: POTHOLE,
      structured: null, pii_flag: false, created_at_utc: '2026-09-27T11:59:00.000Z', location: null,
    },
    blind: false,
    prediction_withheld: false,
    prediction: p,
    predictions: p ? [p] : [],
    reviews: [],
    latest_review: null,
    status: 'pending',
    ...overrides,
  } as ComplaintRecord;
}

export const flush = async (ms = 0): Promise<void> => {
  await new Promise((r) => setTimeout(r, ms));
  await nextTick();
};
