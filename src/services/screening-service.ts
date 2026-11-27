// ScreeningService: one Screening_Run per call, computed in the screening Web Worker and
// committed through runWrite (task 9.2; design 5.8, 5.10, 5.11, 5.12, 6, 8.2; ADS-2.1,
// ADS-2.2, ADS-2.6, ADS-2.7, ADS-2.9, ADS-2.10, ADS-6.8, ADS-12.1).
//
// Entry points:
// - startFullScreeningRun(): "Start full screening run" (ADS-2.2), every pair of distinct
//   stored records.
// - screenAfterImport(outcome): the one automatic run after a committed import (ADS-2.1).
//   It runs only for an ImportOutcome of kind 'committed' with WriteKind 'import' and at
//   least one stored case, and at most once per Import_Batch in this tab; it is never
//   retried automatically (design 5.11). Its scope is the batch scope (new records with
//   each other and with every earlier stored record), or full scope when any earlier
//   stored record is not yet screened under the current versions (design 5.11, C15).
//   The import is a separate, already committed operation: a failed screening run never
//   changes it.
//
// Steps of one run:
// 1. Pre-checks, before any marker or worker: this tab is the Writer_Tab; no other run of
//    this service is in progress; the configuration passes validateConfig and its
//    Configuration_Version is computed and verified (verifyScreeningConfigEnvelope); the
//    number of stored records does not exceed the configuration's record limit (ADS-2.7).
//    A refusal stores nothing, not even an operation marker.
// 2. runWrite('screening-run') writes the marker (T1). In preparation, outside every write
//    transaction: the run identifier and start time are taken; stored cases, runs, and
//    Decision_Entries are read; the record limit is checked again; the scope is chosen; the
//    worker is started and its messages are checked by the run collector (protocol.ts).
// 3. The run is accepted only when the collector reports it complete:
//    evaluated === expected === expectedPairCount(scope) (computed here), consecutive
//    sequence numbers, received pairs === keptCount, every pair in scope, once, with this
//    run's identifier and versions. Otherwise preparation fails with 'count-mismatch' (or
//    'worker-error' for a worker error event or a worker that could not start), nothing is
//    stored, and runWrite records the failure in T3.
// 4. The finish time is taken; one Screening_Run, every kept Candidate_Pair and decision
//    snapshot (each with runFinishedAt), and the configuration envelope when its version is
//    not stored yet, are committed together in T2 with the Store_Revision check.
//
// Nothing here changes a stored case, an earlier Screening_Run or Candidate_Pair, or a
// Decision_Entry: every write is a new item added by runWrite. Earlier results stay
// readable while a run is in progress. Scores are unvalidated heuristic rule output, not
// probabilities, and listed pairs are not conclusions that two records describe the same
// case. Stall timeout, cancellation, and the stored-pair limit are task 14.1.
import { canonicalJson } from '../core/canonical-json.ts';
import {
  BUNDLED_SCREENING_CONFIG,
  configurationVersion,
  validateConfig,
} from '../core/config/index.ts';
import {
  createRunCollector,
  unscreenedRecordIds,
  type ScreeningStartMessage,
  type WorkerPair,
} from '../core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type BatchId,
  type Clock,
  type ConfigurationVersion,
  type Hasher,
  type IdGenerator,
  type PairKey,
  type ReadOnlyReason,
  type RecordId,
  type ScreeningConfig,
  type ScreeningRun,
  type ScreeningRunId,
  type ScreeningScope,
  type StoredCandidatePair,
  type WriteResult,
} from '../core/types.ts';
import { listDecisionEntries } from '../storage/review-dispositions.ts';
import { listScreeningRuns } from '../storage/rule-output.ts';
import { PreparationFailed, type RunWrite, type WriterRole } from '../storage/run-write.ts';
import type { PnssfDatabase } from '../storage/schema.ts';
import {
  getScreeningConfig,
  verifyScreeningConfigEnvelope,
  type VerifiedScreeningConfig,
} from '../storage/screening-configs.ts';
import { listStoredCases } from '../storage/source-data.ts';
import { copy } from '../ui/copy.ts';
import type { ImportOutcome } from './import-service.ts';

/** A started screening worker (the real Web Worker in the browser, a stub in tests). */
export interface ScreeningWorkerPort {
  postMessage(message: ScreeningStartMessage): void;
  onMessage(listener: (data: unknown) => void): void;
  /** Called on the worker's `error` or `messageerror` event. */
  onError(listener: () => void): void;
  terminate(): void;
}
export type StartScreeningWorker = () => ScreeningWorkerPort;

