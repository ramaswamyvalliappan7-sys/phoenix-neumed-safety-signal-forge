// Screening worker pipeline (task 9.2; design 5.10, steps 2, 3, 5, and 6; ADS-2.1, ADS-2.2,
// ADS-2.6, ADS-6.8).
//
// Pure and deterministic. The screening Web Worker (src/workers/screening.worker.ts) only
// checks its start message with checkStartMessage and posts every message that
// screeningMessages yields. Nothing here reads the clock, generates identifiers, touches
// storage, or uses the network; the run identifier, configuration, and
// Configuration_Version come from the main thread.
//
// Steps:
// 1. Each stored case of the scope is converted once to a ComparableRecord (toComparable).
// 2. Pairs are enumerated with enumeratePairs, in its fixed order, without sampling or
//    pre-filtering. Every pair is scored with scorePairFast; non-listed pairs are counted
//    and discarded unless their Pair_Key already has Decision_Entries.
// 3. A progress message follows every SCREENING_CHUNK_PAIRS pairs, and one more follows the
//    last, partial chunk, so a run with at least one pair always ends its comparison phase
//    with progress { evaluated: expected }. A run with zero pairs has no chunk and sends no
//    progress message.
// 4. Full detail (comparePair, scoreOutcomes, assignBand, decideListing, explainPair) is
//    built only for kept pairs, and each detailed result is checked against its fast
//    result (Property 30); any difference stops the worker with an error.
// 5. Kept pairs are sent in candidates messages of at most CANDIDATE_MESSAGE_MAX_PAIRS,
//    with sequence numbers 0, 1, 2, ..., followed by done.
//
// 6. Stored-pair limit (task 14.1; design 5.10, "Bounded memory"): when a run would keep
//    more than its limit of pairs, the pipeline yields stopped { reason: 'pair-limit' } and
//    ends; no pair is dropped silently. Cancellation is checked by the worker between
//    messages (src/workers/screening.worker.ts); stalls are detected by the main thread.
import { validateConfig } from '../config/index.ts';
import { isConfigurationVersion, isIdentifier, makePairKey } from '../ids.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type CandidatePair,
  type CompactPairResult,
  type ComparableRecord,
  type ConfigurationVersion,
  type PairKey,
  type RecordId,
  type ScreeningConfig,
  type ScreeningRunId,
  type ScreeningScope,
  type StoredCase,
} from '../types.ts';
import { toComparable } from './comparable.ts';
import { comparePair } from './compare.ts';
import { explainPair } from './explain.ts';
import { decideCompactListing, decodeOutcomes, scorePairFast } from './fast.ts';
import { classifyRelationship, enumeratePairs, expectedPairCount } from './pairs.ts';
import {
  CANDIDATE_MESSAGE_MAX_PAIRS,
  SCREENING_CHUNK_PAIRS,
  STORED_PAIR_LIMIT,
  type ScreeningStartMessage,
  type ScreeningWorkerMessage,
  type WorkerPair,
} from './protocol.ts';
import { assignBand, decideListing, scoreOutcomes } from './score.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refuse(text: string): never {
  throw new TypeError(`The screening start message was refused: ${text}`);
}

function idList(value: unknown, name: string): RecordId[] {
  if (!Array.isArray(value)) refuse(`${name} must be a list of Record_IDs.`);
  return [...(value as RecordId[])];
}

function checkScope(value: unknown): ScreeningScope {
  if (!isRecord(value)) refuse('the scope is missing.');
  const scope: ScreeningScope =
    value.kind === 'full'
      ? { kind: 'full', ids: idList(value.ids, 'ids') }
      : value.kind === 'batch'
        ? {
            kind: 'batch',
            newIds: idList(value.newIds, 'newIds'),
            existingIds: idList(value.existingIds, 'existingIds'),
          }
        : refuse('the scope kind must be "full" or "batch".');
  expectedPairCount(scope); // refuses an empty, non-text, or repeated Record_ID
  return scope;
}

