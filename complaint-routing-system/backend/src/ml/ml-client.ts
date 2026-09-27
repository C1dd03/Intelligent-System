/**
 * HTTP client for the internal Python ML service (roadmap step 1), using
 * Node's built-in fetch with AbortSignal.timeout. It never loads a model,
 * never sends or overrides a threshold, and never touches the database.
 */
import { Inject, Injectable } from '@nestjs/common';

import { MlClientError } from './ml-client-error';
import { isMlPrediction, MlPrediction, predictionProblems } from './prediction-contract';

export const ML_BASE_URL = 'ML_BASE_URL';
export const ML_PREDICT_TIMEOUT_MS = 10000;
export const ML_HEALTH_TIMEOUT_MS = 3000;

export interface MlHealth {
  status: string;
  service?: string;
  version?: string;
  model_loaded?: boolean;
  model_name?: string;
  model_version?: string;
  model_artifact_sha256?: string;
  threshold_used?: number | null;
}

@Injectable()
export class MlClient {
  /** Timeouts are instance fields so tests can shorten them; production uses the constants. */
  predictTimeoutMs = ML_PREDICT_TIMEOUT_MS;
  healthTimeoutMs = ML_HEALTH_TIMEOUT_MS;

  constructor(@Inject(ML_BASE_URL) private readonly baseUrl: string) {}

  /** POST {baseUrl}/predict with exactly {"text": text}. */
  async predict(text: string): Promise<MlPrediction> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(this.predictTimeoutMs),
      });
    } catch (error) {
      throw new MlClientError('unavailable', `ML service unreachable: ${describeNetworkError(error)}`);
    }
    if (response.status >= 500) {
      throw new MlClientError('unavailable', `ML service failed with HTTP ${response.status}`);
    }
    if (response.status >= 400) {
      const detail = await readDetail(response);
      throw new MlClientError('rejected', `ML service rejected the request (HTTP ${response.status}): ${detail}`, detail);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new MlClientError('invalid_response', 'ML service returned a non-JSON body');
    }
    if (!isMlPrediction(body)) {
      const problems = predictionProblems(body);
      throw new MlClientError('invalid_response', `ML response fails the prediction contract: ${problems.join('; ')}`, problems);
    }
    return body;
  }

  /** GET {baseUrl}/health. */
  async health(): Promise<MlHealth> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(this.healthTimeoutMs) });
    } catch (error) {
      throw new MlClientError('unavailable', `ML service unreachable: ${describeNetworkError(error)}`);
    }
    if (!response.ok) throw new MlClientError('unavailable', `ML service health returned HTTP ${response.status}`);
    try {
      return (await response.json()) as MlHealth;
    } catch {
      throw new MlClientError('invalid_response', 'ML service health returned a non-JSON body');
    }
  }
}

function describeNetworkError(error: unknown): string {
  const err = (error ?? {}) as { name?: string; code?: string; cause?: { code?: string } };
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'timeout';
  return err.cause?.code ?? err.code ?? err.name ?? 'network error';
}

/** The service's `detail` (FastAPI) as a short string; it never echoes the text itself. */
async function readDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    return typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail ?? body).slice(0, 500);
  } catch {
    return `HTTP ${response.status}`;
  }
}
