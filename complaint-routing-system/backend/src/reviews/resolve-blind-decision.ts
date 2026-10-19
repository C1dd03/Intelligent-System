/**
 * Blind labelling (decision H2) and whether the reviewer saw the suggestion.
 * Pure; runs before the unchanged decideReview.
 *
 * A review is BLIND when the complaint is assigned to blind labelling, has no
 * decision yet (a forward between offices is not one), and this reviewer has
 * not revealed the withheld suggestion (a reveal is recorded as
 * `prediction.revealed`). Then:
 *
 *   blind_label + final_category -> stored as confirmed when it equals the
 *                                   withheld prediction, corrected otherwise
 *   referred / forwarded / rejected -> unchanged
 *   confirmed / corrected        -> refused: they presuppose seeing the suggestion
 *
 * and suggestion_shown is false. In every other case blind_label is refused
 * and suggestion_shown is true. The stored decision values stay confirmed /
 * corrected / referred, so override, exports and the reference stay correct;
 * suggestion_shown = false (and requested_decision in the audit row) is what
 * marks a stored confirmed/corrected as a blind label, not an accepted
 * suggestion.
 */
import { ValidationError } from '../common/errors';
import { ReviewInput, ReviewRouting } from './decide-review';

export const BLIND_LABEL = 'blind_label';
export const BLIND_LABEL_NEEDS_CATEGORY = 'blind_label requires final_category';
export const BLIND_USE_BLIND_LABEL = 'this complaint is assigned for blind labelling; use blind_label, forwarded, rejected or referred';
export const BLIND_LABEL_NOT_BLIND = 'blind_label is only for blind complaints without a decision';
export const BLIND_LABEL_AFTER_REVEAL = 'you revealed the suggestion for this complaint; use confirmed, corrected or referred';

export interface BlindContext {
  /** a blind_assignments row exists */
  blind: boolean;
  /** the complaint already has a decision (a review other than a forward) */
  reviewed: boolean;
  /** this reviewer revealed the withheld suggestion earlier */
  revealedByReviewer: boolean;
  /** the withheld (latest) prediction's category */
  predictedCategory: string | null;
}

export interface ResolvedReview {
  input: ReviewInput;
  /** what the reviewer asked for, before resolution (for the audit row) */
  requestedDecision: unknown;
  suggestionShown: boolean;
}

const pyTuple = (items: string[]): string => `(${items.map((c) => `'${c}'`).join(', ')})`;

export function resolveBlindDecision(input: ReviewInput, ctx: BlindContext, routing: Pick<ReviewRouting, 'isKnownCategory' | 'knownCategories'>): ResolvedReview {
  const blindReview = ctx.blind && !ctx.reviewed && !ctx.revealedByReviewer;
  const requestedDecision = input.decision;

  if (!blindReview) {
    if (input.decision === BLIND_LABEL) {
      throw new ValidationError(ctx.blind && !ctx.reviewed && ctx.revealedByReviewer ? BLIND_LABEL_AFTER_REVEAL : BLIND_LABEL_NOT_BLIND);
    }
    return { input, requestedDecision, suggestionShown: true };
  }

  if (input.decision === 'confirmed' || input.decision === 'corrected') throw new ValidationError(BLIND_USE_BLIND_LABEL);
  if (input.decision !== BLIND_LABEL) return { input, requestedDecision, suggestionShown: false };

  const category = input.final_category ?? null;
  if (category === null) throw new ValidationError(BLIND_LABEL_NEEDS_CATEGORY);
  if (!routing.isKnownCategory(category)) {
    throw new ValidationError(`unknown category '${category}'; known: ${pyTuple(routing.knownCategories())}`);
  }
  const resolved: ReviewInput = category === ctx.predictedCategory
    ? { decision: 'confirmed', final_category: category, correction_note: input.correction_note }
    : { decision: 'corrected', final_category: category, correction_note: input.correction_note };
  return { input: resolved, requestedDecision, suggestionShown: false };
}
