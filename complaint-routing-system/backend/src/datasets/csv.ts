/**
 * RFC 4180 CSV writer for dataset exports, matching what the reference's
 * pandas `to_csv(index=False)` writes for the same values:
 *
 *   - a field is quoted when it contains a comma, a double quote, CR or LF;
 *     quotes inside are doubled
 *   - null / undefined -> empty field; booleans -> True / False (as pandas)
 *   - numbers -> String(n); Date -> ISO-8601 UTC
 *
 * Two deliberate differences from pandas on Windows, neither of which changes
 * a value: UTF-8 without a BOM (pandas writes none either) and `\n` line
 * endings (pandas uses os.linesep, `\r\n` on Windows).
 */

export type CsvValue = string | number | boolean | Date | null | undefined;

export function csvField(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns: readonly string[], rows: ReadonlyArray<Record<string, CsvValue>>): string {
  const lines = [columns.map((c) => csvField(c)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvField(row[c])).join(','));
  return `${lines.join('\n')}\n`;
}

/**
 * Python's json.dumps(value) with its defaults (separators ', ' and ': ',
 * ensure_ascii), which the reference uses for the `structured` column. Keys
 * keep the order PostgreSQL's jsonb returns them in.
 */
export function pythonJsonDumps(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NaN';
  if (typeof value === 'string') {
    return JSON.stringify(value).replace(/[\u0080-￿]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  }
  if (Array.isArray(value)) return `[${value.map(pythonJsonDumps).join(', ')}]`;
  const entries = Object.entries(value as Record<string, unknown>);
  return `{${entries.map(([k, v]) => `${pythonJsonDumps(k)}: ${pythonJsonDumps(v)}`).join(', ')}}`;
}

/** The reference writes `json.dumps(s) if s else ""`: empty objects and arrays are falsy in Python. */
export function structuredField(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value) && value.length === 0) return '';
  if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0) return '';
  return pythonJsonDumps(value);
}