/** Record_IDs of a scope in record-array order: full ids, or new ids then existing ids. */
function scopeOrder(scope: ScreeningScope): RecordId[] {
  return scope.kind === 'full' ? [...scope.ids] : [...scope.newIds, ...scope.existingIds];
}

/**
 * Checks the start message received by the worker and returns a fresh copy: run
 * identifier format, scope, exactly one stored case per Record_ID of the scope, a
 * configuration that passes validateConfig, a Configuration_Version in the documented
 * format, and a list of Pair_Keys. Throws a TypeError otherwise; messages never contain
 * Source_Data.
 */
export function checkStartMessage(input: unknown): ScreeningStartMessage {
  if (!isRecord(input) || input.kind !== 'start') refuse('it is not a start message.');
  if (!isIdentifier('run', input.runId)) refuse('the Screening_Run_ID is not well formed.');
  const scope = checkScope(input.scope);
  const order = scopeOrder(scope);
  if (!Array.isArray(input.records) || input.records.length !== order.length) {
    refuse('it must contain exactly one stored case for each Record_ID of the scope.');
  }
  const wanted = new Set<RecordId>(order);
  const given = new Set<unknown>();
  for (const item of input.records as unknown[]) {
    const id = isRecord(item) ? item.recordId : undefined;
    if (!wanted.has(id as RecordId) || given.has(id)) {
      refuse('it must contain exactly one stored case for each Record_ID of the scope.');
    }
    given.add(id);
  }
  const checked = validateConfig(input.config);
  if (!checked.ok) refuse('the screening configuration did not pass its checks.');
  if (!isConfigurationVersion(input.configurationVersion)) {
    refuse('the Configuration_Version is not well formed.');
  }
  const keys: unknown = input.decisionPairKeys;
  if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) {
    refuse('the decision Pair_Keys must be a list of text values.');
  }
  const limit: unknown = input.storedPairLimit;
  if (limit !== undefined && !(Number.isSafeInteger(limit) && (limit as number) >= 1)) {
    refuse('the stored-pair limit must be a positive whole number.');
  }
  return {
    kind: 'start',
    runId: input.runId,
    scope,
    records: [...(input.records as StoredCase[])],
    config: checked.config,
    configurationVersion: input.configurationVersion,
    decisionPairKeys: [...(keys as PairKey[])],
    ...(limit === undefined ? {} : { storedPairLimit: limit as number }),
  };
}

export interface PairProvenance {
  runId: ScreeningRunId;
  configurationVersion: ConfigurationVersion;
}

/**
 * The detailed Candidate_Pair of two comparable records (design 5.7 and 5.10, step 5),
 * built from the approved functions comparePair, scoreOutcomes, assignBand, decideListing,
 * classifyRelationship, and explainPair. `runFinishedAt` is left out: it is copied from
 * the Screening_Run by the main thread. explainPair reads neither runId nor runFinishedAt,
 * so the explanation does not depend on the placeholder passed for it.
 */
export function buildCandidateDetail(
  first: ComparableRecord,
  second: ComparableRecord,
  cfg: ScreeningConfig,
  provenance: PairProvenance,
): Omit<CandidatePair, 'runFinishedAt'> {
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
  const pair: Omit<CandidatePair, 'explanation' | 'runFinishedAt'> = {
    runId: provenance.runId,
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
    configurationVersion: provenance.configurationVersion,
    screenerVersion: SCREENER_VERSION,
    normalizationVersion: NORMALIZATION_VERSION,
  };
  if (retentionReason !== undefined) pair.retentionReason = retentionReason;
  const explanation = explainPair({ ...pair, runFinishedAt: '' }, cfg);
  return { ...pair, explanation };
}