export interface ScreeningServiceDependencies {
  /** Read access to the Local_Store; every write goes through runWrite. */
  db: PnssfDatabase;
  /** runWrite created with this tab's WriterCoordinator (design 8.1, 8.2). */
  runWrite: RunWrite;
  /** The same writer role runWrite uses; checked before any marker is written. */
  writer: WriterRole;
  clock: Clock;
  ids: IdGenerator;
  hasher: Hasher;
  startWorker: StartScreeningWorker;
  /** Defaults to the bundled demonstration configuration; checked on every run. */
  config?: unknown;
}

export type ScreeningStatusEvent =
  | { kind: 'started'; runId: ScreeningRunId; scopeKind: ScreeningScope['kind']; expected: number }
  | { kind: 'progress'; runId: ScreeningRunId; evaluated: number; expected: number; text: string }
  | { kind: 'completed'; run: ScreeningRun; text: string }
  | { kind: 'failed'; message: string };

export interface ScreeningRunOptions {
  /** Status updates for the interface; an exception in it never affects the run. */
  onStatus?: (event: ScreeningStatusEvent) => void;
}

type NotCommitted = Exclude<WriteResult<ScreeningRun>, { kind: 'committed' }>;

export type ScreeningOutcome =
  | {
      kind: 'committed';
      run: ScreeningRun;
      candidateCount: number;
      snapshotCount: number;
      configurationStored: boolean;
      revision: number;
      notified: boolean;
    }
  | { kind: 'refused'; reason: 'not-writer'; readOnlyReason: ReadOnlyReason; message: string }
  | { kind: 'refused'; reason: 'already-running'; message: string }
  | {
      kind: 'refused';
      reason: 'invalid-configuration';
      message: string;
      problems: string[];
    }
  | {
      kind: 'refused';
      reason: 'record-limit';
      message: string;
      recordCount: number;
      recordLimit: number;
    }
  /** The worker did not deliver a complete, consistent run; nothing was stored. */
  | { kind: 'incomplete'; message: string; write: NotCommitted }
  /** Stale_Write, storage abort, lost writer role, or another preparation failure. */
  | { kind: 'not-saved'; message: string; write: NotCommitted };

export type AutomaticScreeningOutcome =
  | ScreeningOutcome
  | {
      kind: 'not-started';
      reason: 'import-not-committed' | 'no-stored-cases' | 'already-started';
      message: string;
    };

export interface ScreeningService {
  startFullScreeningRun(options?: ScreeningRunOptions): Promise<ScreeningOutcome>;
  screenAfterImport(
    outcome: ImportOutcome,
    options?: ScreeningRunOptions,
  ): Promise<AutomaticScreeningOutcome>;
  /** True while a run of this service is between its pre-checks and its result. */
  isRunning(): boolean;
}

type Request =
  { kind: 'full' } | { kind: 'after-import'; batchId: BatchId; newIds: readonly RecordId[] };

type WorkerEnd = 'complete' | 'count-mismatch' | 'worker-error';

/** 124750 -> "124,750"; whole numbers only. */
export function formatCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function screeningProgressText(evaluated: number, expected: number): string {
  return copy.screeningProgress
    .replace('{evaluated}', formatCount(evaluated))
    .replace('{expected}', formatCount(expected));
}

export function recordLimitText(limit: number, count: number): string {
  return copy.screeningRecordLimit
    .replace('{limit}', formatCount(limit))
    .replace('{count}', formatCount(count));
}

/** Null only when the tab is confirmed as the Writer_Tab; fails closed like runWrite. */
function writerRefusal(writer: WriterRole): ReadOnlyReason | null {
  try {
    if (writer.role() === 'writer' && writer.readOnlyReason() === null) return null;
    return writer.readOnlyReason() ?? 'lock-request-failed';
  } catch {
    return 'lock-request-failed';
  }
}

function emit(options: ScreeningRunOptions | undefined, event: ScreeningStatusEvent): void {
  try {
    options?.onStatus?.(event);
  } catch {
    // A status listener never changes the run.
  }
}

