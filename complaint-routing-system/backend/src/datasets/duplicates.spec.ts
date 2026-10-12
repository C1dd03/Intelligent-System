import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { duplicateGroups, NEAR_DUPLICATE_JACCARD, textHash } from './duplicates';

/** Written by scripts/export_duplicate_fixture.py from the reference src/feedback/dataset.py. */
const fixture = JSON.parse(readFileSync(join(__dirname, '..', '..', 'test', 'fixtures', 'duplicate-groups.json'), 'utf8')) as {
  jaccard: number; texts: string[]; text_hashes: string[]; groups: string[];
};

describe('U1 duplicates.ts equals the reference (src/feedback/dataset.py)', () => {
  it('uses the reference threshold', () => {
    expect(NEAR_DUPLICATE_JACCARD).toBe(fixture.jaccard);
  });

  it('text_hash: identical for every fixture text', () => {
    expect(fixture.texts.length).toBeGreaterThanOrEqual(50);
    expect(fixture.texts.map(textHash)).toEqual(fixture.text_hashes);
  });

  it('duplicate_groups: identical group id for every fixture text (union order included)', () => {
    expect(duplicateGroups(fixture.texts)).toEqual(fixture.groups);
  });

  it('test_near_duplicates_share_a_group', () => {
    const g = duplicateGroups(['garbage not collected bins waste', 'garbage not collected bins waste today', 'water leak pipe burst', '']);
    expect(g[0]).toBe(g[1]);
    expect(g[2]).not.toBe(g[0]);
    expect(g[3]).not.toBe(g[0]);
  });

  it('joins at exactly the threshold and chains transitively', () => {
    const atThreshold = duplicateGroups(['a b c d e f g h', 'a b c d e f g h i j']);   // 8/10
    expect(atThreshold[0]).toBe(atThreshold[1]);
    const below = duplicateGroups(['a b c', 'a b c d']);                               // 3/4
    expect(below[0]).not.toBe(below[1]);
    const chain = duplicateGroups(['a b c d', 'a b c d e', 'a b c d e f']);             // a~b, b~c, a!~c alone
    expect(new Set(chain).size).toBe(1);
  });

  it('empty texts never join non-empty ones, but identical empty texts share a group', () => {
    const g = duplicateGroups(['', 'x', '']);
    expect(g[0]).toBe(g[2]);
    expect(g[0]).not.toBe(g[1]);
    expect(g[0]).toBe(`g${textHash('')}`);
  });
});
