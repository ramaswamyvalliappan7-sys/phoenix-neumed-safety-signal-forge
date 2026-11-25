// Unit tests for Levenshtein similarity, Jaccard word-set overlap, and the stated-value
// text matchers (task 6.1; design 5.2 and 5.3; ADS-3.12, ADS-4.4, ADS-4.5, ADS-4.8,
// ADS-4.9). Every product name, event term, and narrative is invented. Thresholds come
// from the bundled demonstration configuration (unvalidated defaults, design 14 S3, S4).
import { describe, expect, it } from 'vitest';
import { validateBundledConfig } from '../../../src/core/config/index.ts';
import {
  codePoints,
  jaccardOverlap,
  levenshteinDistance,
  levenshteinSimilarity,
  matchNarratives,
  matchTextItems,
  narrativeWordSet,
  normalizeForComparison as norm,
} from '../../../src/core/text/index.ts';

const bundled = validateBundledConfig();
if (!bundled.ok) throw new Error('The bundled screening configuration must be valid.');
const PRODUCT_THRESHOLD = bundled.config.signals.suspectProducts.approximateThreshold ?? NaN;
const EVENT_THRESHOLD = bundled.config.signals.eventTerms.approximateThreshold ?? NaN;
const NARRATIVE_THRESHOLD = bundled.config.narrativeThreshold;

describe('bundled thresholds used by these tests', () => {
  it('are the design 5.5 defaults', () => {
    expect(PRODUCT_THRESHOLD).toBe(0.85);
    expect(EVENT_THRESHOLD).toBe(0.85);
    expect(NARRATIVE_THRESHOLD).toBe(0.5);
  });
});

describe('codePoints', () => {
  it('counts a supplementary-plane character once', () => {
    expect(codePoints('a\u{1F600}b')).toEqual([0x61, 0x1f600, 0x62]);
    expect('a\u{1F600}b'.length).toBe(4); // UTF-16 code units, for contrast
  });
});

describe('levenshteinDistance (code points; insert, delete, substitute cost 1)', () => {
  it('gives the textbook distances', () => {
    expect(levenshteinDistance('kitten', 'sitting')).toBe(3);
    expect(levenshteinDistance('sitting', 'kitten')).toBe(3);
    expect(levenshteinDistance('flaw', 'lawn')).toBe(2);
    expect(levenshteinDistance('zentravir', 'zentravire')).toBe(1);
    expect(levenshteinDistance('abc', 'abc')).toBe(0);
  });

  it('handles empty texts', () => {
    expect(levenshteinDistance('', '')).toBe(0);
    expect(levenshteinDistance('', 'abc')).toBe(3);
    expect(levenshteinDistance('abc', '')).toBe(3);
  });

  it('counts a transposition as two edits (plain Levenshtein, not Damerau)', () => {
    expect(levenshteinDistance('ab', 'ba')).toBe(2);
  });

  it('counts supplementary-plane characters as one character each', () => {
    expect(levenshteinDistance('\u{1F600}a', '\u{1F600}b')).toBe(1);
    expect(levenshteinDistance('\u{1F600}', '\u{1F601}')).toBe(1); // UTF-16 would differ in one unit too
    expect(levenshteinDistance('\u{10428}x', 'x')).toBe(1); // UTF-16 would count 2
  });

  it('treats a combining mark as its own code point before normalization', () => {
    expect(levenshteinDistance('e\u0301', '\u00E9')).toBe(2);
    expect(levenshteinDistance(norm('e\u0301'), norm('\u00E9'))).toBe(0);
  });
});

