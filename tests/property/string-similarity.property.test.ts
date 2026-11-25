// Property-based test for approximate string similarity (task 6.1; design 5.3).
//
// Generated text is invented. fast-check prints the seed and the shrunk counterexample
// of any failure, so a failure can be replayed with the same seed. The Levenshtein
// results are checked against a separate full-matrix reference written here, and the
// Jaccard results against a count over arrays, so a constant similarity or a wrong
// edit-distance or tokenizer implementation fails this test.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  jaccardOverlap,
  levenshteinDistance,
  levenshteinSimilarity,
} from '../../src/core/text/index.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)

/** Reference Levenshtein distance: full matrix over Array.from code points. */
function referenceDistance(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) =>
    Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= x.length; i += 1) {
    for (let j = 1; j <= y.length; j += 1) {
      const row = d[i] as number[];
      const above = d[i - 1] as number[];
      row[j] = Math.min(
        (above[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (above[j - 1] as number) + (x[i - 1] === y[j - 1] ? 0 : 1),
      );
    }
  }
  return (d[x.length] as number[])[y.length] as number;
}

// A small alphabet makes equal and nearly equal strings common; it includes a
// combining mark, a precomposed letter, and supplementary-plane characters.
const SMALL = ['a', 'b', 'c', 'e', '\u00E9', '\u0301', ' ', '\u{1F600}', '\u{10428}'];
const textArb = fc.oneof(
  fc.string({ unit: fc.constantFrom(...SMALL), maxLength: 12 }),
  fc.string({ unit: 'binary', maxLength: 16 }),
  fc.string({ unit: 'grapheme', maxLength: 8 }),
);
const textPairArb = fc.oneof(
  fc.tuple(textArb, textArb),
  textArb.map((s) => [s, s] as [string, string]),
);

const VOCABULARY = [
  'rash',
  'itch',
  'fever',
  'mild',
  'arm',
  'leg',
  'dose',
  'after',
  'zentravir',
  'the',
];
const wordSetArb = fc.uniqueArray(fc.constantFrom(...VOCABULARY), { maxLength: VOCABULARY.length });
const wordSetPairArb = fc.oneof(
  fc.tuple(wordSetArb, wordSetArb),
  wordSetArb.map((w) => [w, [...w].reverse()] as [string[], string[]]),
);

describe('String similarity properties', () => {
  // Feature: advanced-duplicate-screening, Property 12: Approximate string similarity is deterministic and well behaved
  // Validates: Requirements ADS-4.5, ADS-3.12
  it('P12: Approximate string similarity is deterministic and well behaved', () => {
    fc.assert(
      fc.property(textPairArb, wordSetPairArb, ([a, b], [wordsA, wordsB]) => {
        // Levenshtein similarity
        const distance = levenshteinDistance(a, b);
        const similarity = levenshteinSimilarity(a, b);
        const longest = Math.max(Array.from(a).length, Array.from(b).length);
        expect(distance).toBe(referenceDistance(a, b));
        expect(similarity).toBe(longest === 0 ? 1 : (longest - distance) / longest);
        expect(similarity).toBeGreaterThanOrEqual(0);
        expect(similarity).toBeLessThanOrEqual(1);
        expect(similarity === 1).toBe(a === b);
        expect(levenshteinSimilarity(b, a)).toBe(similarity);
        expect(levenshteinDistance(b, a)).toBe(distance);
        expect(levenshteinSimilarity(a, b)).toBe(similarity);

        // Jaccard word-set overlap
        const setA = new Set(wordsA);
        const setB = new Set(wordsB);
        const overlap = jaccardOverlap(setA, setB);
        const shared = wordsA.filter((word) => wordsB.includes(word)).length;
        const union = new Set([...wordsA, ...wordsB]).size;
        expect(overlap).toBe(union === 0 ? 0 : shared / union);
        expect(overlap).toBeGreaterThanOrEqual(0);
        expect(overlap).toBeLessThanOrEqual(1);
        expect(jaccardOverlap(setB, setA)).toBe(overlap);
        expect(jaccardOverlap(setA, setB)).toBe(overlap);
        if (setA.size > 0) expect(jaccardOverlap(setA, new Set(wordsA))).toBe(1);
        expect([...setA]).toEqual(wordsA); // inputs unchanged
        expect([...setB]).toEqual(wordsB);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
