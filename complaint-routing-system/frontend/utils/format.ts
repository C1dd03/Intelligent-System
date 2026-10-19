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
  ({
    confirmed: 'Approved', corrected: 'Approved (category changed)', referred: 'Referred', blind_label: 'Blind label',
    forwarded: 'Forwarded', rejected: 'Rejected',
  } as Record<string, string>)[decision] ?? decision;

/**
 * How a stored review is shown. A review made without seeing the suggestion
 * (suggestion_shown = false) is a blind label: its stored decision says only
 * whether the label matched the hidden suggestion, never that a reviewer
 * accepted it, so it is never shown as "Confirmed".
 */
export function reviewLabel(review: { decision: string; suggestion_shown: boolean }): string {
  if (review.suggestion_shown || review.decision === 'forwarded' || review.decision === 'rejected') return decisionLabel(review.decision);
  if (review.decision === 'confirmed') return 'Blind label (matched the model)';
  if (review.decision === 'corrected') return 'Blind label (differed from the model)';
  return 'Referred (blind)';
}

export const LABEL_QUALITIES = [
  { value: 'single_review', title: 'Single review' },
  { value: 'double_review', title: 'Double review (a second reviewer agreed)' },
  { value: 'adjudicated', title: 'Adjudicated (the super administrator resolved a disagreement)' },
] as const;

export const labelQualityLabel = (quality: string): string =>
  ({ single_review: 'Single review', double_review: 'Double review', adjudicated: 'Adjudicated' } as Record<string, string>)[quality] ?? quality;
