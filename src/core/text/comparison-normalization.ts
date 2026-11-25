// Comparison_Normalization (task 6.1; design 5.2; ADS-4.1, ADS-4.3, ADS-4.4, ADS-4.8).
//
// Pure and deterministic. Produces a Comparison_Value from one text value. The input
// is never changed (JavaScript strings are immutable), and the result is a separate
// value used only for comparison. It never replaces Source_Data or an intake
// Normalized_Value (ADS-4.2).
//
// One pass applies these steps in this fixed order (design 5.2):
//   1. Unicode NFKC normalization.
//   2. Lower case with String.prototype.toLowerCase() (locale-independent).
//   3. Replace every Unicode punctuation (General_Category P) or symbol
//      (General_Category S) code point with one space.
//   4. Replace every run of Unicode White_Space code points with one space.
//   5. Trim leading and trailing spaces. After step 4 the only whitespace left is
//      U+0020 SPACE, so only that character is trimmed.
// The pass is repeated until its output no longer changes, with at most four passes,
// so that applying the function to its own output changes nothing (ADS-4.3). For
// example "H" followed by U+0331 COMBINING MACRON BELOW has no composed upper-case
// form, but after lower casing NFKC composes "h" + U+0331 into U+1E96, so a second
// pass is needed.
//
// All regular expressions use the u flag, so they work on whole Unicode code points:
// a supplementary-plane character (two UTF-16 code units) is one character here.
//
// No synonym list, stop-word list, stemming, MedDRA coding, brand-to-ingredient
// mapping, or other terminology is used (ADS-4.8). Two values that are identical after
// these steps are only lexically identical. That is not evidence that they name the
// same product, the same event, or the same patient.
//
// Consequences of the design 5.2 steps, kept as specified and recorded for review:
// - toLowerCase() is not full Unicode case folding: "straße" and "STRASSE" stay
//   different ("straße" and "strasse"), and final sigma "ς" stays different from "σ".
//   toLowerCase() also applies the Unicode Final_Sigma rule, so "ΑΑΑΣ" becomes "ααας"
//   while "ααασ" is unchanged; these two spellings therefore do not match exactly.
// - Punctuation inside a word becomes a space: "Zentra-vir" becomes "zentra vir".
// - Format characters such as U+200B ZERO WIDTH SPACE (category Cf) are not
//   punctuation, symbols, or White_Space, so they are kept.
// - Step 1 runs before step 3, so NFKC can turn a symbol into letters first:
//   "™" becomes "tm", and "½" becomes "1⁄2" and then "1 2".

/** Maximum number of passes of steps 1 to 5 (design 5.2). */
export const MAX_COMPARISON_NORMALIZATION_PASSES = 4;

/** The documented steps, in order, for display next to Comparison_Values (ADS-4.1). */
export const COMPARISON_NORMALIZATION_STEPS: readonly string[] = Object.freeze([
  'Unicode NFKC normalization',
  'Lower case (locale-independent)',
  'Replace each punctuation or symbol character with a space',
  'Replace each run of whitespace with one space',
  'Trim leading and trailing spaces',
]);

const PUNCTUATION_OR_SYMBOL = /[\p{P}\p{S}]/gu;
const WHITESPACE_RUN = /\p{White_Space}+/gu;
const EDGE_SPACES = /^ +| +$/gu;

/** One pass of steps 1 to 5 of design 5.2, in order. Exported for tests. */
export function comparisonNormalizationPass(text: string): string {
  const step1 = text.normalize('NFKC');
  const step2 = step1.toLowerCase();
  const step3 = step2.replace(PUNCTUATION_OR_SYMBOL, ' ');
  const step4 = step3.replace(WHITESPACE_RUN, ' ');
  return step4.replace(EDGE_SPACES, '');
}

/**
 * Comparison_Normalization of one text value (design 5.2): steps 1 to 5 repeated
 * until the output no longer changes, with at most four passes.
 */
export function normalizeForComparison(text: string): string {
  if (typeof text !== 'string') {
    throw new TypeError('normalizeForComparison expects a text value.');
  }
  let current = text;
  for (let pass = 0; pass < MAX_COMPARISON_NORMALIZATION_PASSES; pass += 1) {
    const next = comparisonNormalizationPass(current);
    if (next === current) return current;
    current = next;
  }
  return current;
}

/**
 * Narrative word set (design 5.2): the space-separated words of the normalized text,
 * as a set. The text is normalized first; because Comparison_Normalization is
 * idempotent, passing an existing Comparison_Value gives the same set. Words are
 * added in sorted code-unit order so that iteration order is deterministic. No word
 * is removed, merged, or stemmed. Text that normalizes to "" gives an empty set.
 */
export function narrativeWordSet(text: string): ReadonlySet<string> {
  const normalized = normalizeForComparison(text);
  if (normalized === '') return new Set<string>();
  const words = [...new Set(normalized.split(' '))].sort();
  return new Set(words);
}
