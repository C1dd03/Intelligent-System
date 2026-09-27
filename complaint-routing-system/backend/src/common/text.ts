/**
 * Complaint text validation (the oracle: store.add_complaint requires a
 * non-empty string; the ML service limits the length). The text is never
 * trimmed or altered: what the submitter typed is what is stored and scored.
 */
import { ValidationError } from './errors';

/**
 * Upper bound on complaint text in Unicode code points (Python's len()).
 * MUST equal the ML service's ML_MAX_TEXT_CHARS default (ml/app/config.py),
 * otherwise a complaint could be stored that the model then refuses.
 */
export const MAX_COMPLAINT_TEXT_CHARS = 5000;

export const codePointLength = (text: string): number => Array.from(text).length;

/** Returns the text unchanged, or throws a 400 ValidationError. */
export function validateComplaintText(text: unknown): string {
  if (typeof text !== 'string' || !/\S/.test(text)) {
    throw new ValidationError('raw_text must be a non-empty string');
  }
  const length = codePointLength(text);
  if (length > MAX_COMPLAINT_TEXT_CHARS) {
    throw new ValidationError(`text has ${length} characters; the limit is ${MAX_COMPLAINT_TEXT_CHARS}`);
  }
  return text;
}
