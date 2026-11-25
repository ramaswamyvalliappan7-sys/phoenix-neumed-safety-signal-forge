// Property-based tests for Comparison_Normalization (task 6.1; design 5.2).
//
// Generated text is invented: random Unicode strings, and words built from letters of
// several scripts, joined by generated whitespace and punctuation. No real product,
// event, or patient information is used. fast-check prints the seed and the shrunk
// counterexample of any failure, so a failure can be replayed with the same seed.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateBundledConfig } from '../../src/core/config/index.ts';
import {
  matchNarratives,
  matchTextItems,
  normalizeForComparison,
} from '../../src/core/text/index.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)

const bundled = validateBundledConfig();
if (!bundled.ok) throw new Error('The bundled screening configuration must be valid.');
const PRODUCT_THRESHOLD = bundled.config.signals.suspectProducts.approximateThreshold ?? NaN;
const NARRATIVE_THRESHOLD = bundled.config.narrativeThreshold;

function rangeOf(first: number, last: number): string[] {
  return Array.from({ length: last - first + 1 }, (_, i) => String.fromCodePoint(first + i));
}

// Characters known to need care: combining marks, compatibility forms, special case
// mappings, punctuation and symbols, Unicode whitespace, format characters, and
// supplementary-plane characters.
const TRICKY = [
  'H',
  '\u0331',
  'J',
  '\u030C',
  '\u0130',
  '\u0131',
  '\u00DF',
  '\u1E9E',
  '\u03C2',
  '\u03A3',
  '\uFB01',
  '\u2122',
  '\u00BD',
  '\u00A8',
  '\u0085',
  '\u3000',
  '\u00A0',
  '\u200B',
  '\u200D',
  '\uFEFF',
  'e',
  '\u0301',
  '\u0308',
  ' ',
  '\t',
  '\n',
  '-',
  ',',
  '.',
  '\uFF21',
  '\u01C4',
  '\u01C5',
  '\u1100',
  '\u1161',
  '\u{1F600}',
  '\u{10400}',
  '\u{1D419}',
  '\u{20000}',
  '\u2460',
];

const anyText = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 40 }),
  fc.string({ unit: 'grapheme', maxLength: 20 }),
  fc.string({ unit: fc.constantFrom(...TRICKY), maxLength: 30 }),
);

// Letters whose case change is reversible under toLowerCase: the lower-case letter
// is NFKC-stable, its upper-case form is NFKC-stable, and lower-casing that form
// gives the letter back. Letters such as "ß" and final sigma are left out because
// toLowerCase is not full case folding (documented in comparison-normalization.ts).
const LETTER_CANDIDATES = [
  ...rangeOf(0x61, 0x7a), // a-z
  ...rangeOf(0x30, 0x39), // digits (no case)
  ...rangeOf(0xe0, 0xfe), // Latin-1 lower-case letters
  ...rangeOf(0x3b1, 0x3c9), // Greek lower-case letters
  ...rangeOf(0x430, 0x44f), // Cyrillic lower-case letters
  ...rangeOf(0x10428, 0x1044f), // Deseret lower-case letters (supplementary plane)
  '\u{20000}', // CJK ideograph (supplementary plane, no case)
];
const LETTERS = LETTER_CANDIDATES.filter((letter) => {
  const upper = letter.toUpperCase();
  return (
    /^[\p{L}\p{N}]$/u.test(letter) &&
    letter.normalize('NFKC') === letter &&
    letter.toLowerCase() === letter &&
    upper.normalize('NFKC') === upper &&
    upper.toLowerCase() === letter &&
    // toLowerCase applies the Unicode Final_Sigma rule: "Σ" after a letter at the end of
    // a word becomes "ς", not "σ". Letters whose lower case depends on their position
    // are left out (found by fast-check seed 1989386850; see the unit test).
    `a${upper}`.toLowerCase() === `a${letter}` &&
    `a${upper}b`.toLowerCase() === `a${letter}b`
  );
});

