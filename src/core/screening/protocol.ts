// Screening worker message protocol and the main-thread completeness check (task 9.2;
// design 5.10; ADS-2.6, ADS-2.8, ADS-2.10, ADS-20.7).
//
// Pure and deterministic. These are plain data shapes and a pure state machine; nothing
// here reads the clock, generates identifiers, touches storage, or uses the network.
//
// Messages, main thread -> worker: one `start` message with the run identifier (created by
// the main thread's IdGenerator), the scope, exactly the stored cases of the scope, the
// checked Screening_Configuration, its Configuration_Version, and the Pair_Keys that
// already have Decision_Entries (for decision snapshots, design 5.8).
//
// Messages, worker -> main thread (design 5.10, steps 4 and 6):
// - `progress` after each chunk of SCREENING_CHUNK_PAIRS pairs, including the last,
//   partial chunk: { evaluated, expected }. A run with at least one pair therefore always
//   sends a final progress message whose `evaluated` equals `expected`, before any
//   `candidates` message and before `done`. A run with zero pairs sends no progress
//   message (there is no chunk);
// - `candidates` with at most CANDIDATE_MESSAGE_MAX_PAIRS kept pairs, numbered with
//   consecutive sequence numbers starting at 0;
// - `done` with { evaluated, expected, keptCount, messageCount };
// - `stopped` with reason 'cancelled' (after a main-thread `cancel` message, at the next
//   chunk boundary) or 'pair-limit' (more than STORED_PAIR_LIMIT kept pairs; task 14.1).
//   A stopped run is never complete and nothing of it is saved.
// Every message carries the run identifier. A kept pair is rule output: a stored
// Candidate_Pair without `runFinishedAt`, which only the main thread knows.
//
// The run collector (createRunCollector) is the main-thread completeness check of design
// 5.10, step 7. It recomputes the expected pair count itself with expectedPairCount and
// accepts a run only when evaluated === expected === expectedPairCount(scope), the
// evaluated count of `done` equals the last progress count (so a non-empty run without
// its final progress message is refused), the candidates messages arrived with
// consecutive sequence numbers, the number of pairs received equals keptCount, and every
// message and pair belongs to this run and scope. Any difference, including a malformed,
// repeated, missing, or late message, fails the run permanently. Nothing is repaired,
// inferred, or filled in. Receiving `done` is never enough on its own, and no message can
// grant permission to write: the commit is still made only by runWrite with its writer
// and Store_Revision checks.
import { isIdentifier, isRecordId } from '../ids.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type ConfigurationVersion,
  type PairKey,
  type RecordId,
  type ScreeningConfig,
  type ScreeningRunId,
  type ScreeningScope,
  type StoredCandidatePair,
  type StoredCase,
} from '../types.ts';
import { expectedPairCount } from './pairs.ts';

/** Pairs compared between two progress messages (design 5.10, step 3; design 14, E6). */
export const SCREENING_CHUNK_PAIRS = 2000;

/** Largest number of kept pairs in one `candidates` message (design 5.10, step 6; design 14, E6). */
export const CANDIDATE_MESSAGE_MAX_PAIRS = 500;

/**
 * Stored-pair limit per Screening_Run: kept Candidate_Pairs and decision snapshots together
 * (design 5.10, "Bounded memory"; design 14, E2). Unvalidated demonstration default.
 */
export const STORED_PAIR_LIMIT = 5000;

/** A run fails when the worker sends no message for this long (design 5.10; design 14, E7). */
export const SCREENING_STALL_TIMEOUT_MS = 30_000;

/** After "Cancel screening", the worker is terminated if it has not stopped (design 14, E7). */
export const SCREENING_CANCEL_GRACE_MS = 2_000;

/**
 * A kept pair as the worker sends it: a stored Candidate_Pair ('candidate' when listed,
 * 'decision-snapshot' when not listed but its Pair_Key already has Decision_Entries),
 * without `runFinishedAt`, which the main thread adds from the Screening_Run.
 */
export type WorkerPair = Omit<StoredCandidatePair, 'runFinishedAt'>;

export interface ScreeningStartMessage {
  kind: 'start';
  runId: ScreeningRunId;
  scope: ScreeningScope;
  /** Exactly the stored cases of the scope, each once. They are only read. */
  records: StoredCase[];
  config: ScreeningConfig;
  configurationVersion: ConfigurationVersion;
  /** Pair_Keys that already have at least one Decision_Entry. */
  decisionPairKeys: PairKey[];
  /** Kept-pair limit of this run; STORED_PAIR_LIMIT when absent (design 14, E2). */
  storedPairLimit?: number;
}

