// Builders for task 6.6 tests (pair enumeration, relationships, ranking, summaries).
// Every value is invented.
//
// screenPair and screenAll are a TEST harness only: they chain the approved pure
// functions (comparePair, scoreOutcomes, assignBand, decideListing, explainPair,
// classifyRelationship, enumeratePairs, rankCandidates) so that Properties 15 and 16
// can be checked on whole pairs and on whole pure-core runs. They are not the screening
// worker or ScreeningService of task 9.2, and they do not use scorePairFast (task 6.7).
import {
  assignBand,
  classifyRelationship,
  comparePair,
  decideListing,
  enumeratePairs,
  explainPair,
  rankCandidates,
  scoreOutcomes,
} from '../../src/core/screening/index.ts';
import { makePairKey } from '../../src/core/ids.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type BatchId,
  type CandidatePair,
  type ComparableRecord,
  type IsoUtc,
  type RecordId,
  type ScreeningConfig,
  type ScreeningRunId,
} from '../../src/core/types.ts';

export const RUN_A: ScreeningRunId = 'run_00000000-0000-4000-8000-0000000000a1';
export const RUN_B: ScreeningRunId = 'run_00000000-0000-4000-8000-0000000000b2';
export const FINISHED_A: IsoUtc = '2026-11-02T14:05:09.123Z';
export const FINISHED_B: IsoUtc = '2026-11-03T09:30:00.000Z';
export const CFG_VERSION = 'cfg_0123456789abcdef' as const;

export const BATCH_1: BatchId = 'bat_00000000-0000-4000-8000-0000000000c1';
export const BATCH_2: BatchId = 'bat_00000000-0000-4000-8000-0000000000c2';

/** Record_ID number n as `rec_00000000-0000-4000-8000-<n as 12 hex digits>`. */
export function recId(n: number): RecordId {
  return `rec_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** n distinct Record_IDs, numbered from 1. */
export function recIds(n: number): RecordId[] {
  return Array.from({ length: n }, (_, i) => recId(i + 1));
}

/** One whole Candidate_Pair for two records, built from the approved pure functions. */
export function screenPair(
  first: ComparableRecord,
  second: ComparableRecord,
  cfg: ScreeningConfig,
  runId: ScreeningRunId = RUN_A,
  runFinishedAt: IsoUtc = FINISHED_A,
): CandidatePair {
  const signals = comparePair(first, second, cfg);
  const score = scoreOutcomes(signals, cfg);
  const { band, uncappedBand, appliedCaps } = assignBand(score, signals, cfg);
  const { listed, conflictRetention, sharedReference, retentionReason } = decideListing(
    score,
    signals,
    cfg,
  );
  const lowerId = first.recordId < second.recordId ? first.recordId : second.recordId;
  const higherId = lowerId === first.recordId ? second.recordId : first.recordId;
  const pair: Omit<CandidatePair, 'explanation'> = {
    runId,
    pairKey: makePairKey(first.recordId, second.recordId),
    lowerId,
    higherId,
    relationship: classifyRelationship(first, second),
    signals,
    score,
    band,
    uncappedBand,
    appliedCaps,
    limitedInformation: score.limitedInformation,
    listed,
    conflictRetention,
    sharedReference,
    configurationVersion: CFG_VERSION,
    screenerVersion: SCREENER_VERSION,
    normalizationVersion: NORMALIZATION_VERSION,
    runFinishedAt,
  };
  if (retentionReason !== undefined) pair.retentionReason = retentionReason;
  return { ...pair, explanation: explainPair(pair, cfg) };
}

/** Every pair of a full scope over the records, in enumeration order (not ranked). */
export function screenAll(
  records: readonly ComparableRecord[],
  cfg: ScreeningConfig,
  runId: ScreeningRunId = RUN_A,
  runFinishedAt: IsoUtc = FINISHED_A,
): CandidatePair[] {
  const byId = new Map(records.map((r) => [r.recordId, r]));
  const out: CandidatePair[] = [];
  for (const [lower, higher] of enumeratePairs({
    kind: 'full',
    ids: records.map((r) => r.recordId),
  })) {
    const a = byId.get(lower);
    const b = byId.get(higher);
    if (a === undefined || b === undefined) throw new Error('enumerated an unknown Record_ID');
    out.push(screenPair(a, b, cfg, runId, runFinishedAt));
  }
  return out;
}

/** The listed pairs of a pure-core full run, in ranking order. */
export function listedRanked(
  records: readonly ComparableRecord[],
  cfg: ScreeningConfig,
  runId: ScreeningRunId = RUN_A,
  runFinishedAt: IsoUtc = FINISHED_A,
): CandidatePair[] {
  return rankCandidates(screenAll(records, cfg, runId, runFinishedAt).filter((p) => p.listed));
}

/** A Candidate_Pair with the given ranking fields; other fields are fixed invented values. */
export function rankable(
  lowerId: RecordId,
  higherId: RecordId,
  similarityTenths: number,
  coverage: number,
  extra: Partial<CandidatePair> = {},
): CandidatePair {
  return {
    runId: RUN_A,
    pairKey: `${lowerId}|${higherId}`,
    lowerId,
    higherId,
    relationship: 'Same_Batch',
    signals: [],
    score: {
      contributionsTenths: {
        caseReference: 0,
        ageGroup: 0,
        sex: 0,
        suspectProducts: 0,
        eventTerms: 0,
        onsetDate: 0,
        otherDates: 0,
        reporterContext: 0,
        narrative: 0,
      },
      similarityTenths,
      prePenaltyTenths: similarityTenths,
      coverage,
      limitedInformation: coverage < 50,
    },
    band: 'lower',
    uncappedBand: 'lower',
    appliedCaps: [],
    limitedInformation: coverage < 50,
    listed: true,
    conflictRetention: false,
    sharedReference: false,
    explanation: {
      label: 'Rule output',
      supporting: [],
      conflicting: { conflicts: [], differences: [] },
      notCompared: [],
      notes: [],
      caps: [],
    },
    configurationVersion: CFG_VERSION,
    screenerVersion: SCREENER_VERSION,
    normalizationVersion: NORMALIZATION_VERSION,
    runFinishedAt: FINISHED_A,
    ...extra,
  };
}

/** Strips the run identifier and finish time, which differ between runs (Property 16). */
export function withoutRunFields(p: CandidatePair): Omit<CandidatePair, 'runId' | 'runFinishedAt'> {
  const rest: Partial<CandidatePair> = { ...p };
  delete rest.runId;
  delete rest.runFinishedAt;
  return rest as Omit<CandidatePair, 'runId' | 'runFinishedAt'>;
}
