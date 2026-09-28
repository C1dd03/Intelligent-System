import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/** The frontend talks to the backend only: no ML-service port, no database setting anywhere in its sources. */
const ROOT = resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.nuxt', '.output', '.git', 'dist']);
// the generated types, the lockfile, and the two files that state this rule itself
const SKIP_FILES = new Set([join('types', 'api.d.ts'), 'package-lock.json', join('tests', 'boundary.spec.ts'), join('tests', 'README.md')]);
const EXTENSIONS = new Set(['.ts', '.vue', '.js', '.mjs', '.json', '.scss', '.md', '.env.example']);
const FORBIDDEN = [/:8000\b/, /ML_SERVICE/, /DATABASE_/, /postgres/i];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(ROOT, full);
    if (SKIP_DIRS.has(name)) continue;
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (!SKIP_FILES.has(rel) && [...EXTENSIONS].some((e) => name.endsWith(e))) yield full;
  }
}

describe('T12 boundary', () => {
  it('no frontend source references the ML service or the database', () => {
    const offenders: string[] = [];
    let scanned = 0;
    for (const file of walk(ROOT)) {
      scanned++;
      const text = readFileSync(file, 'utf8');
      for (const pattern of FORBIDDEN) {
        if (pattern.test(text)) offenders.push(`${relative(ROOT, file)} matches ${pattern}`);
      }
    }
    expect(scanned).toBeGreaterThan(20);
    expect(offenders).toEqual([]);
  });
});
