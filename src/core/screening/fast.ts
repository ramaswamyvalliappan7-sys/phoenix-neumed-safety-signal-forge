// scorePairFast: the compact fast path used for every pair of a Screening_Run
// (task 6.7; design 5.7 and 5.10; ADS-2.6, ADS-5.5, ADS-5.8).
//
// Pure and deterministic. The record array, the records, and the configuration are
// only read; every result is new, with its own newly allocated typed arrays. No clock,
// network, storage, AI service, random number, or generated identifier is used, and
// nothing is logged.
//
// What it is: an internal computational shortcut, not a different matching method. It
// applies the same signal rules as comparePair (the shared decision functions of
// compare.ts, through decideSignals) and the same scoring arithmetic as scoreOutcomes
// (fieldContributionTenths and clampScoreTenths of score.ts), but builds no display
// detail: no source texts, Comparison_Values, item pairings, sub-results, explanation
// text, or CandidatePair. Full detail is built only for kept pairs, with comparePair,
// scoreOutcomes, assignBand, decideListing, and explainPair (design 5.10, step 5).
// Property 30 checks that both paths agree.
//
// Numbers:
// - Credits are used for scoring at full precision, exactly as in scoreOutcomes:
//   Field_Contribution = Math.round(W x c x 10) tenths from the unrounded credit c.
// - creditsThousandths stores Math.round(c x 1000) (design 5.7) for display and storage
//   only. It is never used to compute a score, because rounding a credit to thousandths
//   first can change a score by one tenth. Example: suspect-product weight 53, one exact
//   item pair out of three usable items, credit 1/3: Math.round(53 x 1/3 x 10) = 177
//   tenths (17.7 points), while a credit of 0.333 would give Math.round(176.49) = 176.
//   A credit below 0.0005 is stored as 0 and one of 0.9995 or more below 1 as 1000, so
//   the outcome code, not the stored credit, says whether a signal matched.
// - Scores are integer tenths of a point (0 to 1000); Evidence_Coverage is the whole
//   number of weight points (0 to 100) of compared signals.
//
// lowerIndex and higherIndex are positions in the run's record array, lower position
// first (design 5.10: pairs are enumerated by lower index, then higher index). They are
// not Record_IDs and not the Record_ID order: comparison itself orders the two records
// by Record_ID, as comparePair does, so scorePairFast(records, i, j) and
// scorePairFast(records, j, i) give identical results.
//
// A score is a heuristic demonstration score, not a probability that two records
// describe the same case or the same patient. Nothing is merged, deleted, hidden, or
// grouped.
import { SIGNAL_IDS } from '../config/index.ts';
import type {
  CompactPairResult,
  ComparableRecord,
  ScreeningConfig,
  SignalOutcome,
} from '../types.ts';
import { decideSignals } from './compare.ts';
import {
  COVERAGE_OUTCOMES,
  clampScoreTenths,
  fieldContributionTenths,
  listingRule,
} from './score.ts';

/**
 * Compact Signal_Outcome codes (task 6.7): the code of an outcome is its position in
 * this list, which follows the order of the SignalOutcome type (design 5.7).
 */
export const SIGNAL_OUTCOME_CODES: readonly SignalOutcome[] = Object.freeze([
  'Exact_Match', // 0
  'Approximate_Match', // 1
  'Conflict', // 2
  'No_Match', // 3
  'Missing', // 4
  'Unknown_Stated', // 5
  'Not_Comparable', // 6
]);

const CODE_OF: ReadonlyMap<SignalOutcome, number> = new Map(
  SIGNAL_OUTCOME_CODES.map((outcome, code) => [outcome, code]),
);

/** Number of entries in each compact array: one per comparison signal. */
export const COMPACT_SIGNAL_COUNT = SIGNAL_IDS.length;

/** Largest stored credit: 1 x 1000. */
export const CREDIT_SCALE = 1000;

/** The compact code of a Signal_Outcome; an unsupported outcome is refused. */
export function encodeOutcome(outcome: SignalOutcome): number {
  const code = CODE_OF.get(outcome);
  if (code === undefined) throw new RangeError('This Signal_Outcome has no compact code.');
  return code;
}

/** The Signal_Outcome of a compact code; an unknown code is refused. */
export function decodeOutcome(code: number): SignalOutcome {
  const outcome = Number.isInteger(code) ? SIGNAL_OUTCOME_CODES[code] : undefined;
  if (outcome === undefined) throw new RangeError('This compact outcome code is not defined.');
  return outcome;
}

/** The nine Signal_Outcomes of a compact result, in SIGNAL_IDS order. */
export function decodeOutcomes(result: Pick<CompactPairResult, 'outcomes'>): SignalOutcome[] {
  if (result.outcomes.length !== COMPACT_SIGNAL_COUNT) {
    throw new RangeError('A compact result must have exactly nine outcome codes.');
  }
  return Array.from(result.outcomes, (code) => decodeOutcome(code));
}

function checkIndex(index: number, length: number, which: 'first' | 'second'): void {
  if (!Number.isInteger(index) || index < 0 || index >= length) {
    throw new RangeError(
      `The ${which} record position must be a whole number from 0 to ${String(length - 1)}.`,
    );
  }
}

