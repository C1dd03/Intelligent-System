/**
 * Read-only aggregates for the dashboard (roadmap step 5, decision G3).
 * Mirrors src/feedback/store.py::stats(), plus per-category counts.
 * "Latest" review / prediction per complaint use the same orderings as the
 * step 3 repositories. The response never contains complaint text.
 *
 * Office scope: for office staff (a department admin or reviewer with an
 * office) every figure covers only the complaints that are with their office
 * now (`currentOfficeClause`: the latest review's office, else the latest
 * prediction's; the fallback office also holds those with neither) — the
 * office's queue and its decided complaints. Each complaint is with exactly one
 * office, so the offices' figures add up to the super administrator's, which
 * cover every complaint. The system-wide export count is not reported to an office.
 */
import { Injectable } from '@nestjs/common';

import { currentOfficeClause, DepartmentScope } from '../complaints/complaints.repository';
import { DatabaseService } from '../database/database.service';

type DecisionCounts = { confirmed: number; corrected: number; referred: number };

export interface DashboardSummary {
  /** the office these figures cover; null: every office (the super administrator) */
  department: string | null;
  complaints: number;
  /** complaints whose latest review is a decision (anything but a forward) */
  reviewed: number;
  /** waiting for an office: no review yet, or forwarded */
  pending: number;
  /** of the pending: forwarded and waiting at the receiving office */
  forwarded: number;
  /** latest decision: rejected as not a valid complaint (kept, never exported) */
  rejected: number;
  /** every latest review, by stored decision (unchanged since step 5; includes blind labels) */
  decisions: DecisionCounts;
  /**
   * Latest reviews made WITHOUT seeing the suggestion (suggestion_shown = false):
   * independent human labels. matched = stored confirmed, differed = stored
   * corrected. These are not confirmations of a visible suggestion.
   */
  blind_labels: { matched: number; differed: number; referred: number };
  /** latest reviews made with the suggestion visible (suggestion_shown = true) */
  with_suggestion_shown: DecisionCounts;
  override_rate: number | null;
  blind_assigned: number;
  excluded: number;
  /** exported dataset versions (system-wide); null for an office */
  dataset_versions: number | null;
  model_versions_seen: string[];
  by_category: Array<{ category: string; predicted: number; final: number }>;
}

/** The complaints the figures cover, as SQL over alias `c` with `$1` the office (no parameter without a scope). */
const scopedComplaints = (scope: DepartmentScope | null): string =>
  `SELECT c.complaint_id FROM complaints c${scope ? ` WHERE ${currentOfficeClause(scope, 1)}` : ''}`;

const latestReviews = `
  SELECT DISTINCT ON (complaint_id) complaint_id, decision, final_category, override, excluded, suggestion_shown
  FROM reviews WHERE complaint_id IN (SELECT complaint_id FROM scoped) ORDER BY complaint_id, reviewed_at_utc DESC, review_id DESC`;

const latestPredictions = `
  SELECT DISTINCT ON (complaint_id) complaint_id, predicted_category
  FROM predictions WHERE complaint_id IN (SELECT complaint_id FROM scoped) ORDER BY complaint_id, predicted_at_utc DESC, prediction_id DESC`;

@Injectable()
export class DashboardRepository {
  constructor(private readonly db: DatabaseService) {}

  /** `scope` null: every complaint (the super administrator); otherwise the office's complaints only. */
  async summary(scope: DepartmentScope | null = null): Promise<DashboardSummary> {
    const params = scope ? [scope.department] : [];
    const scoped = `scoped AS (${scopedComplaints(scope)})`;
    // a forward is not a decision (the complaint waits for the receiving office); a rejection is one, but not a routing
    // disagreement with the model, so the override rate covers confirmed / corrected / referred only
    const totals = await this.db.query<{
      complaints: number; reviewed: number; forwarded: number; rejected: number; blind_assigned: number; excluded: number;
      dataset_versions: number; override_rate: number | null;
    }>(`
      WITH ${scoped}, latest AS (${latestReviews})
      SELECT (SELECT count(*) FROM scoped)::int                                      AS complaints,
             (SELECT count(*) FROM latest WHERE decision <> 'forwarded')::int        AS reviewed,
             (SELECT count(*) FROM latest WHERE decision = 'forwarded')::int         AS forwarded,
             (SELECT count(*) FROM latest WHERE decision = 'rejected')::int          AS rejected,
             (SELECT count(*) FROM blind_assignments
               WHERE complaint_id IN (SELECT complaint_id FROM scoped))::int         AS blind_assigned,
             (SELECT count(*) FROM latest WHERE excluded)::int                       AS excluded,
             (SELECT count(*) FROM dataset_versions)::int                            AS dataset_versions,
             (SELECT round(avg(override::int)::numeric, 4) FROM latest
               WHERE decision IN ('confirmed', 'corrected', 'referred'))::float8     AS override_rate`, params);
    const decisions = await this.db.query<{ decision: string; suggestion_shown: boolean; n: number }>(
      `WITH ${scoped}, latest AS (${latestReviews}) SELECT decision, suggestion_shown, count(*)::int AS n FROM latest GROUP BY decision, suggestion_shown`,
      params,
    );
    const versions = await this.db.query<{ model_version: string }>(
      `WITH ${scoped} SELECT DISTINCT model_version FROM predictions WHERE complaint_id IN (SELECT complaint_id FROM scoped) ORDER BY model_version`,
      params,
    );
    const byCategory = await this.db.query<{ category: string; predicted: number; final: number }>(`
      WITH ${scoped}, lp AS (${latestPredictions}), lr AS (${latestReviews})
      SELECT c.name AS category,
             (SELECT count(*) FROM lp WHERE lp.predicted_category = c.name)::int AS predicted,
             (SELECT count(*) FROM lr WHERE lr.final_category = c.name)::int     AS final
      FROM categories c ORDER BY c.name`, params);

    const t = totals.rows[0];
    const counts: DecisionCounts = { confirmed: 0, corrected: 0, referred: 0 };
    const shown: DecisionCounts = { confirmed: 0, corrected: 0, referred: 0 };
    const blind = { matched: 0, differed: 0, referred: 0 };
    const BLIND_KEY = { confirmed: 'matched', corrected: 'differed', referred: 'referred' } as const;
    for (const row of decisions.rows) {
      if (!(row.decision in counts)) continue;
      const decision = row.decision as keyof DecisionCounts;
      counts[decision] += Number(row.n);
      if (row.suggestion_shown) shown[decision] += Number(row.n);
      else blind[BLIND_KEY[decision]] += Number(row.n);
    }
    return {
      department: scope?.department ?? null,
      complaints: Number(t.complaints),
      reviewed: Number(t.reviewed),
      pending: Number(t.complaints) - Number(t.reviewed),
      forwarded: Number(t.forwarded),
      rejected: Number(t.rejected),
      decisions: counts,
      blind_labels: blind,
      with_suggestion_shown: shown,
      override_rate: t.override_rate === null ? null : Number(t.override_rate),
      blind_assigned: Number(t.blind_assigned),
      excluded: Number(t.excluded),
      dataset_versions: scope ? null : Number(t.dataset_versions),
      model_versions_seen: versions.rows.map((r) => r.model_version),
      by_category: byCategory.rows.map((r) => ({ category: r.category, predicted: Number(r.predicted), final: Number(r.final) })),
    };
  }
}