/** Main thread -> worker: stop at the next chunk boundary (design 5.10, "Cancellation"). */
export interface ScreeningCancelMessage {
  kind: 'cancel';
}

export interface ScreeningProgressMessage {
  kind: 'progress';
  runId: ScreeningRunId;
  evaluated: number;
  expected: number;
}

export interface ScreeningCandidatesMessage {
  kind: 'candidates';
  runId: ScreeningRunId;
  sequence: number;
  pairs: WorkerPair[];
}

export interface ScreeningDoneMessage {
  kind: 'done';
  runId: ScreeningRunId;
  evaluated: number;
  expected: number;
  keptCount: number;
  messageCount: number;
}

/**
 * Worker -> main thread: the worker stopped without finishing, after a cancel message
 * ('cancelled') or because the run would keep more than STORED_PAIR_LIMIT pairs
 * ('pair-limit'). A stopped run is never complete.
 */
export interface ScreeningStoppedMessage {
  kind: 'stopped';
  runId: ScreeningRunId;
  reason: 'cancelled' | 'pair-limit';
}

export type ScreeningWorkerMessage =
  | ScreeningProgressMessage
  | ScreeningCandidatesMessage
  | ScreeningDoneMessage
  | ScreeningStoppedMessage;

/** Why the completeness check refused a run. Never contains Source_Data. */
export type CollectorProblem =
  | 'malformed-message'
  | 'other-run'
  | 'message-after-done'
  | 'progress-inconsistent'
  | 'sequence-gap'
  | 'oversized-message'
  | 'pair-malformed'
  | 'pair-outside-scope'
  | 'pair-repeated'
  | 'pair-provenance'
  | 'pair-kind'
  | 'pair-limit'
  | 'count-mismatch';

export type CollectorState =
  | { status: 'collecting' }
  | { status: 'complete'; pairs: WorkerPair[]; evaluated: number; expected: number }
  | { status: 'stopped'; reason: ScreeningStoppedMessage['reason'] }
  | { status: 'failed'; problem: CollectorProblem };

export interface RunCollector {
  /** Checks one message from the worker and returns the new state. */
  accept(message: unknown): CollectorState;
  state(): CollectorState;
  /** Pairs compared so far, as reported by accepted progress messages. */
  evaluated(): number;
  /** expectedPairCount(scope), computed on the main thread. */
  expected(): number;
}

export interface RunCollectorOptions {
  runId: ScreeningRunId;
  scope: ScreeningScope;
  configurationVersion: ConfigurationVersion;
  decisionPairKeys: readonly PairKey[];
  /** Defaults to STORED_PAIR_LIMIT; more received pairs fail the run with 'pair-limit'. */
  storedPairLimit?: number;
}

