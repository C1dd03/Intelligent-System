/**
 * The review rules of store.add_review, ported exactly, as a pure function
 * with the oracle's messages. Unit-tested without a database.
 */
import { ValidationError } from '../common/errors';

export const DECISIONS = ['confirmed', 'corrected', 'referred'] as const;
export type Decision = (typeof DECISIONS)[number];

export interface ReviewInput {
  decision: unknown;
  final_category?: string | null;
  correction_note?: string | null;
  /** forwarded only (office-actions.ts): the office to send the complaint to */
  forward_to?: string | null;
}

/** forwarded and rejected are the office workflow's decisions (office-actions.ts); the reference knows the three above. */
export type StoredDecision = Decision | 'forwarded' | 'rejected';

export interface PredictionForReview {
  predicted_category: string | null;
  predicted_department: string;
}

export interface ReviewRouting {
  route(category: string | null | undefined): string;
  isKnownCategory(name: string): boolean;
  knownCategories(): string[];
}

export interface ReviewDecision {
  decision: StoredDecision;
  final_category: string | null;
  final_department: string;
  category_changed: boolean;
  department_changed: boolean;
  override: boolean;
  correction_note: string | null;
}

/** Python tuple repr of the known categories, as the oracle appends it. */
const pyTuple = (items: string[]): string => `(${items.map((c) => `'${c}'`).join(', ')})`;

export function decideReview(prediction: PredictionForReview, input: ReviewInput, routing: ReviewRouting): ReviewDecision {
  if (typeof input.decision !== 'string' || !(DECISIONS as readonly string[]).includes(input.decision)) {
    throw new ValidationError(`decision must be one of ${pyTuple([...DECISIONS])}`);
  }
  const decision = input.decision as Decision;
  const given = input.final_category === undefined ? null : input.final_category;
  let finalCategory: string | null;

  if (decision === 'confirmed') {
    if (prediction.predicted_category === null) {
      throw new ValidationError('cannot confirm a prediction that has no category; use referred or corrected');
    }
    if (given !== null && given !== prediction.predicted_category) {
      throw new ValidationError('confirmed must not carry a different category; use corrected');
    }
    finalCategory = prediction.predicted_category;
  } else if (decision === 'corrected') {
    if (given === null) throw new ValidationError('corrected requires final_category');
    if (!routing.isKnownCategory(given)) {
      throw new ValidationError(`unknown category '${given}'; known: ${pyTuple(routing.knownCategories())}`);
    }
    if (given === prediction.predicted_category) {
      throw new ValidationError('corrected category equals the prediction; use confirmed');
    }
    finalCategory = given;
  } else {
    if (given !== null) throw new ValidationError('referred must not carry a category');
    finalCategory = null;
  }

  const finalDepartment = routing.route(finalCategory);
  const categoryChanged = finalCategory !== prediction.predicted_category;
  const departmentChanged = finalDepartment !== prediction.predicted_department;
  return {
    decision,
    final_category: finalCategory,
    final_department: finalDepartment,
    category_changed: categoryChanged,
    department_changed: departmentChanged,
    override: categoryChanged || departmentChanged,
    correction_note: input.correction_note ?? null,
  };
}