/** True when the detailed pair has the same outcomes, scores, and listing as the fast result. */
function agreesWithFast(
  detail: Omit<CandidatePair, 'runFinishedAt'>,
  fast: CompactPairResult,
  listed: boolean,
): boolean {
  const outcomes = decodeOutcomes(fast);
  return (
    detail.signals.length === outcomes.length &&
    detail.signals.every((s, k) => s.outcome === outcomes[k]) &&
    detail.score.similarityTenths === fast.similarityTenths &&
    detail.score.prePenaltyTenths === fast.prePenaltyTenths &&
    detail.score.coverage === fast.coverage &&
    detail.sharedReference === fast.sharedReference &&
    detail.listed === listed
  );
}

interface KeptPair {
  fast: CompactPairResult;
  listed: boolean;
}

/**
 * Every message of one run, in order: progress messages (one per chunk of
 * SCREENING_CHUNK_PAIRS pairs, the last one reporting every pair), then candidates
 * messages with consecutive sequence numbers, then done. Messages are produced lazily so
 * that the worker posts progress while it compares.
 */
export function* screeningMessages(
  start: ScreeningStartMessage,
): Generator<ScreeningWorkerMessage, void, undefined> {
  const { runId, scope, config: cfg, configurationVersion } = start;
  const order = scopeOrder(scope);
  const byId = new Map<RecordId, StoredCase>(start.records.map((c) => [c.recordId, c]));
  const records: ComparableRecord[] = order.map((id) => {
    const stored = byId.get(id);
    if (stored === undefined) throw new TypeError('A Record_ID of the scope has no stored case.');
    return toComparable(stored, cfg);
  });
  const position = new Map<RecordId, number>(order.map((id, i) => [id, i]));
  const decisionKeys = new Set<PairKey>(start.decisionPairKeys);
  const expected = expectedPairCount(scope);
  const storedPairLimit = start.storedPairLimit ?? STORED_PAIR_LIMIT;
  const kept: KeptPair[] = [];
  let evaluated = 0;
  for (const [a, b] of enumeratePairs(scope)) {
    const i = position.get(a);
    const j = position.get(b);
    if (i === undefined || j === undefined) {
      throw new RangeError('An enumerated pair refers to a record that was not sent.');
    }
    const fast = scorePairFast(records, i, j, cfg);
    const { listed } = decideCompactListing(fast, cfg);
    if (listed || decisionKeys.has(makePairKey(a, b))) {
      if (kept.length >= storedPairLimit) {
        yield { kind: 'stopped', runId, reason: 'pair-limit' };
        return;
      }
      kept.push({ fast, listed });
    }
    evaluated += 1;
    if (evaluated % SCREENING_CHUNK_PAIRS === 0) {
      yield { kind: 'progress', runId, evaluated, expected };
    }
  }
  // The last, partial chunk; a run of zero pairs has no chunk.
  if (evaluated % SCREENING_CHUNK_PAIRS !== 0) {
    yield { kind: 'progress', runId, evaluated, expected };
  }
  if (evaluated !== expected) {
    throw new RangeError('The number of compared pairs differs from the expected count.');
  }
  let sequence = 0;
  for (let from = 0; from < kept.length; from += CANDIDATE_MESSAGE_MAX_PAIRS) {
    const pairs: WorkerPair[] = kept.slice(from, from + CANDIDATE_MESSAGE_MAX_PAIRS).map((k) => {
      const lower = records[k.fast.lowerIndex] as ComparableRecord;
      const higher = records[k.fast.higherIndex] as ComparableRecord;
      const detail = buildCandidateDetail(lower, higher, cfg, { runId, configurationVersion });
      if (!agreesWithFast(detail, k.fast, k.listed)) {
        throw new RangeError('The detailed result of a kept pair differs from its fast result.');
      }
      return { ...detail, kind: k.listed ? 'candidate' : 'decision-snapshot' };
    });
    yield { kind: 'candidates', runId, sequence, pairs };
    sequence += 1;
  }
  yield {
    kind: 'done',
    runId,
    evaluated,
    expected,
    keptCount: kept.length,
    messageCount: sequence,
  };
}
