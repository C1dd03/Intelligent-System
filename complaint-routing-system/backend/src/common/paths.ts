/**
 * Locate complaint-routing-system/ from the backend sources, both in src/ and
 * in dist/, by walking up until the application root is recognised.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export function findSystemRoot(start: string = __dirname): string {
  let current = resolve(start);
  for (;;) {
    if (existsSync(join(current, 'contracts')) && existsSync(join(current, 'database')) && existsSync(join(current, 'ml', 'model'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) throw new Error(`could not locate complaint-routing-system (walked up from ${start})`);
    current = parent;
  }
}

/** ml/model/MODEL_MANIFEST.json, the audited artifact identity. */
export const manifestPath = (start?: string): string => join(findSystemRoot(start), 'ml', 'model', 'MODEL_MANIFEST.json');
