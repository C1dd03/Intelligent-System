/** Normalises a failed backend call ({ statusCode, message, error } or a network failure). */

export interface ApiError {
  status: number;
  messages: string[];
}

interface FetchLike {
  status?: number;
  statusCode?: number;
  response?: { status?: number };
  data?: unknown;
  message?: string;
}

export const networkMessage = (apiBase: string): string => `Cannot reach the backend at ${apiBase}. Is it running?`;

export function toApiError(e: unknown, apiBase = ''): ApiError {
  const err = (e ?? {}) as FetchLike;
  const status = err.response?.status ?? err.status ?? err.statusCode ?? 0;
  if (!status) return { status: 0, messages: [networkMessage(apiBase)] };
  const data = (err.data ?? {}) as { message?: unknown; error?: unknown };
  let messages: string[];
  if (Array.isArray(data.message)) messages = data.message.map(String);
  else if (typeof data.message === 'string' && data.message) messages = [data.message];
  else if (typeof data.error === 'string') messages = [data.error];
  else messages = [`Request failed (HTTP ${status})`];
  return { status, messages };
}

/**
 * A failed download (`responseType: 'blob'`) carries the backend's JSON error
 * body as a Blob, so `toApiError` would only see "Request failed (HTTP n)".
 * This reads the Blob and returns an equivalent error whose `data` is the
 * parsed body. ofetch's error exposes `data` through a getter, so the error is
 * copied, not modified. Anything else (or a body that is not JSON) is returned
 * unchanged.
 */
export async function withReadableBody(e: unknown): Promise<unknown> {
  const err = (e ?? {}) as FetchLike;
  if (typeof Blob === 'undefined' || !(err.data instanceof Blob)) return e;
  try {
    const data: unknown = JSON.parse(await err.data.text());
    return { status: err.status, statusCode: err.statusCode, response: err.response, message: err.message, data };
  } catch {
    return e;
  }
}

export const isApiError = (e: unknown): e is ApiError =>
  typeof e === 'object' && e !== null && 'status' in e && 'messages' in e && Array.isArray((e as ApiError).messages);