describe('levenshteinSimilarity (design 5.3)', () => {
  it('gives exact values that a constant or a code-unit implementation would not', () => {
    expect(levenshteinSimilarity('kitten', 'sitting')).toBe(4 / 7);
    expect(levenshteinSimilarity('zentravir', 'zentravire')).toBe(0.9); // design 5.6 example 2
    expect(levenshteinSimilarity('\u{1F600}a', '\u{1F600}b')).toBe(0.5); // code units would give 2/3
    expect(levenshteinSimilarity('abc', 'xyz')).toBe(0);
    expect(levenshteinSimilarity('abc', 'abc')).toBe(1);
  });

  it('gives 1 for two empty texts and 0 for an empty against a non-empty text', () => {
    expect(levenshteinSimilarity('', '')).toBe(1);
    expect(levenshteinSimilarity('', 'a')).toBe(0);
    expect(levenshteinSimilarity('a', '')).toBe(0);
  });

  it('is exactly the threshold when the true similarity equals it (no floating-point shortfall)', () => {
    // 20 characters with 11 substitutions: similarity 9/20 = 0.45. Computing
    // 1 - 11/20 in floating point gives 0.44999999999999996, which would fall below 0.45.
    const a = 'abcdefghijklmnopqrst';
    const b = 'ABCDEFGHIJKlmnopqrst';
    expect(levenshteinDistance(a, b)).toBe(11);
    expect(1 - 11 / 20).toBeLessThan(0.45);
    expect(levenshteinSimilarity(a, b)).toBe(0.45);
    expect(matchTextItems(a, b, 0.45).outcome).toBe('Approximate_Match');
  });
});

describe('matchTextItems (design 5.3 list items)', () => {
  it('records a brand name and an ingredient name as No_Match (ADS-4.8, ADS-4.9)', () => {
    // Both names are invented. The screener has no brand-to-ingredient mapping, so
    // a brand name and an ingredient name are compared only as written.
    const brand = norm('Zentravir');
    const ingredient = norm('velnoprazide');
    const result = matchTextItems(brand, ingredient, PRODUCT_THRESHOLD);
    expect(result.outcome).toBe('No_Match');
    expect(result.method).toBe('levenshtein');
    expect(result.similarity).toBe(levenshteinSimilarity('zentravir', 'velnoprazide'));
    expect(result.similarity).toBeLessThan(PRODUCT_THRESHOLD);
  });

  it('records a brand name and a similar-looking ingredient name as No_Match below the threshold', () => {
    // "corvamib" against "corvamibine": 3 insertions in 11 characters, 8/11 ≈ 0.727 < 0.85.
    const result = matchTextItems(norm('Corvamib'), norm('corvamibine'), PRODUCT_THRESHOLD);
    expect(result.similarity).toBe(8 / 11);
    expect(result.outcome).toBe('No_Match');
  });

  it('records the design 5.6 near-duplicate spelling as Approximate_Match', () => {
    const result = matchTextItems(norm('Zentravir'), norm('zentravire'), PRODUCT_THRESHOLD);
    expect(result).toEqual({
      outcome: 'Approximate_Match',
      method: 'levenshtein',
      similarity: 0.9,
    });
  });

  it('records values differing only in case, spacing, or punctuation as Exact_Match (ADS-4.4)', () => {
    const pairs: [string, string][] = [
      ['Rash, generalised', 'rash generalised'],
      ['ZENTRAVIR', 'zentravir'],
      ['  Nolaxitan   20 mg ', 'nolaxitan 20 mg'],
      ['Ze\u0301ntravir', 'Z\u00E9NTRAVIR'],
    ];
    for (const [a, b] of pairs) {
      expect(norm(a)).toBe(norm(b));
      expect(matchTextItems(norm(a), norm(b), EVENT_THRESHOLD)).toEqual({
        outcome: 'Exact_Match',
        method: 'exact',
        similarity: 1,
      });
    }
  });

  it('uses the threshold inclusively and never gives Approximate_Match at threshold 1', () => {
    const a = 'abcdefghijklmnopqrst';
    const threeChanged = 'abcdefghijklmnopqXYZ'; // 17/20 = 0.85
    const fourChanged = 'abcdefghijklmnopWXYZ'; // 16/20 = 0.80
    expect(matchTextItems(a, threeChanged, PRODUCT_THRESHOLD).outcome).toBe('Approximate_Match');
    expect(matchTextItems(a, fourChanged, PRODUCT_THRESHOLD).outcome).toBe('No_Match');
    expect(matchTextItems('zentravir', 'zentravire', 1).outcome).toBe('No_Match');
  });

  it('refuses a threshold outside (0, 1]', () => {
    for (const bad of [0, -0.1, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => matchTextItems('a', 'b', bad)).toThrow(RangeError);
      expect(() => matchNarratives('a', 'b', bad)).toThrow(RangeError);
    }
  });
});

