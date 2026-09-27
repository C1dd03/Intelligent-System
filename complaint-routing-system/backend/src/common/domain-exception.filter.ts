/**
 * Global exception filter: one HTTP status per error kind, Nest's default body
 * shape `{ statusCode, message, error }`, and nothing sensitive in responses.
 *
 * - DomainError            -> its status and message
 * - HttpException          -> passed through (ValidationPipe, ParseUUIDPipe, unknown routes)
 * - MlClientError          -> 503 when unavailable, otherwise 502
 * - PostgreSQL unreachable -> 503 "database unavailable" (no credentials)
 * - anything else          -> 500 "internal error"; logged with name and code only
 *
 * A PostgreSQL constraint or trigger error reaching this filter is a bug: the
 * services validate first, so normal flows never produce one. It is logged
 * (code only) and answered with 500.
 */
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';

import { MlClientError } from '../ml/ml-client-error';
import { DomainError, isDatabaseUnavailable } from './errors';

const REASON: Record<number, string> = {
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 429: 'Too Many Requests',
  500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable',
};

export interface ErrorBody {
  statusCode: number;
  message: string | string[];
  error: string;
}

export function errorBody(status: number, message: string | string[]): ErrorBody {
  return { statusCode: status, message, error: REASON[status] ?? HttpStatus[status] ?? 'Error' };
}

/** The part of the framework response this filter uses (no framework types needed). */
interface JsonResponse {
  status(code: number): { json(body: unknown): unknown };
}

@Catch()
export class DomainExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('http');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<JsonResponse>();
    const { status, body } = this.translate(exception);
    response.status(status).json(body);
  }

  translate(exception: unknown): { status: number; body: ErrorBody } {
    if (exception instanceof DomainError) {
      return { status: exception.status, body: errorBody(exception.status, exception.message) };
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      if (typeof payload === 'object' && payload !== null && 'statusCode' in payload) {
        return { status, body: payload as ErrorBody };
      }
      return { status, body: errorBody(status, typeof payload === 'string' ? payload : exception.message) };
    }
    if (exception instanceof MlClientError) {
      const status = exception.reason === 'unavailable' ? 503 : 502;
      return { status, body: errorBody(status, exception.message) };
    }
    if (isDatabaseUnavailable(exception)) {
      const code = (exception as { code?: string }).code ?? 'unknown';
      this.logger.error(`database unavailable (code ${code})`);
      return { status: 503, body: errorBody(503, 'database unavailable') };
    }
    const err = (exception ?? {}) as { name?: string; code?: string };
    this.logger.error(`unexpected error: ${err.name ?? typeof exception} (code ${err.code ?? 'none'})`);
    return { status: 500, body: errorBody(500, 'internal error') };
  }
}
