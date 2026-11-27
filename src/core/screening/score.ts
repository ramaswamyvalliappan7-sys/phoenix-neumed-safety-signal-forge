// Scoring, Similarity_Bands, Critical_Conflict_Rule caps, listing, and
// Conflict_Retention (task 6.4; design 5.4, 5.5, 5.7; ADS-5.1 to ADS-5.6,
// ADS-5.9 to ADS-5.11, ADS-5.14 to ADS-5.16, ADS-6.1, ADS-6.2, ADS-6.12, ADS-7.1,
// ADS-7.11 to ADS-7.14).
//
// Pure and deterministic. Inputs (SignalResults, scores, configuration) are only
// read; every result is a new object. No clock, network, storage, AI service, or
// random number is used, and nothing is logged.
//
// What these numbers are: heuristic demonstration scores computed from unvalidated
// weights, credits, and penalties (design 5.5 and 14). A score is not a probability
// that two records describe the same case or the same patient. A score of 100, or an
// Evidence_Coverage of 100, does not show that the underlying case information is
// identical or complete: a list or composite signal can be Exact_Match with credit 1
// while some of its source items are unavailable (SignalResult.incompleteEvidence,
// itemCounts, and sourceFields keep those items visible). Nothing is merged, deleted,
// hidden, or grouped, and no setting removes a pair from the list.
//
// Formulas (design 5.4), with W = weight, c = credit from comparePair, P = penalty:
//   Exact_Match        FC = round(W x 1)
//   Approximate_Match  FC = round(W x c), where c already includes the configured
//                      approximateCredit (task 6.3), so that credit is not applied twice
//   Conflict           FC = -P
//   No_Match, Missing, Unknown_Stated, Not_Comparable   FC = 0
//   round(x) = Math.round(x x 10) / 10; kept here as integer tenths, Math.round(W x c x 10)
//   PrePenalty = clamp(sum of max(FC, 0), 0, 100); Similarity = clamp(sum of FC, 0, 100)
//   Coverage   = sum of W over Exact_Match, Approximate_Match, Conflict, No_Match
//   LimitedInformation = Coverage < minEvidenceCoverage
import { SIGNAL_IDS, SIGNAL_LABELS } from '../config/index.ts';
import type {
  BandId,
  CriticalConflictRule,
  RetentionReason,
  ScoreBreakdown,
  ScreeningConfig,
  SignalId,
  SignalOutcome,
  SignalResult,
} from '../types.ts';

/** The part of a SignalResult that scoring uses (design 5.7). */
export type ScoredOutcome = Pick<SignalResult, 'signal' | 'outcome' | 'credit'>;

/** Outcomes that count towards Evidence_Coverage (design 5.4). */
export const COVERAGE_OUTCOMES: ReadonlySet<SignalOutcome> = new Set<SignalOutcome>([
  'Exact_Match',
  'Approximate_Match',
  'Conflict',
  'No_Match',
]);

/** Label of a pair listed under Conflict_Retention (ADS-7.13). */
export const CONFLICT_RETENTION_LABEL = 'Listed for review despite conflicting values';

const MAX_TENTHS = 1000;

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}

/**
 * A summed score in integer tenths clamped to 0 to 100 points (design 5.4). Shared by
 * scoreOutcomes and scorePairFast (task 6.7).
 */
export function clampScoreTenths(tenths: number): number {
  return clamp(tenths, 0, MAX_TENTHS);
}

/** One outcome per signal, in documented signal order; refuses missing or repeated signals. */
function bySignal(results: readonly ScoredOutcome[]): Map<SignalId, ScoredOutcome> {
  const map = new Map<SignalId, ScoredOutcome>();
  for (const r of results) {
    if (!SIGNAL_IDS.includes(r.signal)) {
      throw new RangeError(`Unknown comparison signal "${String(r.signal)}".`);
    }
    if (map.has(r.signal)) {
      throw new RangeError(`The comparison signal ${r.signal} has more than one outcome.`);
    }
    map.set(r.signal, r);
  }
  for (const id of SIGNAL_IDS) {
    if (!map.has(id)) throw new RangeError(`The comparison signal ${id} has no outcome.`);
  }
  return map;
}

/**
 * Field_Contribution of one signal in integer tenths of a point (design 5.4). Credits
 * inconsistent with the outcome are refused rather than corrected: Exact_Match must
 * have credit 1, Approximate_Match a credit greater than 0 and less than 1, every other
 * outcome credit 0. A Conflict on a signal without a configured Conflict_Penalty is
 * refused rather than scored as zero.
 */