const RELATIONSHIPS: readonly string[] = ['Same_Batch', 'Cross_Import', 'Batch_Unknown'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isTenths(value: unknown): boolean {
  return isCount(value) && value <= 1000;
}

/**
 * Creates the main-thread completeness check for one run. The scope is checked here with
 * expectedPairCount, so a scope with a repeated Record_ID is refused before any worker
 * starts.
 */
export function createRunCollector(options: RunCollectorOptions): RunCollector {
  const { runId, scope, configurationVersion } = options;
  if (!isIdentifier('run', runId)) {
    throw new TypeError('The Screening_Run_ID does not have the documented format.');
  }
  const expected = expectedPairCount(scope);
  const storedPairLimit = options.storedPairLimit ?? STORED_PAIR_LIMIT;
  if (!Number.isSafeInteger(storedPairLimit) || storedPairLimit < 1) {
    throw new RangeError('The stored-pair limit must be a positive whole number.');
  }
  const primary = new Set<RecordId>(scope.kind === 'full' ? scope.ids : scope.newIds);
  const secondary = new Set<RecordId>(scope.kind === 'full' ? [] : scope.existingIds);
  const decisionKeys = new Set<PairKey>(options.decisionPairKeys);
  const seen = new Set<PairKey>();
  const pairs: WorkerPair[] = [];
  let current: CollectorState = { status: 'collecting' };
  let lastEvaluated = 0;
  let nextSequence = 0;

  const fail = (problem: CollectorProblem): CollectorState => {
    current = { status: 'failed', problem };
    return current;
  };

  /** Both records in scope, at least one of them from the primary list (design 5.8). */
  const inScope = (a: RecordId, b: RecordId): boolean => {
    const aPrimary = primary.has(a);
    const bPrimary = primary.has(b);
    return (
      (aPrimary || secondary.has(a)) && (bPrimary || secondary.has(b)) && (aPrimary || bPrimary)
    );
  };

  const checkPair = (value: unknown): CollectorProblem | null => {
    if (!isRecord(value)) return 'pair-malformed';
    const { lowerId, higherId, pairKey, kind, listed } = value;
    if (Object.hasOwn(value, 'runFinishedAt')) return 'pair-malformed';
    if (!isRecordId(lowerId) || !isRecordId(higherId) || !(lowerId < higherId)) {
      return 'pair-malformed';
    }
    const key: PairKey = `${lowerId}|${higherId}`;
    if (pairKey !== key) return 'pair-malformed';
    const score = value.score;
    const explanation = value.explanation;
    if (
      !Array.isArray(value.signals) ||
      value.signals.length !== 9 ||
      !isRecord(score) ||
      !isTenths(score.similarityTenths) ||
      !isTenths(score.prePenaltyTenths) ||
      !isCount(score.coverage) ||
      typeof listed !== 'boolean' ||
      typeof value.relationship !== 'string' ||
      !RELATIONSHIPS.includes(value.relationship) ||
      !isRecord(explanation) ||
      explanation.label !== 'Rule output'
    ) {
      return 'pair-malformed';
    }
    if (!inScope(lowerId, higherId)) return 'pair-outside-scope';
    if (seen.has(key)) return 'pair-repeated';
    if (
      value.runId !== runId ||
      value.configurationVersion !== configurationVersion ||
      value.screenerVersion !== SCREENER_VERSION ||
      value.normalizationVersion !== NORMALIZATION_VERSION
    ) {
      return 'pair-provenance';
    }
    // A listed pair is a 'candidate'; an unlisted pair is kept only as a decision snapshot
    // of a Pair_Key that already has Decision_Entries (design 5.8).
    if (kind === 'candidate' && listed) return null;
    if (kind === 'decision-snapshot' && !listed && decisionKeys.has(key)) return null;
    return 'pair-kind';
  };

  const accept = (message: unknown): CollectorState => {
    if (current.status === 'failed') return current;
    if (current.status === 'complete' || current.status === 'stopped') {
      return fail('message-after-done');
    }
    if (!isRecord(message) || typeof message.kind !== 'string') return fail('malformed-message');
    if (message.runId !== runId) return fail('other-run');
    if (message.kind === 'progress') {
      const { evaluated } = message;
      if (!isCount(evaluated) || !isCount(message.expected)) return fail('malformed-message');
      if (message.expected !== expected || evaluated <= lastEvaluated || evaluated > expected) {
        return fail('progress-inconsistent');
      }
      lastEvaluated = evaluated;
      return current;
    }
    if (message.kind === 'candidates') {
      const list: unknown = message.pairs;
      if (!isCount(message.sequence) || !Array.isArray(list)) return fail('malformed-message');
      if (message.sequence !== nextSequence) return fail('sequence-gap');
      if (list.length === 0) return fail('malformed-message');
      if (list.length > CANDIDATE_MESSAGE_MAX_PAIRS) return fail('oversized-message');
      if (pairs.length + list.length > storedPairLimit) return fail('pair-limit');
      for (const item of list as unknown[]) {
        const problem = checkPair(item);
        if (problem !== null) return fail(problem);
        const pair = item as WorkerPair;
        seen.add(pair.pairKey);
        pairs.push(pair);
      }
      nextSequence += 1;
      return current;
    }
    if (message.kind === 'done') {
      const { evaluated, keptCount, messageCount } = message;
      if (
        !isCount(evaluated) ||
        !isCount(message.expected) ||
        !isCount(keptCount) ||
        !isCount(messageCount)
      ) {
        return fail('malformed-message');
      }
      // evaluated === lastEvaluated: the final progress message must have reported every
      // pair before `done` (for a zero-pair run both are 0).
      if (
        evaluated !== message.expected ||
        message.expected !== expected ||
        evaluated !== lastEvaluated ||
        keptCount !== pairs.length ||
        messageCount !== nextSequence
      ) {
        return fail('count-mismatch');
      }
      current = { status: 'complete', pairs: [...pairs], evaluated, expected };
      return current;
    }
    if (message.kind === 'stopped') {
      const { reason } = message;
      if (reason !== 'cancelled' && reason !== 'pair-limit') return fail('malformed-message');
      current = { status: 'stopped', reason };
      return current;
    }
    return fail('malformed-message');
  };

  return Object.freeze({
    accept,
    state: () => current,
    evaluated: () => lastEvaluated,
    expected: () => expected,
  });
}
