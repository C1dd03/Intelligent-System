/** Row serialisation: PostgreSQL timestamps become ISO-8601 UTC strings. */

export type Row = Record<string, unknown>;

export function serializeRow<T extends Row>(row: T): T {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out as T;
}
