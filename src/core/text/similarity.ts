// String similarity for Comparison_Values (task 6.1; design 5.2 and 5.3; ADS-3.12,
// ADS-4.4, ADS-4.5, ADS-4.8).
//
// Pure and deterministic. Inputs are Comparison_Values, that is, outputs of
// normalizeForComparison. Nothing passed in is changed.
//
// - Levenshtein edit distance counts the fewest single-character insertions,
//   deletions, and substitutions (each costs 1) that turn one text into the other.
//   It works on Unicode code points, not UTF-16 code units, so an emoji or another
//   supplementary-plane character counts as one character.
// - Normalized Levenshtein similarity (design 5.3) is 1 − distance / max(len(a),
//   len(b)), with lengths in code points. It is computed as (max − distance) / max,
//   which is the same number but needs only one rounding step, so a similarity
//   exactly equal to a configured threshold (for example 9/20 against 0.45) is not
//   pushed below it by floating-point error. Two empty texts are identical and have
//   similarity 1.
// - Jaccard word-set overlap is |A ∩ B| / |A ∪ B|. Two empty sets share no word and
//   have overlap 0 (the design defines no value for this case; see matchNarratives,
//   which never reaches it, because identical texts are an Exact_Match first).
//
// These are lexical measures only. A high similarity is not evidence that two
// product names, two event terms, or two narratives mean the same thing, and it does
// not show that two records describe the same patient or the same case. A brand name
// and an ingredient name are different texts and usually receive No_Match (ADS-4.9).
import type { SignalOutcome } from '../types.ts';
import { narrativeWordSet } from './comparison-normalization.ts';

/** Signal_Outcomes that a comparison of two stated text values can give (design 5.3). */
export type TextMatchOutcome = Extract<
  SignalOutcome,
  'Exact_Match' | 'Approximate_Match' | 'No_Match'
>;

/** Result of comparing two stated Comparison_Values. */
export interface TextMatch {
  outcome: TextMatchOutcome;
  /** Method name shown in the Comparison_View (ADS-4.7). */
  method: 'exact' | 'levenshtein' | 'jaccard';
  /** Similarity in [0, 1]; 1 for identical Comparison_Values. */
  similarity: number;
}

/** The Unicode code points of a text, in order. */
export function codePoints(text: string): number[] {
  const points: number[] = [];
  for (const character of text) points.push(character.codePointAt(0) ?? 0);
  return points;
}

function distanceOfCodePoints(a: readonly number[], b: readonly number[]): number {
  // Keep the shorter sequence in the row to use less memory; the distance is symmetric.
  const [longer, shorter] = a.length >= b.length ? [a, b] : [b, a];
  let previous: number[] = Array.from({ length: shorter.length + 1 }, (_, j) => j);
  let current: number[] = new Array<number>(shorter.length + 1).fill(0);
  for (let i = 1; i <= longer.length; i += 1) {
    current[0] = i;
    const point = longer[i - 1];
    for (let j = 1; j <= shorter.length; j += 1) {
      const substitution = (previous[j - 1] ?? 0) + (point === shorter[j - 1] ? 0 : 1);
      const deletion = (previous[j] ?? 0) + 1;
      const insertion = (current[j - 1] ?? 0) + 1;
      current[j] = Math.min(substitution, deletion, insertion);
    }
    [previous, current] = [current, previous];
  }
  return previous[shorter.length] ?? 0;
}

/** Levenshtein edit distance between two texts, counted in Unicode code points. */
export function levenshteinDistance(a: string, b: string): number {
  return distanceOfCodePoints(codePoints(a), codePoints(b));
}

/**
 * Normalized Levenshtein similarity (design 5.3): 1 − distance / max(len(a), len(b)),
 * lengths in code points, computed as (max − distance) / max. Two empty texts give 1.
 */
export function levenshteinSimilarity(a: string, b: string): number {
  const pointsA = codePoints(a);
  const pointsB = codePoints(b);
  const longest = Math.max(pointsA.length, pointsB.length);
  if (longest === 0) return 1;
  return (longest - distanceOfCodePoints(pointsA, pointsB)) / longest;
}

/** Jaccard overlap |A ∩ B| / |A ∪ B| of two word sets; 0 when both sets are empty. */
export function jaccardOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  const union = a.size + b.size - shared;
  if (union === 0) return 0;
  return shared / union;
}

function checkThreshold(threshold: number): void {
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    throw new RangeError('A similarity threshold must be a number above 0 and at most 1.');
  }
}

/**
 * Compares two stated list-item Comparison_Values, such as suspect product names or
 * event terms (design 5.3): Exact_Match when identical; otherwise Approximate_Match
 * when the Levenshtein similarity is at least the threshold; otherwise No_Match.
 * Absent values (blank, unknown, redacted) are handled before this, by the caller.
 */
export function matchTextItems(a: string, b: string, threshold: number): TextMatch {
  checkThreshold(threshold);
  if (a === b) return { outcome: 'Exact_Match', method: 'exact', similarity: 1 };
  const similarity = levenshteinSimilarity(a, b);
  return {
    outcome: similarity >= threshold ? 'Approximate_Match' : 'No_Match',
    method: 'levenshtein',
    similarity,
  };
}

/**
 * Compares two stated narrative Comparison_Values (design 5.3; ADS-3.12):
 * Exact_Match when the normalized texts are identical; otherwise Approximate_Match
 * when the Jaccard overlap of their word sets is at least the threshold; otherwise
 * No_Match.
 */
export function matchNarratives(a: string, b: string, threshold: number): TextMatch {
  checkThreshold(threshold);
  if (a === b) return { outcome: 'Exact_Match', method: 'exact', similarity: 1 };
  const similarity = jaccardOverlap(narrativeWordSet(a), narrativeWordSet(b));
  return {
    outcome: similarity >= threshold ? 'Approximate_Match' : 'No_Match',
    method: 'jaccard',
    similarity,
  };
}
