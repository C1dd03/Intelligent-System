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

export const isApiError = (e: unknown): e is ApiError =>
  typeof e === 'object' && e !== null && 'status' in e && 'messages' in e && Array.isArray((e as ApiError).messages);
