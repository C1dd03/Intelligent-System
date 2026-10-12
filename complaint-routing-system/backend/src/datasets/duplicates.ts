/**
 * Exact port of src/feedback/dataset.py text_hash and duplicate_groups.
 *
 * Identical normalised texts share a group; distinct texts whose token sets
 * overlap at Jaccard >= NEAR_DUPLICATE_JACCARD are joined by union-find. The
 * union order decides each group's root and therefore its id, so the loops,
 * the path halving and the direction of `union` follow the reference line by
 * line. test/fixtures/duplicate-groups.json (scripts/export_duplicate_fixture.py)
 * holds the reference's own output; the unit test requires identical values.
 */
import { createHash } from 'node:crypto';

/** src/feedback/settings.py NEAR_DUPLICATE_JACCARD */
export const NEAR_DUPLICATE_JACCARD = 0.8;

/** First 16 hex characters of the SHA-256 of the UTF-8 text. */
export function textHash(normalizedText: string): string {
  return createHash('sha256').update(normalizedText, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Tokens of a normalised text. Normalised text holds only [a-z0-9] and single
 * spaces (src/preprocessing.py), so splitting on ' ' and dropping empty
 * strings equals Python's str.split().
 */
const tokenSet = (text: string): Set<string> => new Set(text.split(' ').filter(Boolean));

export function duplicateGroups(texts: string[], jaccard: number = NEAR_DUPLICATE_JACCARD): string[] {
  const parent = texts.map((_, i) => i);

  const find = (start: number): number => {
    let i = start;
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };

  // Python evaluates `parent[find(i)] = find(j)` right-hand side first.
  const union = (i: number, j: number): void => {
    const rootJ = find(j);
    parent[find(i)] = rootJ;
  };

  const tokens = texts.map(tokenSet);
  const firstIndex = new Map<string, number>();   // insertion-ordered, like a Python dict
  texts.forEach((text, i) => {
    const first = firstIndex.get(text);
    if (first !== undefined) union(i, first);
    else firstIndex.set(text, i);
  });

  const distinct = [...firstIndex.values()];
  for (let a = 0; a < distinct.length; a++) {
    const ia = distinct[a];
    const ta = tokens[ia];
    if (ta.size === 0) continue;
    for (let b = a + 1; b < distinct.length; b++) {
      const ib = distinct[b];
      const tb = tokens[ib];
      if (tb.size === 0) continue;
      let inter = 0;
      for (const token of ta) if (tb.has(token)) inter++;
      if (inter && inter / (ta.size + tb.size - inter) >= jaccard) union(ia, ib);
    }
  }

  return texts.map((_, i) => `g${textHash(texts[find(i)])}`);
}
