/**
 * An in-memory snapshot of the three reference tables, with the pure lookups
 * the services and the review rules need. Mirrors src/routing.py::route:
 * a null, blank or unknown category routes to the fallback department.
 */

export interface DepartmentRow {
  name: string;
  contact_email: string;
  is_fallback: boolean;
}

export class RoutingTable {
  constructor(
    readonly categories: readonly string[],
    readonly departments: readonly DepartmentRow[],
    private readonly mapping: ReadonlyMap<string, string>,
    readonly fallback: string,
  ) {}

  route(category: string | null | undefined): string {
    if (category === null || category === undefined) return this.fallback;
    const key = String(category).trim();
    if (!key) return this.fallback;
    return this.mapping.get(key) ?? this.fallback;
  }

  isKnownCategory(name: string | null | undefined): boolean {
    return typeof name === 'string' && this.mapping.has(name);
  }

  knownCategories(): string[] {
    return [...this.categories];
  }

  fallbackDepartment(): string {
    return this.fallback;
  }

  /** Decision E3: the department a prediction must carry to be consistent. */
  expectedPredictedDepartment(prediction: { predicted_category: string | null; needs_manual_review: boolean }): string {
    if (prediction.predicted_category === null || prediction.needs_manual_review) return this.fallback;
    return this.route(prediction.predicted_category);
  }

  /** [{category, department}] sorted by category -- the oracle's /api/categories shape. */
  categoryEntries(): Array<{ category: string; department: string }> {
    return [...this.mapping.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([category, department]) => ({ category, department }));
  }
}
