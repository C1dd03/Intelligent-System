/** Complaint text rules shared with the backend (src/common/text.ts). */

/**
 * Maximum complaint length in Unicode code points. MUST equal the backend's
 * MAX_COMPLAINT_TEXT_CHARS (which equals the ML service's ML_MAX_TEXT_CHARS).
 */
export const MAX_COMPLAINT_TEXT_CHARS = 5000;

/** Length in code points, like Python's len(): an emoji counts as 1. */
export const codePointLength = (s: string): number => Array.from(s).length;

/** True when the text has no non-whitespace character (spaces, tabs, newlines only). */
export const isBlank = (s: string): boolean => !/\S/.test(s);

/** The first `n` code points, with an ellipsis when cut. */
export function excerpt(s: string, n = 120): string {
  const points = Array.from(s);
  return points.length <= n ? s : `${points.slice(0, n).join('')}…`;
}
