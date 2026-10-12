/**
 * Domain errors, each mapped to one HTTP status by DomainExceptionFilter.
 * Services throw these; controllers never build HTTP responses by hand.
 */

export class DomainError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** 400: request or rule validation (the oracle's ValueError). */
export class ValidationError extends DomainError {
  constructor(message: string) {
    super(400, message);
  }
}

/** 401: actor missing, malformed or unknown. */
export class UnauthenticatedError extends DomainError {
  constructor(message = 'actor is missing or unknown') {
    super(401, message);
  }
}

/** 403: the actor's role is not allowed on this route. */
export class ForbiddenError extends DomainError {
  constructor(message = 'role not allowed') {
    super(403, message);
  }
}

export class NotFoundError extends DomainError {
  constructor(message = 'not found') {
    super(404, message);
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super(409, message);
  }
}

/** 429: login rate limit for a username. */
export class TooManyRequestsError extends DomainError {
  constructor(message: string) {
    super(429, message);
  }
}

/** 502: the ML service answered, but the answer was rejected. */
export class MlRejectedError extends DomainError {
  constructor(message: string) {
    super(502, message);
  }
}

/** 503: the ML service could not be reached or failed. */
export class MlUnavailableError extends DomainError {
  constructor(message: string) {
    super(503, message);
  }
}

/** 503: the export directory (EXPORTS_DIR) cannot be created or written; never carries the path. */
export class ExportStorageUnavailableError extends DomainError {
  constructor() {
    super(503, 'the export directory is not available; check EXPORTS_DIR on the server');
  }
}

/** 503: PostgreSQL could not be reached; never carries credentials. */
export class DatabaseUnavailableError extends DomainError {
  constructor() {
    super(503, 'database unavailable');
  }
}

/** PostgreSQL / socket error codes that mean "the database is unavailable". */
const DATABASE_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND',
  '28P01', // password authentication failed
  '3D000', // database does not exist
  '08000', '08001', '08003', '08004', '08006', // connection exceptions
  '57P01', '57P02', '57P03', // admin shutdown / crash shutdown / cannot connect now
]);

interface CodedError {
  code?: string;
  errors?: CodedError[];
}

export function isDatabaseUnavailable(error: unknown): boolean {
  const err = (error ?? {}) as CodedError;
  const codes = [err.code, ...(err.errors ?? []).map((e) => e.code)];
  return codes.some((code) => code !== undefined && DATABASE_UNAVAILABLE_CODES.has(code));
}