/** Creates the ScreeningService for one tab. */
export function createScreeningService(deps: ScreeningServiceDependencies): ScreeningService {
  let running = false;
  const automaticBatches = new Set<BatchId>();

  /** Starts the worker, sends the start message, and checks every message it returns. */
  function runWorker(
    start: ScreeningStartMessage,
    collector: ReturnType<typeof createRunCollector>,
    options: ScreeningRunOptions | undefined,
  ): Promise<WorkerEnd> {
    return new Promise<WorkerEnd>((resolve) => {
      let port: ScreeningWorkerPort | undefined;
      let settled = false;
      let shown = 0;
      const finish = (end: WorkerEnd): void => {
        if (settled) return;
        settled = true;
        try {
          port?.terminate();
        } catch {
          // The worker has already ended.
        }
        resolve(end);
      };
      try {
        port = deps.startWorker();
        port.onMessage((data) => {
          if (settled) return;
          const state = collector.accept(data);
          if (state.status === 'failed') {
            finish('count-mismatch');
            return;
          }
          if (collector.evaluated() > shown) {
            shown = collector.evaluated();
            emit(options, {
              kind: 'progress',
              runId: start.runId,
              evaluated: shown,
              expected: collector.expected(),
              text: screeningProgressText(shown, collector.expected()),
            });
          }
          if (state.status === 'complete') finish('complete');
        });
        port.onError(() => finish('worker-error'));
        port.postMessage(start);
      } catch {
        finish('worker-error');
      }
    });
  }

  async function run(request: Request, options?: ScreeningRunOptions): Promise<ScreeningOutcome> {
    const readOnly = writerRefusal(deps.writer);
    if (readOnly !== null) {
      return {
        kind: 'refused',
        reason: 'not-writer',
        readOnlyReason: readOnly,
        message: copy.readOnlyExplanation,
      };
    }
    if (running) {
      return { kind: 'refused', reason: 'already-running', message: copy.screeningAlreadyRunning };
    }
    running = true;
    // The one automatic run of an import counts as started once it passes these checks.
    if (request.kind === 'after-import') automaticBatches.add(request.batchId);
    try {
      return await runChecked(request, options);
    } finally {
      running = false;
    }
  }

  async function runChecked(
    request: Request,
    options: ScreeningRunOptions | undefined,
  ): Promise<ScreeningOutcome> {
    // Configuration: strict validation, then version computed and verified before any
    // write transaction (design 6; task 8.1 decision Q7).
    const checked = validateConfig(deps.config ?? BUNDLED_SCREENING_CONFIG);
    if (!checked.ok) {
      return {
        kind: 'refused',
        reason: 'invalid-configuration',
        message: copy.screeningConfigurationUnavailable,
        problems: checked.problems,
      };
    }
    let envelope: VerifiedScreeningConfig;
    try {
      const version = await configurationVersion(checked.config, deps.hasher);
      const verified = await verifyScreeningConfigEnvelope(
        { configurationVersion: version, config: checked.config },
        deps.hasher,
      );
      if (!verified.ok) {
        return {
          kind: 'refused',
          reason: 'invalid-configuration',
          message: copy.screeningConfigurationUnavailable,
          problems: verified.problems,
        };
      }
      envelope = verified.envelope;
    } catch {
      return {
        kind: 'refused',
        reason: 'invalid-configuration',
        message: copy.screeningConfigurationUnavailable,
        problems: [],
      };
    }
    const cfg: ScreeningConfig = envelope.config;
    const version: ConfigurationVersion = envelope.configurationVersion;

    // Record limit (ADS-2.7), before any marker or worker.
    const recordCount = await deps.db.count('cases');
    if (recordCount > cfg.recordLimit) {
      return {
        kind: 'refused',
        reason: 'record-limit',
        message: recordLimitText(cfg.recordLimit, recordCount),
        recordCount,
        recordLimit: cfg.recordLimit,
      };
    }

    const counts = { candidates: 0, snapshots: 0, configurationStored: false };
    const write = await deps.runWrite<ScreeningRun>('screening-run', async () => {
      const runId: ScreeningRunId = deps.ids.next('run');
      const startedAt = deps.clock.nowUtc();
      const cases = await listStoredCases(deps.db);
      if (cases.length > cfg.recordLimit) throw new PreparationFailed('unknown');
      const allIds = cases.map((c) => c.recordId);
      let scope: ScreeningScope = { kind: 'full', ids: allIds };
      if (request.kind === 'after-import') {
        const stored = new Set<RecordId>(allIds);
        const isNew = new Set<RecordId>(request.newIds);
        if (!request.newIds.every((id) => stored.has(id))) throw new PreparationFailed('unknown');
        const existingIds = allIds.filter((id) => !isNew.has(id));
        const runs = await listScreeningRuns(deps.db);
        const unscreened = unscreenedRecordIds(existingIds, runs, {
          configurationVersion: version,
          screenerVersion: SCREENER_VERSION,
          normalizationVersion: NORMALIZATION_VERSION,
        });
        if (unscreened.length === 0) {
          scope = { kind: 'batch', newIds: [...request.newIds], existingIds };
        }
      }
      const entries = await listDecisionEntries(deps.db);
      const decisionPairKeys: PairKey[] = [...new Set(entries.map((e) => e.pairKey))];
      const storedConfig = await getScreeningConfig(deps.db, version);
      if (storedConfig !== undefined && canonicalJson(storedConfig.config) !== canonicalJson(cfg)) {
        throw new PreparationFailed('unknown');
      }
      const collector = createRunCollector({
        runId,
        scope,
        configurationVersion: version,
        decisionPairKeys,
      });
      const scopeIds = new Set<RecordId>(
        scope.kind === 'full' ? scope.ids : [...scope.newIds, ...scope.existingIds],
      );
      const start: ScreeningStartMessage = {
        kind: 'start',
        runId,
        scope,
        records: cases.filter((c) => scopeIds.has(c.recordId)),
        config: cfg,
        configurationVersion: version,
        decisionPairKeys,
      };
      emit(options, {
        kind: 'started',
        runId,
        scopeKind: scope.kind,
        expected: collector.expected(),
      });
      const end = await runWorker(start, collector, options);
      const state = collector.state();
      if (end === 'worker-error') throw new PreparationFailed('worker-error');
      if (end !== 'complete' || state.status !== 'complete') {
        throw new PreparationFailed('count-mismatch');
      }
      const finishedAt = deps.clock.nowUtc();
      const pairs: StoredCandidatePair[] = state.pairs.map((p: WorkerPair) => ({
        ...p,
        runFinishedAt: finishedAt,
      }));
      counts.candidates = pairs.filter((p) => p.kind === 'candidate').length;
      counts.snapshots = pairs.length - counts.candidates;
      const runRecord: ScreeningRun = {
        screeningRunId: runId,
        scopeKind: scope.kind,
        recordIdsScreened: [...scopeIds],
        pairsCompared: state.evaluated,
        expectedPairs: collector.expected(),
        candidateCount: counts.candidates,
        startedAt,
        finishedAt,
        configurationVersion: version,
        screenerVersion: SCREENER_VERSION,
        normalizationVersion: NORMALIZATION_VERSION,
      };
      if (scope.kind === 'batch' && request.kind === 'after-import') {
        runRecord.batchId = request.batchId;
        runRecord.newRecordIds = [...scope.newIds];
      }
      if (runRecord.pairsCompared !== runRecord.expectedPairs) {
        throw new PreparationFailed('count-mismatch');
      }
      counts.configurationStored = storedConfig === undefined;
      const adds: {
        store: 'screeningRuns' | 'candidatePairs' | 'screeningConfigs';
        items: unknown[];
      }[] = [{ store: 'screeningRuns', items: [runRecord] }];
      if (pairs.length > 0) adds.push({ store: 'candidatePairs', items: pairs });
      if (counts.configurationStored) adds.push({ store: 'screeningConfigs', items: [envelope] });
      return { kind: 'screening-run', adds, result: runRecord };
    });

    if (write.kind === 'committed') {
      emit(options, { kind: 'completed', run: write.result, text: copy.screeningCompleted });
      return {
        kind: 'committed',
        run: write.result,
        candidateCount: counts.candidates,
        snapshotCount: counts.snapshots,
        configurationStored: counts.configurationStored,
        revision: write.revision,
        notified: write.notified,
      };
    }
    const incomplete =
      write.kind === 'preparation-failed' &&
      (write.failureCause === 'count-mismatch' || write.failureCause === 'worker-error');
    const message = incomplete
      ? copy.screeningIncomplete
      : write.kind === 'not-writer'
        ? copy.readOnlyExplanation
        : write.message;
    emit(options, { kind: 'failed', message });
    return incomplete
      ? { kind: 'incomplete', message, write }
      : { kind: 'not-saved', message, write };
  }

  async function screenAfterImport(
    outcome: ImportOutcome,
    options?: ScreeningRunOptions,
  ): Promise<AutomaticScreeningOutcome> {
    if (outcome.kind !== 'committed') {
      return {
        kind: 'not-started',
        reason: 'import-not-committed',
        message: copy.screeningNotStartedImportNotSaved,
      };
    }
    if (
      outcome.writeKind !== 'import' ||
      outcome.batchId === null ||
      outcome.recordIds.length === 0
    ) {
      return {
        kind: 'not-started',
        reason: 'no-stored-cases',
        message: copy.screeningNotStartedNoCases,
      };
    }
    if (automaticBatches.has(outcome.batchId)) {
      return {
        kind: 'not-started',
        reason: 'already-started',
        message: copy.screeningAlreadyStartedForImport,
      };
    }
    return run(
      { kind: 'after-import', batchId: outcome.batchId, newIds: [...outcome.recordIds] },
      options,
    );
  }

  return Object.freeze({
    startFullScreeningRun: (options?: ScreeningRunOptions) => run({ kind: 'full' }, options),
    screenAfterImport,
    isRunning: () => running,
  });
}
