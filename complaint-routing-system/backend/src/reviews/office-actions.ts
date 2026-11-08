/**
 * The office workflow's decisions (migration 007), beside the reference rules
 * of decide-review.ts. Pure; unit-tested.
 *
 *   forwarded  the complaint belongs to another office: forward_to names it
 *              (a seeded department other than the one holding the complaint);
 *              no category: the receiving office chooses it when it approves;
 *              an optional note for the receiving office
 *   rejected   not a valid complaint (false, a joke, spam): a reason is
 *              required; the complaint stays with the office that rejected it
 *              and is kept, never deleted
 *
 * Approving is confirmed / corrected (decide-review.ts). A reviewer or department admin
 * approves for their own office only (assertOwnOffice): a category that
 * belongs to another office means the complaint should be forwarded there.
 */
import { ValidationError } from '../common/errors';
import { PredictionForReview, ReviewDecision, ReviewInput } from './decide-review';

export const OFFICE_DECISIONS = ['forwarded', 'rejected'] as const;
export type OfficeDecision = (typeof OFFICE_DECISIONS)[number];
export const MAX_NOTE_CHARS = 1000;

export const FORWARD_NEEDS_OFFICE = 'forwarded requires forward_to: the office to send the complaint to';
export const FORWARD_NO_CATEGORY = 'forwarded must not carry a category; the receiving office chooses it when it approves';
export const REJECT_NEEDS_REASON = 'rejected requires a reason (correction_note): why the complaint is not valid';
export const REJECT_NO_CATEGORY = 'rejected must not carry a category';
export const REJECT_NO_OFFICE = 'rejected must not carry forward_to';
export const ONLY_FORWARD_HAS_OFFICE = 'forward_to is only for forwarded';
export const forwardSameOffice = (office: string): string => `the complaint is already with ${office}; forward it to another office`;
export const otherOfficesCategory = (office: string): string =>
  `this category belongs to ${office}; forward the complaint to that office instead`;

export const isOfficeDecision = (decision: unknown): decision is OfficeDecision =>
  typeof decision === 'string' && (OFFICE_DECISIONS as readonly string[]).includes(decision);

export interface OfficeContext {
  /** the office the complaint is with now (latest review's office, else the prediction's) */
  currentOffice: string;
  /** the seeded departments, the fallback included */
  departments: readonly string[];
}

function note(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ValidationError('correction_note must be a string');
  if ([...value].length > MAX_NOTE_CHARS) throw new ValidationError(`correction_note may have at most ${MAX_NOTE_CHARS} characters`);
  return /\S/.test(value) ? value : null;
}

export function decideOfficeAction(prediction: PredictionForReview, input: ReviewInput, ctx: OfficeContext): ReviewDecision {
  const decision = input.decision as OfficeDecision;
  const category = input.final_category ?? null;
  const target = input.forward_to ?? null;
  const text = note(input.correction_note);
  let finalDepartment: string;

  if (decision === 'forwarded') {
    if (category !== null) throw new ValidationError(FORWARD_NO_CATEGORY);
    if (typeof target !== 'string' || !/\S/.test(target)) throw new ValidationError(FORWARD_NEEDS_OFFICE);
    if (!ctx.departments.includes(target)) {
      throw new ValidationError(`unknown office '${target}'; known: ${ctx.departments.map((d) => `'${d}'`).join(', ')}`);
    }
    if (target === ctx.currentOffice) throw new ValidationError(forwardSameOffice(target));
    finalDepartment = target;
  } else {
    if (category !== null) throw new ValidationError(REJECT_NO_CATEGORY);
    if (target !== null) throw new ValidationError(REJECT_NO_OFFICE);
    if (text === null) throw new ValidationError(REJECT_NEEDS_REASON);
    finalDepartment = ctx.currentOffice;
  }

  const categoryChanged = prediction.predicted_category !== null;          // the final category is always null
  const departmentChanged = finalDepartment !== prediction.predicted_department;
  return {
    decision,
    final_category: null,
    final_department: finalDepartment,
    category_changed: categoryChanged,
    department_changed: departmentChanged,
    override: categoryChanged || departmentChanged,
    correction_note: text,
  };
}

/**
 * Office staff (a reviewer or department admin with an office) approve
 * complaints for their own office only. Unscoped reviewers (accounts from
 * before offices were required) are not limited. Forwarded / referred / rejected are not approvals.
 */
export function assertOwnOffice(decision: ReviewDecision, actorOffice: string | null): void {
  if (!actorOffice) return;
  if (decision.decision !== 'confirmed' && decision.decision !== 'corrected') return;
  if (decision.final_department !== actorOffice) throw new ValidationError(otherOfficesCategory(decision.final_department));
}
