/**
 * In-process stand-in for the Python ML service. Each test programs the
 * /predict and /health answers; every request is recorded. Default answers are
 * valid contract bodies built from the Step 2 fixtures.
 */
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { ARTIFACT_SHA256, ROAD_PREDICTION } from '../database/support';

export interface StubResponse {
  status: number;
  body: unknown;
  delayMs?: number;
  /** destroy the socket instead of answering (connection reset) */
  drop?: boolean;
}

export interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
}

export const MODEL_VERSION = 'linear_svm@2026-09-20T22:50:32+00:00';

/** A contract-valid /predict body for `text` (the Road Infrastructure fixture unless overridden). */
export function predictionBody(text: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    model_name: 'linear_svm',
    model_version: MODEL_VERSION,
    model_artifact_sha256: ARTIFACT_SHA256,
    threshold_used: ROAD_PREDICTION.threshold_used,
    model_input_text: text,
    normalized_text: text.trim().toLowerCase(),
    predicted_category: ROAD_PREDICTION.predicted_category,
    confidence: ROAD_PREDICTION.confidence,
    confidence_type: ROAD_PREDICTION.confidence_type,
    needs_manual_review: ROAD_PREDICTION.needs_manual_review,
    review_reason: ROAD_PREDICTION.review_reason,
    predicted_department: ROAD_PREDICTION.predicted_department,
    latency_ms: 7.3,
    predicted_at_utc: '2026-09-27T12:00:00.000+00:00',
    ...overrides,
  };
}

export const LOW_CONFIDENCE = {
  predicted_category: 'Public Health & Pests', confidence: 0.5713, needs_manual_review: true,
  review_reason: 'confidence 0.571 is below the 0.65 threshold', predicted_department: 'Needs Manual Review',
};

export const NO_CATEGORY = {
  predicted_category: null, confidence: null, confidence_type: 'not_applicable', needs_manual_review: true,
  review_reason: 'complaint text is empty or too short to classify', predicted_department: 'Needs Manual Review', normalized_text: '',
};

export function healthBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'ok', service: 'ml-service', version: '0.1.0', model_loaded: true, model_name: 'linear_svm',
    model_version: MODEL_VERSION, model_artifact_sha256: ARTIFACT_SHA256, threshold_used: 0.65, ...overrides,
  };
}

export class MlStub {
  readonly requests: RecordedRequest[] = [];
  predict: (request: { text: string }) => StubResponse = ({ text }) => ({ status: 200, body: predictionBody(text) });
  health: () => StubResponse = () => ({ status: 200, body: healthBody() });
  private server: Server | null = null;
  private port = 0;

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** Default answers again, requests forgotten. */
  reset(): void {
    this.requests.length = 0;
    this.predict = ({ text }) => ({ status: 200, body: predictionBody(text) });
    this.health = () => ({ status: 200, body: healthBody() });
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? (JSON.parse(raw) as unknown) : null;
      this.requests.push({ method: req.method ?? '', path: req.url ?? '', body });
      let answer: StubResponse;
      if (req.method === 'POST' && req.url === '/predict') answer = this.predict(body as { text: string });
      else if (req.method === 'GET' && req.url === '/health') answer = this.health();
      else answer = { status: 404, body: { detail: 'Not Found' } };
      const send = (): void => {
        if (answer.drop) { req.socket.destroy(); return; }
        res.writeHead(answer.status, { 'Content-Type': 'application/json' });
        res.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
      };
      if (answer.delayMs) setTimeout(send, answer.delayMs);
      else send();
    });
  }
}