function contributionTenths(r: ScoredOutcome, cfg: ScreeningConfig): number {
  return fieldContributionTenths(r.signal, r.outcome, r.credit, cfg);
}

/**
 * Field_Contribution in integer tenths (design 5.4) of one signal from its outcome and
 * its full-precision credit. Shared by scoreOutcomes and scorePairFast (task 6.7), so
 * both compute Math.round(W x c x 10) from the same, unrounded credit.
 */
export function fieldContributionTenths(
  signal: SignalId,
  outcome: SignalOutcome,
  credit: number,
  cfg: ScreeningConfig,
): number {
  const settings = cfg.signals[signal];
  const weight = settings.weight;
  switch (outcome) {
    case 'Exact_Match':
      if (credit !== 1) {
        throw new RangeError(`${signal}: an Exact_Match must have credit 1.`);
      }
      return Math.round(weight * 1 * 10);
    case 'Approximate_Match':
      if (!(Number.isFinite(credit) && credit > 0 && credit < 1)) {
        throw new RangeError(
          `${signal}: an Approximate_Match must have a credit greater than 0 and less than 1.`,
        );
      }
      return Math.round(weight * credit * 10);
    case 'Conflict': {
      const penalty = settings.conflictPenalty;
      if (typeof penalty !== 'number' || !Number.isFinite(penalty)) {
        throw new RangeError(`${signal}: a Conflict needs a configured conflict penalty.`);
      }
      if (credit !== 0) throw new RangeError(`${signal}: a Conflict must have credit 0.`);
      // A configured penalty of 0 gives 0 (never -0).
      return penalty === 0 ? 0 : -penalty * 10;
    }
    default:
      if (credit !== 0) {
        throw new RangeError(`${signal}: the outcome ${outcome} must have credit 0.`);
      }
      return 0;
  }
}

/**
 * Field_Contributions, Pre_Penalty_Score, Similarity_Score, Evidence_Coverage, and
 * Limited_Information_Flag of one pair (design 5.4). Works from outcomes and credits
 * only, so the order of the input does not matter. Negative contributions stay visible
 * in contributionsTenths.
 */
export function scoreOutcomes(
  results: readonly ScoredOutcome[],
  cfg: ScreeningConfig,
): ScoreBreakdown {
  const map = bySignal(results);
  const contributionsTenths = {} as Record<SignalId, number>;
  let sum = 0;
  let positive = 0;
  let coverage = 0;
  for (const id of SIGNAL_IDS) {
    const r = map.get(id) as ScoredOutcome;
    const fc = contributionTenths(r, cfg);
    contributionsTenths[id] = fc;
    sum += fc;
    positive += Math.max(fc, 0);
    if (COVERAGE_OUTCOMES.has(r.outcome)) coverage += cfg.signals[id].weight;
  }
  return {
    contributionsTenths,
    similarityTenths: clampScoreTenths(sum),
    prePenaltyTenths: clampScoreTenths(positive),
    coverage,
    limitedInformation: coverage < cfg.minEvidenceCoverage,
  };
}

export interface BandAssignment {
  band: BandId;
  uncappedBand: BandId;
  appliedCaps: CriticalConflictRule[];
}

/**
 * Similarity_Band (design 5.4): the last configured band whose minScore is at or below
 * the Similarity_Score after penalties (never the Pre_Penalty_Score); then, for every
 * Critical_Conflict_Rule whose signal is a Conflict, the band is lowered to that rule's
 * cap when the cap is lower. appliedCaps lists every applicable rule, in configuration
 * order, including a rule whose cap did not lower the band. A cap only limits the band;
 * it never changes the listing decision.
 */
export function assignBand(
  score: ScoreBreakdown,
  results: readonly ScoredOutcome[],
  cfg: ScreeningConfig,
): BandAssignment {
  const map = bySignal(results);
  const points = score.similarityTenths / 10;
  let index = -1;
  cfg.bands.forEach((band, i) => {
    if (band.minScore <= points) index = i;
  });
  const uncapped = cfg.bands[index];
  if (uncapped === undefined) {
    throw new RangeError('No Similarity_Band covers this score.');
  }
  let finalIndex = index;
  const appliedCaps: CriticalConflictRule[] = [];
  for (const rule of cfg.criticalConflictRules) {
    if (map.get(rule.signal)?.outcome !== 'Conflict') continue;
    const capIndex = cfg.bands.findIndex((band) => band.id === rule.capBand);
    if (capIndex < 0) throw new RangeError(`The band cap "${rule.capBand}" is not configured.`);
    appliedCaps.push({ signal: rule.signal, capBand: rule.capBand });
    finalIndex = Math.min(finalIndex, capIndex);
  }
  return {
    band: (cfg.bands[finalIndex] ?? uncapped).id,
    uncappedBand: uncapped.id,
    appliedCaps,
  };
}

