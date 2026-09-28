/** Dates: shown in the browser's local time; the ISO UTC value goes into a title attribute. */

export function formatLocal(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export const isoTitle = (iso: string | null | undefined): string => (iso ? `${iso} (UTC)` : '');

/** "You" for the current user, otherwise the first 8 characters of the id. */
export const reviewerLabel = (reviewerId: string, currentUserId: string | null | undefined): string =>
  reviewerId === currentUserId ? 'You' : reviewerId.slice(0, 8);

export const decisionLabel = (decision: string): string =>
  ({ confirmed: 'Confirmed', corrected: 'Corrected', referred: 'Referred' } as Record<string, string>)[decision] ?? decision;
