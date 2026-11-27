// Candidate ranking and the candidate summary (task 6.6; design 5.4, Properties 22 and
// 24; ADS-7.2, ADS-7.4, ADS-7.10).
//
// Pure and deterministic. Ranking only orders Candidate_Pairs that were already built
// and listed by earlier steps: it adds, removes, rescores, or copies no pair, and it
// forms no group or chain of pairs (ADS-7.10). A higher rank means a higher heuristic
// Similarity_Score under unvalidated demonstration settings; it is not a probability,
// and it does not show that two records describe the same case or patient.
import { SIGNAL_IDS } from '../config/index.ts';
import type { CandidatePair, PairKey, SignalId, SignalOutcome } from '../types.ts';

function checkRankable(p: CandidatePair): void {
  if (!(p.lowerId < p.higherId) || p.pairKey !== `${p.lowerId}|${p.higherId}`) {
    throw new RangeError(
      `The candidate pair ${String(p.pairKey)} does not have its Record_IDs in Pair_Key order.`,
    );
  }
  if (!Number.isFinite(p.score.similarityTenths) || !Number.isFinite(p.score.coverage)) {
    throw new RangeError(`The candidate pair ${p.pairKey} has a score that is not a number.`);
  }
}

/**
 * Ranking order (design 5.4; ADS-7.2): Similarity_Score descending, then
 * Evidence_Coverage descending, then the lower Record_ID ascending, then the higher
 * Record_ID ascending, both in code-unit order (never locale order).
 */
function byDocumentedOrder(x: CandidatePair, y: CandidatePair): number {
  if (x.score.similarityTenths !== y.score.similarityTenths) {
    return y.score.similarityTenths - x.score.similarityTenths;
  }
  if (x.score.coverage !== y.score.coverage) return y.score.coverage - x.score.coverage;
  if (x.lowerId !== y.lowerId) return x.lowerId < y.lowerId ? -1 : 1;
  if (x.higherId !== y.higherId) return x.higherId < y.higherId ? -1 : 1;
  return 0;
}

/**
 * Candidate_Pairs in the documented ranking order (design 5.4, Property 22). Returns a
 * new array holding the same pair objects; the input array and the pairs are not
 * changed. Because Pair_Keys are distinct, the order is total and does not depend on
 * the input order. Refuses a repeated Pair_Key, a pair whose Record_IDs are not in
 * Pair_Key order, and a score that is not a number, rather than guessing an order.
 */
export function rankCandidates(pairs: readonly CandidatePair[]): CandidatePair[] {
  const seen = new Set<PairKey>();
  for (const p of pairs) {
    checkRankable(p);
    if (seen.has(p.pairKey)) {
      throw new RangeError(`The Pair_Key ${p.pairKey} appears more than once.`);
    }
    seen.add(p.pairKey);
  }
  return [...pairs].sort(byDocumentedOrder);
}

/** Number of largest positive Field_Contributions in the candidate summary (ADS-7.4). */
export const CANDIDATE_SUMMARY_TOP_COUNT = 3;

/** One signal in the candidate summary: its outcome and Field_Contribution in tenths. */
export interface CandidateSummaryItem {
  signal: SignalId;
  outcome: SignalOutcome;
  contributionTenths: number;
}

/**
 * Candidate summary of one pair (design Property 24; ADS-7.4). Rule output: it holds
 * signal names, outcomes, and points only, never Source_Data or Comparison_Values.
 */
export interface CandidateSummary {
  label: 'Rule output';
  pairKey: PairKey;
  largestPositive: CandidateSummaryItem[]; // at most three, largest first, ties by signal order
  conflicts: CandidateSummaryItem[]; // every Conflict, in documented signal order
}

const SUPPORTING: ReadonlySet<SignalOutcome> = new Set<SignalOutcome>([
  'Exact_Match',
  'Approximate_Match',
]);

/**
 * The three largest positive Field_Contributions (fewer if fewer exist; equal
 * contributions in documented signal order) and every Conflict, including a Conflict
 * whose configured penalty is 0 (design Property 24). Contributions are read from
 * p.score, never recomputed. Refuses a pair whose signals or contributions are
 * missing, repeated, or inconsistent with the outcomes.
 */
export function summarizeCandidate(
  p: Pick<CandidatePair, 'pairKey' | 'signals' | 'score'>,
): CandidateSummary {
  const outcomeOf = new Map<SignalId, SignalOutcome>();
  for (const r of p.signals) {
    if (!SIGNAL_IDS.includes(r.signal) || outcomeOf.has(r.signal)) {
      throw new RangeError(`The candidate pair ${p.pairKey} has an unknown or repeated signal.`);
    }
    outcomeOf.set(r.signal, r.outcome);
  }
  const items: CandidateSummaryItem[] = SIGNAL_IDS.map((signal) => {
    const outcome = outcomeOf.get(signal);
    const tenths = p.score.contributionsTenths[signal];
    if (outcome === undefined || !Number.isInteger(tenths)) {
      throw new RangeError(`The candidate pair ${p.pairKey} has no usable result for ${signal}.`);
    }
    if ((tenths > 0 && !SUPPORTING.has(outcome)) || (tenths < 0 && outcome !== 'Conflict')) {
      throw new RangeError(
        `The candidate pair ${p.pairKey} has a ${signal} contribution that does not fit its outcome.`,
      );
    }
    return { signal, outcome, contributionTenths: tenths === 0 ? 0 : tenths };
  });
  const largestPositive = items
    .filter((item) => item.contributionTenths > 0)
    .sort(
      (x, y) =>
        y.contributionTenths - x.contributionTenths ||
        SIGNAL_IDS.indexOf(x.signal) - SIGNAL_IDS.indexOf(y.signal),
    )
    .slice(0, CANDIDATE_SUMMARY_TOP_COUNT);
  const conflicts = items.filter((item) => item.outcome === 'Conflict');
  return { label: 'Rule output', pairKey: p.pairKey, largestPositive, conflicts };
}