export interface ListingDecision {
  listed: boolean;
  conflictRetention: boolean;
  sharedReference: boolean;
  retentionReason?: RetentionReason; // present exactly when conflictRetention is true
}

/**
 * Points text from integer tenths: 748 -> "74.8", 400 -> "40", -150 -> "\u221215" (minus sign),
 * 0 -> "0". Also used by explainPair (task 6.5).
 */
export function pointsText(tenths: number): string {
  const abs = Math.abs(tenths);
  const whole = Math.floor(abs / 10);
  const rest = abs % 10;
  const sign = tenths < 0 ? '\u2212' : '';
  return `${sign}${whole}${rest === 0 ? '' : `.${rest}`}`;
}

function retentionText(
  prePenaltyTenths: number,
  similarityTenths: number,
  reportingThreshold: number,
  conflicts: readonly { signal: SignalId; penaltyPoints: number }[],
): string {
  const list = conflicts
    .map((c) => `${SIGNAL_LABELS[c.signal]} ${pointsText(-c.penaltyPoints * 10)} points`)
    .join('; ');
  return (
    `${CONFLICT_RETENTION_LABEL}. Score before conflict penalties: ${pointsText(prePenaltyTenths)} points ` +
    `(Reporting threshold: ${String(reportingThreshold)}). ` +
    `Score after penalties: ${pointsText(similarityTenths)} points. Conflicts: ${list}.`
  );
}

/**
 * The listing rule of design 5.4 on scores in tenths. Shared by decideListing and the
 * compact listing decision of scorePairFast results (task 6.7).
 */
export function listingRule(
  similarityTenths: number,
  prePenaltyTenths: number,
  sharedReference: boolean,
  reportingThreshold: number,
): { listed: boolean; conflictRetention: boolean } {
  const rt = reportingThreshold;
  const similarity = similarityTenths / 10;
  const prePenalty = prePenaltyTenths / 10;
  const listed = similarity >= rt || prePenalty >= rt || sharedReference;
  const conflictRetention = listed && similarity < rt && rt <= prePenalty;
  return { listed, conflictRetention };
}

/**
 * Listing and Conflict_Retention (design 5.4; ADS-7.1, ADS-7.11 to ADS-7.14):
 *   sharedReference   = caseReference outcome is Exact_Match
 *   listed            = Similarity >= RT or PrePenalty >= RT or sharedReference
 *   conflictRetention = listed and Similarity < RT <= PrePenalty
 * A retained pair gets a Retention_Reason with both scores, the threshold, and every
 * Conflict with its penalty. Conflicts are listed by penalty, largest first, then in
 * documented signal order (interpretation chosen so that the design 5.4 example text is
 * reproduced; reported for scientific-lead review).
 */
export function decideListing(
  score: ScoreBreakdown,
  results: readonly ScoredOutcome[],
  cfg: ScreeningConfig,
): ListingDecision {
  const map = bySignal(results);
  const rt = cfg.reportingThreshold;
  const sharedReference = map.get('caseReference')?.outcome === 'Exact_Match';
  const { listed, conflictRetention } = listingRule(
    score.similarityTenths,
    score.prePenaltyTenths,
    sharedReference,
    rt,
  );
  const decision: ListingDecision = { listed, conflictRetention, sharedReference };
  if (conflictRetention) {
    const conflicts = SIGNAL_IDS.filter((id) => map.get(id)?.outcome === 'Conflict')
      .map((id) => ({ signal: id, penaltyPoints: cfg.signals[id].conflictPenalty ?? 0 }))
      .sort(
        (x, y) =>
          y.penaltyPoints - x.penaltyPoints ||
          SIGNAL_IDS.indexOf(x.signal) - SIGNAL_IDS.indexOf(y.signal),
      );
    decision.retentionReason = {
      prePenaltyTenths: score.prePenaltyTenths,
      reportingThreshold: rt,
      similarityTenths: score.similarityTenths,
      conflicts,
      text: retentionText(score.prePenaltyTenths, score.similarityTenths, rt, conflicts),
    };
  }
  return decision;
}
