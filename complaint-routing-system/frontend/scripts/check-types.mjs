// npm run types:check -- regenerates the API types to a temporary file and
// exits 1 when types/api.d.ts differs (line endings normalised). Plain Node,
// no extra package.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spec = resolve(frontend, '..', 'contracts', 'openapi', 'backend.openapi.json');
const target = join(frontend, 'types', 'api.d.ts');
const normalise = (s) => s.replace(/\r\n/g, '\n');

const dir = mkdtempSync(join(tmpdir(), 'api-types-'));
try {
  const temp = join(dir, 'api.d.ts');
  const bin = join(frontend, 'node_modules', 'openapi-typescript', 'bin', 'cli.js');
  execFileSync(process.execPath, [bin, spec, '-o', temp], { stdio: ['ignore', 'ignore', 'inherit'] });
  let current = '';
  try { current = readFileSync(target, 'utf8'); } catch { current = ''; }
  if (normalise(current) !== normalise(readFileSync(temp, 'utf8'))) {
    console.log('STALE   types/api.d.ts differs from contracts/openapi/backend.openapi.json (run npm run types:generate)');
    process.exitCode = 1;
  } else {
    console.log('OK      types/api.d.ts matches contracts/openapi/backend.openapi.json');
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