describe('jaccardOverlap', () => {
  it('gives exact overlaps that a constant would not', () => {
    expect(jaccardOverlap(new Set(['a', 'b', 'c']), new Set(['b', 'c', 'd']))).toBe(0.5);
    expect(jaccardOverlap(new Set(['a', 'b']), new Set(['a', 'b', 'c']))).toBe(2 / 3);
    expect(jaccardOverlap(new Set(['a']), new Set(['a']))).toBe(1);
  });

  it('gives 0 when no word is shared, including empty sets', () => {
    expect(jaccardOverlap(new Set(['rash']), new Set(['itch']))).toBe(0);
    expect(jaccardOverlap(new Set(), new Set(['itch']))).toBe(0);
    expect(jaccardOverlap(new Set(), new Set())).toBe(0);
  });

  it('does not change the sets passed in', () => {
    const a = new Set(['rash', 'itch']);
    const b = new Set(['itch', 'fever']);
    jaccardOverlap(a, b);
    expect([...a]).toEqual(['rash', 'itch']);
    expect([...b]).toEqual(['itch', 'fever']);
  });
});

describe('matchNarratives (design 5.3 narrative; ADS-3.12)', () => {
  it('records identical normalized narratives as Exact_Match', () => {
    const a = norm('Patient reported a RASH; resolved.');
    const b = norm('patient reported a rash resolved');
    expect(matchNarratives(a, b, NARRATIVE_THRESHOLD)).toEqual({
      outcome: 'Exact_Match',
      method: 'exact',
      similarity: 1,
    });
  });

  it('records overlap at the threshold as Approximate_Match and below it as No_Match', () => {
    // {mild, rash, on, arm} vs {mild, rash, on, leg}: 3 shared of 5 words = 0.6.
    const above = matchNarratives(
      norm('Mild rash on arm'),
      norm('mild rash on leg'),
      NARRATIVE_THRESHOLD,
    );
    expect(above).toEqual({ outcome: 'Approximate_Match', method: 'jaccard', similarity: 0.6 });
    // {rash, arm} vs {rash, leg}: 1 shared of 3 words = 1/3.
    const below = matchNarratives(norm('rash arm'), norm('rash leg'), NARRATIVE_THRESHOLD);
    expect(below).toEqual({ outcome: 'No_Match', method: 'jaccard', similarity: 1 / 3 });
    // {a, b, c} vs {b, c, d}: exactly 0.5.
    expect(matchNarratives('a b c', 'b c d', NARRATIVE_THRESHOLD).outcome).toBe(
      'Approximate_Match',
    );
  });

  it('records narratives with no shared word as No_Match with overlap 0', () => {
    const result = matchNarratives(
      norm('Fever overnight'),
      norm('Itching after dose'),
      NARRATIVE_THRESHOLD,
    );
    expect(result).toEqual({ outcome: 'No_Match', method: 'jaccard', similarity: 0 });
    expect(matchNarratives('', 'itching', NARRATIVE_THRESHOLD).similarity).toBe(0);
  });

  it('compares words, not characters: one long shared phrase and a punctuation split', () => {
    // A tokenizer that splits only on spaces would keep "rash,itch" as one word.
    expect([...narrativeWordSet(norm('rash,itch'))]).toEqual(['itch', 'rash']);
    expect(
      matchNarratives(norm('rash,itch'), norm('itch rash fever'), NARRATIVE_THRESHOLD).similarity,
    ).toBe(2 / 3);
  });

  it('gives a reordered narrative overlap 1 but not Exact_Match, because the texts differ', () => {
    const result = matchNarratives('rash then itch', 'itch then rash', NARRATIVE_THRESHOLD);
    expect(result).toEqual({ outcome: 'Approximate_Match', method: 'jaccard', similarity: 1 });
  });

  it('keeps stop words and does not stem', () => {
    // {the, rash} vs {the, rashes}: only "the" is shared, 1 of 3 words.
    expect(matchNarratives('the rash', 'the rashes', NARRATIVE_THRESHOLD).similarity).toBe(1 / 3);
  });
});