function checkRecord(value: unknown, index: number): ComparableRecord {
  const record = value as Partial<ComparableRecord> | null | undefined;
  const signals = record?.signals as Record<string, unknown> | undefined;
  const ok =
    typeof record === 'object' &&
    record !== null &&
    typeof record.recordId === 'string' &&
    record.recordId.length > 0 &&
    typeof signals === 'object' &&
    signals !== null &&
    SIGNAL_IDS.every((id) => typeof signals[id] === 'object' && signals[id] !== null);
  if (!ok) {
    throw new TypeError(`There is no usable comparable record at position ${String(index)}.`);
  }
  return value as ComparableRecord;
}

function checkConfig(cfg: ScreeningConfig): void {
  const signals = (cfg as Partial<ScreeningConfig> | null | undefined)?.signals;
  const ok =
    typeof signals === 'object' &&
    signals !== null &&
    SIGNAL_IDS.every((id) => {
      const weight = (signals[id] as { weight?: unknown } | undefined)?.weight;
      return typeof weight === 'number' && Number.isFinite(weight) && weight >= 0;
    });
  if (!ok) {
    throw new RangeError('The screening configuration needs a usable weight for every signal.');
  }
}

/**
 * Scores the pair at positions i and j of the run's record array (design 5.7 and 5.10),
 * with the same Signal_Outcomes, Similarity_Score, Pre_Penalty_Score, Evidence_Coverage,
 * and shared-reference flag as comparePair followed by scoreOutcomes and decideListing,
 * but without display detail. Refuses a position outside the array, the same position
 * twice, a missing record, two positions holding the same Record_ID, and a configuration
 * without usable weights; the rule and scoring functions refuse the same malformed
 * settings and outcomes as the detailed path. Error messages never contain Source_Data.
 */
export function scorePairFast(
  records: readonly ComparableRecord[],
  i: number,
  j: number,
  cfg: ScreeningConfig,
): CompactPairResult {
  if (!Array.isArray(records)) {
    throw new TypeError('scorePairFast needs the list of comparable records of the run.');
  }
  checkIndex(i, records.length, 'first');
  checkIndex(j, records.length, 'second');
  if (i === j) {
    throw new RangeError(
      'A pair needs two different record positions; a record is never compared with itself.',
    );
  }
  const lowerIndex = Math.min(i, j);
  const higherIndex = Math.max(i, j);
  const lower = checkRecord(records[lowerIndex], lowerIndex);
  const higher = checkRecord(records[higherIndex], higherIndex);
  if (lower.recordId === higher.recordId) {
    throw new RangeError(
      'Two positions hold the same Record_ID; a pair needs two distinct records.',
    );
  }
  checkConfig(cfg);

  const decisions = decideSignals(lower, higher, cfg);
  const outcomes = new Uint8Array(COMPACT_SIGNAL_COUNT);
  const creditsThousandths = new Uint16Array(COMPACT_SIGNAL_COUNT);
  let sum = 0;
  let positive = 0;
  let coverage = 0;
  for (let k = 0; k < COMPACT_SIGNAL_COUNT; k += 1) {
    const id = SIGNAL_IDS[k];
    const decision = decisions[k];
    if (id === undefined || decision === undefined) {
      throw new RangeError('Every comparison signal needs exactly one outcome.');
    }
    // Same contribution, from the same unrounded credit, as scoreOutcomes.
    const contribution = fieldContributionTenths(id, decision.outcome, decision.credit, cfg);
    sum += contribution;
    positive += Math.max(contribution, 0);
    if (COVERAGE_OUTCOMES.has(decision.outcome)) coverage += cfg.signals[id].weight;
    outcomes[k] = encodeOutcome(decision.outcome);
    creditsThousandths[k] = Math.round(decision.credit * CREDIT_SCALE);
  }
  return {
    lowerIndex,
    higherIndex,
    outcomes,
    creditsThousandths,
    similarityTenths: clampScoreTenths(sum),
    prePenaltyTenths: clampScoreTenths(positive),
    coverage,
    sharedReference: decisions[0]?.outcome === 'Exact_Match',
  };
}

/** Listing flags of a compact result (design 5.4), the same as decideListing gives. */
export interface CompactListing {
  listed: boolean;
  conflictRetention: boolean;
  sharedReference: boolean;
  limitedInformation: boolean;
}

/**
 * Listing, Conflict_Retention, and Limited_Information_Flag of a compact result, with the
 * same rules as decideListing and scoreOutcomes (design 5.4): listed when the
 * Pre_Penalty_Score (or the Similarity_Score) reaches the Reporting_Threshold or the
 * Case_References match; Conflict_Retention when listed and the Similarity_Score is below
 * the threshold while the Pre_Penalty_Score reaches it. Used to decide which pairs are kept
 * for full detail; the Retention_Reason text is built only by decideListing for kept pairs.
 */
export function decideCompactListing(
  result: CompactPairResult,
  cfg: ScreeningConfig,
): CompactListing {
  const { listed, conflictRetention } = listingRule(
    result.similarityTenths,
    result.prePenaltyTenths,
    result.sharedReference,
    cfg.reportingThreshold,
  );
  return {
    listed,
    conflictRetention,
    sharedReference: result.sharedReference,
    limitedInformation: result.coverage < cfg.minEvidenceCoverage,
  };
}
