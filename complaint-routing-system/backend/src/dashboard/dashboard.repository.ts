/**
 * Read-only aggregates for the dashboard (roadmap step 5, decision G3).
 * Mirrors src/feedback/store.py::stats(), plus per-category counts.
 * "Latest" review / prediction per complaint use the same orderings as the
 * step 3 repositories. The response never contains complaint text.
 */
import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

export interface DashboardSummary {
  complaints: number;
  reviewed: number;
  pending: number;
  decisions: { confirmed: number; corrected: number; referred: number };
  override_rate: number | null;
  blind_assigned: number;
  excluded: number;
  dataset_versions: number;
  model_versions_seen: string[];
  by_category: Array<{ category: string; predicted: number; final: number }>;
}

const LATEST_REVIEWS = `
  SELECT DISTINCT ON (complaint_id) complaint_id, decision, final_category, override, excluded
  FROM reviews ORDER BY complaint_id, reviewed_at_utc DESC, review_id DESC`;

const LATEST_PREDICTIONS = `
  SELECT DISTINCT ON (complaint_id) complaint_id, predicted_category
  FROM predictions ORDER BY complaint_id, predicted_at_utc DESC, prediction_id DESC`;

@Injectable()
export class DashboardRepository {
  constructor(private readonly db: DatabaseService) {}

  async summary(): Promise<DashboardSummary> {
    const totals = await this.db.query<{
      complaints: number; reviewed: number; blind_assigned: number; excluded: number; dataset_versions: number; override_rate: number | null;
    }>(`
      WITH latest AS (${LATEST_REVIEWS})
      SELECT (SELECT count(*) FROM complaints)::int                                  AS complaints,
             (SELECT count(*) FROM latest)::int                                      AS reviewed,
             (SELECT count(*) FROM blind_assignments)::int                           AS blind_assigned,
             (SELECT count(*) FROM latest WHERE excluded)::int                       AS excluded,
             (SELECT count(*) FROM dataset_versions)::int                            AS dataset_versions,
             (SELECT round(avg(override::int)::numeric, 4) FROM latest)::float8      AS override_rate`);
    const decisions = await this.db.query<{ decision: string; n: number }>(
      `WITH latest AS (${LATEST_REVIEWS}) SELECT decision, count(*)::int AS n FROM latest GROUP BY decision`,
    );
    const versions = await this.db.query<{ model_version: string }>(
      'SELECT DISTINCT model_version FROM predictions ORDER BY model_version',
    );
    const byCategory = await this.db.query<{ category: string; predicted: number; final: number }>(`
      WITH lp AS (${LATEST_PREDICTIONS}), lr AS (${LATEST_REVIEWS})
      SELECT c.name AS category,
             (SELECT count(*) FROM lp WHERE lp.predicted_category = c.name)::int AS predicted,
             (SELECT count(*) FROM lr WHERE lr.final_category = c.name)::int     AS final
      FROM categories c ORDER BY c.name`);

    const t = totals.rows[0];
    const counts = { confirmed: 0, corrected: 0, referred: 0 };
    for (const row of decisions.rows) {
      if (row.decision in counts) counts[row.decision as keyof typeof counts] = Number(row.n);
    }
    return {
      complaints: Number(t.complaints),
      reviewed: Number(t.reviewed),
      pending: Number(t.complaints) - Number(t.reviewed),
      decisions: counts,
      override_rate: t.override_rate === null ? null : Number(t.override_rate),
      blind_assigned: Number(t.blind_assigned),
      excluded: Number(t.excluded),
      dataset_versions: Number(t.dataset_versions),
      model_versions_seen: versions.rows.map((r) => r.model_version),
      by_category: byCategory.rows.map((r) => ({ category: r.category, predicted: Number(r.predicted), final: Number(r.final) })),
    };
  }
}
