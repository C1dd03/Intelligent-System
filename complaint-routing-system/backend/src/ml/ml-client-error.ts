/** Typed failure of a call to the ML service. `detail` never contains complaint text. */
export type MlFailureReason = 'unavailable' | 'rejected' | 'invalid_response';

export class MlClientError extends Error {
  constructor(readonly reason: MlFailureReason, message: string, readonly detail: unknown = null) {
    super(message);
    this.name = 'MlClientError';
  }
}
