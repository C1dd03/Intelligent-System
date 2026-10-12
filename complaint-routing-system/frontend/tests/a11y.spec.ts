/**
 * T17 accessibility basics found by the browser acceptance: every page has a
 * document title, the document declares its language, and the sign-in page
 * has a level-1 heading. (The browser run checks the rendered result.)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it } from 'vitest';

import LoginPage from '~/pages/login.vue';

const ROOT = resolve(__dirname, '..');

function* pages(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* pages(full);
    else if (name.endsWith('.vue')) yield full;
  }
}

describe('T17 accessibility basics', () => {
  it('every page declares a document title in definePageMeta', () => {
    const missing: string[] = [];
    let count = 0;
    for (const file of pages(join(ROOT, 'pages'))) {
      count++;
      const meta = /definePageMeta\(\{([^}]*)\}\)/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
      if (!/\btitle:\s*'[^']+'/.test(meta)) missing.push(relative(ROOT, file));
    }
    expect(count).toBeGreaterThanOrEqual(9);
    expect(missing).toEqual([]);
  });

  it('the document language is English and the title template names the system', () => {
    expect(readFileSync(join(ROOT, 'nuxt.config.ts'), 'utf8')).toMatch(/htmlAttrs:\s*\{\s*lang:\s*'en'\s*\}/);
    expect(readFileSync(join(ROOT, 'app.vue'), 'utf8')).toContain('· Complaint Routing System');
  });

  it('the sign-in page has an h1 "Sign in"', async () => {
    const w = await mountSuspended(LoginPage);
    const h1 = w.findAll('h1');
    expect(h1).toHaveLength(1);
    expect(h1[0].text()).toBe('Sign in');
  });
});