// Separators whose NFKC form contains only punctuation, symbols, or whitespace.
const SEPARATOR_CANDIDATES = [
  ' ',
  '\t',
  '\n',
  '\r',
  '\u000B',
  '\u000C',
  '\u0085',
  '\u00A0',
  '\u2003',
  '\u2028',
  '\u2029',
  '\u202F',
  '\u3000',
  ',',
  '.',
  ';',
  ':',
  '!',
  '?',
  '-',
  '_',
  '/',
  '\\',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  '"',
  "'",
  '*',
  '+',
  '=',
  '<',
  '>',
  '#',
  '%',
  '&',
  '@',
  '~',
  '|',
  '^',
  '`',
  '$',
  '\u00AB',
  '\u00BB',
  '\u2013',
  '\u2014',
  '\u2026',
  '\u3001',
  '\u3002',
  '\u00B0',
  '\u00AE',
  '\u00A9',
  '\u00A7',
  '\u00B6',
  '\u2022',
  '\uFF01',
  '\uFF0C',
  '\u{1F600}',
  '\u{1FA7A}',
  '\u00A8',
];
const SEPARATORS = SEPARATOR_CANDIDATES.filter((s) =>
  /^[\p{P}\p{S}\p{White_Space}]+$/u.test(s.normalize('NFKC')),
);

const wordArb = fc
  .array(fc.constantFrom(...LETTERS), { minLength: 1, maxLength: 8 })
  .map((l) => l.join(''));
const separatorArb = fc
  .array(fc.constantFrom(...SEPARATORS), { minLength: 1, maxLength: 4 })
  .map((s) => s.join(''));
const edgeArb = fc.oneof(fc.constant(''), separatorArb);

/** One variant of the words: random letter case, optional NFD, and generated separators. */
function variantArb(words: string[]): fc.Arbitrary<string> {
  return fc
    .record({
      cases: fc.array(fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }), {
        minLength: words.length,
        maxLength: words.length,
      }),
      decompose: fc.array(fc.boolean(), { minLength: words.length, maxLength: words.length }),
      between: fc.array(separatorArb, { minLength: words.length, maxLength: words.length }),
      lead: edgeArb,
      trail: edgeArb,
    })
    .map(({ cases, decompose, between, lead, trail }) => {
      const parts = words.map((word, w) => {
        const cased = [...word]
          .map((letter, i) => (cases[w]?.[i] ? letter.toUpperCase() : letter))
          .join('');
        return decompose[w] ? cased.normalize('NFD') : cased;
      });
      return (
        lead +
        parts.map((part, i) => (i === 0 ? part : (between[i] ?? ' ') + part)).join('') +
        trail
      );
    });
}

const caseArb = fc
  .array(wordArb, { minLength: 1, maxLength: 5 })
  .chain((words) =>
    fc.record({ words: fc.constant(words), a: variantArb(words), b: variantArb(words) }),
  );

describe('Comparison_Normalization properties', () => {
  it('uses generators with enough letters and separators', () => {
    expect(LETTERS.length).toBeGreaterThan(150);
    expect(LETTERS.some((letter) => letter.length === 2)).toBe(true); // supplementary-plane letters
    expect(SEPARATORS).not.toContain('\u00A8'); // NFKC gives a combining mark, so it is left out
    expect(SEPARATORS.length).toBeGreaterThan(50);
  });

  // Feature: advanced-duplicate-screening, Property 10: Comparison_Normalization is idempotent
  // Validates: Requirements ADS-4.3, ADS-4.1
  it('P10: Comparison_Normalization is idempotent', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const once = normalizeForComparison(text);
        expect(normalizeForComparison(once)).toBe(once);
        expect(normalizeForComparison(text)).toBe(once); // deterministic
        expect(once).not.toMatch(/^ | $|\p{White_Space}{2}|[\p{P}\p{S}]/u);
        expect(once).not.toMatch(/(?! )\p{White_Space}/u); // only U+0020 remains as whitespace
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: advanced-duplicate-screening, Property 11: Case, spacing, and punctuation differences do not prevent an exact match
  // Validates: Requirements ADS-4.4
  it('P11: Case, spacing, and punctuation differences do not prevent an exact match', () => {
    fc.assert(
      fc.property(caseArb, ({ words, a, b }) => {
        const expected = words.join(' ');
        const comparisonA = normalizeForComparison(a);
        const comparisonB = normalizeForComparison(b);
        expect(comparisonA).toBe(expected);
        expect(comparisonB).toBe(expected);
        expect(matchTextItems(comparisonA, comparisonB, PRODUCT_THRESHOLD).outcome).toBe(
          'Exact_Match',
        );
        expect(matchNarratives(comparisonA, comparisonB, NARRATIVE_THRESHOLD).outcome).toBe(
          'Exact_Match',
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
