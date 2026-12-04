// runWrite: the single commit path of every Write_Operation (design 8.2; task 8.2).
//
// Every Write_Operation runs in three IndexedDB transactions:
// - T1 (stores 'meta' and 'operations'): reads the Store_Revision as the start revision
//   and adds an operation marker with status 'started'. It stores no data and does not
//   change the Store_Revision.
// - prepare(ctx): everything that is not an IndexedDB request (screening, validation,
//   parsing, hashing, worker messages, identifiers, timestamps) happens here, outside
//   any write transaction. runWrite itself also reads the clock only outside T2.
// - T2 (the operation's data stores plus 'meta' and 'operations', "strict" durability
//   hint): re-reads the Store_Revision and aborts if it differs from the start revision
//   (Stale_Write); otherwise adds every prepared item with the add-only repository
//   functions (never put over an existing key, never delete), sets the marker to
//   'committed', and sets the Store_Revision to start revision + 1. All of this commits
//   together or not at all. Success is reported only after the transaction itself has
//   completed, not when individual requests succeeded.
// - T3 (store 'operations' only): after a failure, cancellation, or abort, records the
//   failure on the marker if it is still 'started'. It never touches another store and
//   never changes the Store_Revision. If T3 fails, the marker stays 'started' and is
//   later shown as an interrupted operation (task 18.2); nothing of the operation exists.
//
// Writer role. runWrite refuses to start unless the injected WriterRole reports this tab
// as the Writer_Tab with no read-only reason; anything else, including an exception,
// fails closed. The role is checked twice: before T1, and again after preparation
// immediately before T2. If the second check fails, T2 is never opened, nothing of the
// operation is stored, and T3 records the marker as 'failed' (cause 'unknown'); the result
// is 'not-writer' with failureRecorded. These checks do not replace the exclusive Web Lock
// that the WriterCoordinator (task 8.3) must hold for the whole life of the Writer_Tab;
// they only make runWrite refuse when that role is no longer confirmed.
//
// Replacement (WriteKind 'backup-replace', the owner-authorised recovery operation; see
// docs/restore-replace.md). It is the only write that removes stored items, and it does so
// only inside T2: the same single transaction first empties the ten backed-up data stores
// and then adds every item of a verified Backup_File, sets the marker to 'committed', and
// increments the Store_Revision. IndexedDB commits all of these requests together or none
// of them, so an abort at any point (a refused item, a quota error, a closed tab, a stale
// revision) leaves the earlier data exactly as it was; there is never an emptied or partly
// replaced Local_Store. It requires the caller's expected Store_Revision (the revision of the
// data the user saw in the preview) and at least one import batch and one case, so it can
// never be used to empty the Local_Store. The operations store (markers), meta, and the
// reserved stores are never emptied; earlier markers stay, and the committed replacement
// marker records that a replacement happened and when.
//
// Notification. onCommitted is called only after T2 has completed. An exception in it
// never changes the committed result and never starts T3; the result then has
// notified: false. The cross-tab commit notification is task 18.1.
//
// Limits. The "strict" durability hint may be ignored by a browser; the application cannot
// control when committed data reaches the device's physical storage (design 8.2). The
// operations store is not tamper-proof and is not an audit trail.
import type {
  Clock,
  DecisionEntry,
  Finding,
  IdGenerator,
  ImportBatch,
  ImportReport,
  IsoUtc,
  PreparationFailureCause,
  PreparedWrite,
  ReadOnlyReason,
  ReviewerComment,
  ScreeningRun,
  StoreName,
  StoredCandidatePair,
  StoredCase,
  TabRole,
  ValidationRun,
  WriteContext,
  WriteKind,
  WriteResult,
} from '../core/types.ts';
import { copy } from '../ui/copy.ts';
import { addOperationMarker, updateOperationStatus } from './operations.ts';
import type { OperationMarker } from './records.ts';
import { appendDecision } from './review-dispositions.ts';
import { addReviewerComment } from './reviewer-comments.ts';
import {
  addCandidatePair,
  addFinding,
  addImportReport,
  addScreeningRun,
  addValidationRun,
} from './rule-output.ts';
import type { PnssfDatabase, PnssfStoreName, PnssfWriteTransaction } from './schema.ts';
import { addScreeningConfig, type VerifiedScreeningConfig } from './screening-configs.ts';
import { addImportBatch, addStoredCase } from './source-data.ts';
/** The part of the WriterCoordinator (design 8.1, task 8.3) that runWrite needs. */
export interface WriterRole {
  role(): TabRole;
  readOnlyReason(): ReadOnlyReason | null;
}
export interface RunWriteDependencies {
  db: PnssfDatabase;
  writer: WriterRole;
  clock: Clock;
  ids: IdGenerator;
  /** Identifier of this tab's session, recorded on every marker. */
  tabSession: string;
  /** Called once after a T2 transaction has completed (task 18.1 posts it to other tabs). */
  onCommitted?: (revision: number, kind: WriteKind) => void;
}
/**
 * Optional contract of one write (task 22.2). xpectedStartRevision is the Store_Revision that
 * the caller's own earlier read (for example a Restore_Preview) was based on. When it is given,
 * the write is a Stale_Write unless the Store_Revision read in T1 equals it, and T2 checks the
 * current Store_Revision against it again inside the transaction that writes the data. Without
 * it, runWrite behaves exactly as before.
 */
export interface WriteOptions {
  expectedStartRevision?: number;
}
export type RunWrite = <T>(
  kind: WriteKind,
  prepare: (ctx: WriteContext) => Promise<PreparedWrite<T>>,
  options?: WriteOptions,
) => Promise<WriteResult<T>>;
/** Stores that a Write_Operation may add items to. meta, operations, and the reserved stores are never among them. */
type DataStore = Exclude<StoreName, 'meta' | 'operations' | 'aiSuggestions' | 'humanDecisions'>;
/**
 * Data stores each Write_Operation kind may add items to (design 8.2 table). T2 opens the
 * stores that receive items plus 'meta' and 'operations'. The reserved aiSuggestions and
 * humanDecisions stores are writable by no kind.
 */
export const COMMIT_STORE_SCOPES: Readonly<Record<WriteKind, readonly DataStore[]>> = Object.freeze(
  {
    import: Object.freeze([
      'batches',
      'cases',
      'validationRuns',
      'findings',
      'importReports',
    ] as const),
    'import-report': Object.freeze(['importReports'] as const),
    'validation-run': Object.freeze(['validationRuns', 'findings'] as const),
    'screening-run': Object.freeze([
      'screeningRuns',
      'candidatePairs',
      'screeningConfigs',
    ] as const),
    'review-disposition': Object.freeze(['decisionEntries'] as const),
    'reviewer-comment': Object.freeze(['reviewerComments'] as const),
    'backup-restore': Object.freeze([
      'batches',
      'cases',
      'importReports',
      'validationRuns',
      'findings',
      'reviewerComments',
      'screeningConfigs',
      'screeningRuns',
      'candidatePairs',
      'decisionEntries',
    ] as const),
    // The same ten stores: all are emptied and refilled in one T2 (owner-authorised recovery).
    'backup-replace': Object.freeze([
      'batches',
      'cases',
      'importReports',
      'validationRuns',
      'findings',
      'reviewerComments',
      'screeningConfigs',
      'screeningRuns',
      'candidatePairs',
      'decisionEntries',
    ] as const),
  },
);
/**
 * The add-only repository function of each data store. Their own checks stay in force,
 * for example that a configuration envelope was verified by verifyScreeningConfigEnvelope.
 */
const ADDERS: Readonly<
  Record<DataStore, (tx: PnssfWriteTransaction, item: unknown) => Promise<void>>
> = {
  batches: (tx, item) => addImportBatch(tx, item as ImportBatch),
  cases: (tx, item) => addStoredCase(tx, item as StoredCase),
  importReports: (tx, item) => addImportReport(tx, item as ImportReport),
  validationRuns: (tx, item) => addValidationRun(tx, item as ValidationRun),
  findings: (tx, item) => addFinding(tx, item as Finding),
  reviewerComments: (tx, item) => addReviewerComment(tx, item as ReviewerComment),
  screeningConfigs: (tx, item) => addScreeningConfig(tx, item as VerifiedScreeningConfig),
  screeningRuns: (tx, item) => addScreeningRun(tx, item as ScreeningRun),
  candidatePairs: (tx, item) => addCandidatePair(tx, item as StoredCandidatePair),
  decisionEntries: (tx, item) => appendDecision(tx, item as DecisionEntry),
};
/** Thrown by `prepare` to cancel the operation; the marker is then recorded as 'cancelled'. */
export class PreparationCancelled extends Error {
  constructor() {
    super('The operation was cancelled before it was saved.');
    this.name = 'PreparationCancelled';
  }
}
/** Thrown by `prepare` to report a documented failure cause (for example 'worker-error'). */
export class PreparationFailed extends Error {
  readonly failureCause: PreparationFailureCause;
  constructor(failureCause: PreparationFailureCause) {
    super('The operation could not be prepared.');
    this.name = 'PreparationFailed';
    this.failureCause = failureCause;
  }
}
const PREPARATION_CAUSES: readonly string[] = [
  'worker-error',
  'stall',
  'count-mismatch',
  'pair-limit',
  'unknown',
];
const READ_ONLY_REASONS: readonly string[] = [
  'no-web-locks',
  'lock-held-elsewhere',
  'lock-request-failed',
  'no-indexeddb',
  'newer-version-opened',
];
type AbortCause = 'quota' | 'constraint' | 'unknown';
type CheckedAdd = { store: DataStore; items: readonly unknown[] };
type Settled = { ok: true } | { ok: false; error: unknown };
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function errorName(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('name' in error)) return undefined;
  const name: unknown = error.name;
  return typeof name === 'string' ? name : undefined;
}
/** Classifies by error name only; no message text or stored value is read or kept. */
function classify(errors: readonly unknown[]): AbortCause {
  const names = errors.map(errorName);
  if (names.includes('QuotaExceededError')) return 'quota';
  if (names.includes('ConstraintError')) return 'constraint';
  return 'unknown';
}
function abortMessage(cause: AbortCause): string {
  if (cause === 'quota') return copy.writeQuotaNotice;
  if (cause === 'constraint') return copy.writeConstraintNotice;
  return copy.writeFailedNotice;
}
/** Returns null only when the tab is confirmed as the Writer_Tab; fails closed otherwise. */
function writerRefusal(writer: WriterRole): ReadOnlyReason | null {
  let role: unknown;
  let reason: unknown;
  try {
    role = writer.role();
    reason = writer.readOnlyReason();
  } catch {
    return 'lock-request-failed';
  }
  if (role === 'writer' && reason === null) return null;
  return typeof reason === 'string' && READ_ONLY_REASONS.includes(reason)
    ? (reason as ReadOnlyReason)
    : 'lock-request-failed';
}
function abortQuietly(tx: PnssfWriteTransaction): void {
  try {
    tx.abort();
  } catch {
    // The transaction has already aborted or finished; its outcome is read from tx.done.
  }
}
/** The caller's expected Store_Revision, undefined when none was given, 'invalid' when malformed. */
function readExpectedRevision(options: unknown): number | undefined | 'invalid' {
  if (options === undefined) return undefined;
  if (typeof options !== 'object' || options === null) return 'invalid';
  const value: unknown = (options as { expectedStartRevision?: unknown }).expectedStartRevision;
  if (value === undefined) return undefined;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 'invalid';
}
/** Opens a read-write transaction and its settled outcome. The only transaction opener of src/storage. */
function openReadWrite(
  db: PnssfDatabase,
  stores: PnssfStoreName[],
  durability: 'strict' | 'default',
): { tx: PnssfWriteTransaction; outcome: Promise<Settled> } {
  const tx = db.transaction(stores, 'readwrite', { durability });
  const outcome = tx.done.then(
    (): Settled => ({ ok: true }),
    (error: unknown): Settled => ({ ok: false, error: tx.error ?? error }),
  );
  return { tx, outcome };
}
/**
 * Checks the prepared operation before T2: same kind as runWrite was called with, every
 * named store authorised for that kind, every item an object, and at least one item.
 * Items are passed to the repositories unchanged.
 */
function checkPrepared(kind: WriteKind, prepared: unknown): CheckedAdd[] | null {
  if (!isRecord(prepared) || prepared.kind !== kind || !Array.isArray(prepared.adds)) return null;
  const allowed: readonly string[] = COMMIT_STORE_SCOPES[kind];
  const checked: CheckedAdd[] = [];
  let total = 0;
  for (const entry of prepared.adds as unknown[]) {
    if (!isRecord(entry) || typeof entry.store !== 'string' || !allowed.includes(entry.store)) {
      return null;
    }
    const items: unknown = entry.items;
    if (!Array.isArray(items)) return null;
    for (const item of items as unknown[]) {
      if (typeof item !== 'object' || item === null) return null;
    }
    checked.push({ store: entry.store as DataStore, items: [...(items as unknown[])] });
    total += items.length;
  }
  if (kind === 'backup-replace') {
    // A replacement must store a dataset: at least one import batch and one case. It can
    // therefore never leave the Local_Store empty (no "Delete all", ADS-15.19).
    const count = (store: DataStore): number =>
      checked.filter((c) => c.store === store).reduce((n, c) => n + c.items.length, 0);
    if (count('batches') === 0 || count('cases') === 0) return null;
  }
  return total > 0 ? checked : null;
}
/**
 * Replacement only: empties one data store inside the caller's T2 transaction. Called by runT2
 * only for WriteKind 'backup-replace', in the same turn as the adds that refill the store, so
 * the emptying commits only together with the complete new dataset.
 */
function emptyStoreInTransaction(tx: PnssfWriteTransaction, store: DataStore): Promise<void> {
  return tx.objectStore(store as 'cases').clear();
}
async function putRevision(tx: PnssfWriteTransaction, value: number): Promise<void> {
  await tx.objectStore('meta').put({ key: 'storeRevision', value });
}
type T1Outcome = { ok: true; startRevision: number } | { ok: false; cause: AbortCause };
async function runT1(db: PnssfDatabase, marker: OperationMarker): Promise<T1Outcome> {
  let opened: ReturnType<typeof openReadWrite>;
  try {
    opened = openReadWrite(db, ['meta', 'operations'], 'default');
  } catch (error) {
    return { ok: false, cause: classify([error]) };
  }
  const { tx, outcome } = opened;
  const failures: unknown[] = [];
  let startRevision: number | undefined;
  try {
    const revision = await tx.objectStore('meta').get('storeRevision');
    const value: unknown = revision?.value;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new Error('The stored revision could not be read.');
    }
    startRevision = value;
    await addOperationMarker(tx, marker);
  } catch (error) {
    failures.push(error);
    abortQuietly(tx);
  }
  const settled = await outcome;
  if (settled.ok && failures.length === 0 && startRevision !== undefined) {
    return { ok: true, startRevision };
  }
  return { ok: false, cause: classify(settled.ok ? failures : [settled.error, ...failures]) };
}
type T2Outcome =
  | { kind: 'committed' }
  | { kind: 'stale'; foundRevision: number }
  | { kind: 'aborted'; cause: AbortCause };
// No await in this function other than IndexedDB requests and the transaction outcome:
// no clock, hashing, timers, network, or worker work happens while T2 is open.
async function runT2(
  db: PnssfDatabase,
  operationId: string,
  startRevision: number,
  expectedRevision: number | undefined,
  endedAt: IsoUtc,
  adds: readonly CheckedAdd[],
  replace: boolean,
): Promise<T2Outcome> {
  const emptied: readonly DataStore[] = replace ? COMMIT_STORE_SCOPES['backup-replace'] : [];
  const stores = [
    ...new Set<PnssfStoreName>(['meta', 'operations', ...emptied, ...adds.map((a) => a.store)]),
  ];
  let opened: ReturnType<typeof openReadWrite>;
  try {
    opened = openReadWrite(db, stores, 'strict');
  } catch (error) {
    return { kind: 'aborted', cause: classify([error]) };
  }
  const { tx, outcome } = opened;
  const failures: unknown[] = [];
  let foundRevision: number | undefined;
  const guard = (request: Promise<void>): Promise<void> =>
    request.catch((error: unknown) => {
      failures.push(error);
      abortQuietly(tx);
    });
  try {
    const revision = await tx.objectStore('meta').get('storeRevision');
    const current: unknown = revision?.value;
    if (
      current !== startRevision ||
      (expectedRevision !== undefined && current !== expectedRevision)
    ) {
      foundRevision = typeof current === 'number' ? current : Number.NaN;
      abortQuietly(tx);
    } else {
      // Every request is issued in this one turn while the transaction is active, so a
      // refused item aborts the transaction before any of the issued requests can commit.
      const pending: Promise<void>[] = [];
      // Replacement: requests on one store run in the order they are issued, so each store is
      // emptied before its new items are added, all inside this one transaction.
      for (const store of emptied) pending.push(guard(emptyStoreInTransaction(tx, store)));
      for (const { store, items } of adds) {
        for (const item of items) pending.push(guard(ADDERS[store](tx, item)));
      }
      pending.push(guard(updateOperationStatus(tx, operationId, { status: 'committed', endedAt })));
      pending.push(guard(putRevision(tx, startRevision + 1)));
      await Promise.all(pending);
    }
  } catch (error) {
    failures.push(error);
    abortQuietly(tx);
  }
  const settled = await outcome;
  if (foundRevision !== undefined) return { kind: 'stale', foundRevision };
  // A completed transaction means every issued request succeeded; only then is the
  // operation committed. Any failure above aborts the transaction first.
  if (settled.ok && failures.length === 0) return { kind: 'committed' };
  return { kind: 'aborted', cause: classify(settled.ok ? failures : [settled.error, ...failures]) };
}
/** T3: records a failure or cancellation on a marker that is still 'started'. Returns whether it was recorded. */
async function runT3(
  deps: RunWriteDependencies,
  operationId: string,
  status: 'failed' | 'cancelled',
  failureCause: 'stale' | 'quota' | 'constraint' | 'cancelled' | PreparationFailureCause,
): Promise<boolean> {
  let endedAt: IsoUtc;
  let opened: ReturnType<typeof openReadWrite>;
  try {
    endedAt = deps.clock.nowUtc();
    opened = openReadWrite(deps.db, ['operations'], 'default');
  } catch {
    return false;
  }
  const { tx, outcome } = opened;
  let refused = false;
  try {
    await updateOperationStatus(
      tx,
      operationId,
      status === 'failed'
        ? { status: 'failed', endedAt, failureCause }
        : { status: 'cancelled', endedAt, failureCause },
    );
  } catch {
    refused = true;
    abortQuietly(tx);
  }
  const settled = await outcome;
  return settled.ok && !refused;
}
/**
 * Creates runWrite (design 8.2) for one connection, writer role, clock, identifier
 * generator, and tab session.
 */
export function createRunWrite(deps: RunWriteDependencies): RunWrite {
  return async function runWrite<T>(
    kind: WriteKind,
    prepare: (ctx: WriteContext) => Promise<PreparedWrite<T>>,
    options?: WriteOptions,
  ): Promise<WriteResult<T>> {
    const refusal = writerRefusal(deps.writer);
    if (refusal !== null) return { kind: 'not-writer', reason: refusal };
    const expectedRevision = readExpectedRevision(options);
    if (
      expectedRevision === 'invalid' ||
      (kind === 'backup-replace' && expectedRevision === undefined)
    ) {
      // A malformed expectation cannot be honoured, and a replacement without one is never
      // allowed (it must replace exactly the data the user saw), so nothing is started or stored.
      return {
        kind: 'aborted',
        cause: 'unknown',
        message: copy.writeFailedNotice,
        failureRecorded: false,
      };
    }
    let marker: OperationMarker;
    try {
      marker = {
        operationId: deps.ids.next('op'),
        kind,
        status: 'started',
        startedAt: deps.clock.nowUtc(),
        tabSession: deps.tabSession,
      };
    } catch {
      return {
        kind: 'aborted',
        cause: 'unknown',
        message: copy.writeFailedNotice,
        failureRecorded: false,
      };
    }
    const { operationId } = marker;
    const first = await runT1(deps.db, marker);
    if (!first.ok) {
      // T1 did not complete, so no marker exists and nothing was stored.
      return {
        kind: 'aborted',
        cause: first.cause,
        message: abortMessage(first.cause),
        failureRecorded: false,
      };
    }
    const { startRevision } = first;
    if (expectedRevision !== undefined && expectedRevision !== startRevision) {
      // The stored data changed after the caller's own read: nothing is prepared or stored.
      const failureRecorded = await runT3(deps, operationId, 'failed', 'stale');
      return {
        kind: 'stale',
        expectedRevision,
        foundRevision: startRevision,
        message: copy.writeStaleNotice,
        failureRecorded,
      };
    }
    const ctx: WriteContext = Object.freeze({ startRevision, operationId });
    let prepared: unknown;
    try {
      prepared = await prepare(ctx);
    } catch (error) {
      if (error instanceof PreparationCancelled) {
        const failureRecorded = await runT3(deps, operationId, 'cancelled', 'cancelled');
        return { kind: 'cancelled', message: copy.writeCancelledNotice, failureRecorded };
      }
      const failureCause: PreparationFailureCause =
        error instanceof PreparationFailed && PREPARATION_CAUSES.includes(error.failureCause)
          ? error.failureCause
          : 'unknown';
      const failureRecorded = await runT3(deps, operationId, 'failed', failureCause);
      return {
        kind: 'preparation-failed',
        failureCause,
        message: copy.writeFailedNotice,
        failureRecorded,
      };
    }
    const adds = checkPrepared(kind, prepared);
    let endedAt: IsoUtc | undefined;
    try {
      endedAt = adds === null ? undefined : deps.clock.nowUtc();
    } catch {
      endedAt = undefined;
    }
    if (adds === null || endedAt === undefined) {
      const failureRecorded = await runT3(deps, operationId, 'failed', 'unknown');
      return {
        kind: 'preparation-failed',
        failureCause: 'unknown',
        message: copy.writeFailedNotice,
        failureRecorded,
      };
    }
    // Second, fail-closed writer check, immediately before T2 (no await in between).
    const lostRole = writerRefusal(deps.writer);
    if (lostRole !== null) {
      const failureRecorded = await runT3(deps, operationId, 'failed', 'unknown');
      return { kind: 'not-writer', reason: lostRole, failureRecorded };
    }
    const second = await runT2(
      deps.db,
      operationId,
      startRevision,
      expectedRevision,
      endedAt,
      adds,
      kind === 'backup-replace',
    );
    if (second.kind === 'committed') {
      const revision = startRevision + 1;
      let notified = false;
      if (deps.onCommitted !== undefined) {
        try {
          deps.onCommitted(revision, kind);
          notified = true;
        } catch {
          notified = false;
        }
      }
      return {
        kind: 'committed',
        revision,
        result: (prepared as PreparedWrite<T>).result,
        notified,
      };
    }
    if (second.kind === 'stale') {
      const failureRecorded = await runT3(deps, operationId, 'failed', 'stale');
      return {
        kind: 'stale',
        expectedRevision: expectedRevision ?? startRevision,
        foundRevision: second.foundRevision,
        message: copy.writeStaleNotice,
        failureRecorded,
      };
    }
    const failureRecorded = await runT3(deps, operationId, 'failed', second.cause);
    return {
      kind: 'aborted',
      cause: second.cause,
      message: abortMessage(second.cause),
      failureRecorded,
    };
  };
}

/** Result of acknowledging an interrupted operation (design 8.3; ADS-20.12, ADS-20.13). */
export type AcknowledgeOutcome =
  | { kind: 'acknowledged' }
  | { kind: 'already-acknowledged' }
  | { kind: 'not-writer'; reason: ReadOnlyReason }
  | { kind: 'refused' };

export interface AcknowledgeDependencies {
  openDatabase: () => Promise<PnssfDatabase>;
  writer: WriterRole;
}

/**
 * Creates the acknowledgement of an interrupted operation (design 8.3). It is a T3-type
 * transaction on the operations store only: it changes the status of one marker that is
 * still 'started' to 'acknowledged'. It never changes case data, decisions, screening
 * results, the Store_Revision, or any other marker. Only the confirmed Writer_Tab may
 * acknowledge; a repeated acknowledgement changes nothing.
 */
export function createAcknowledgeInterruptedOperation(
  deps: AcknowledgeDependencies,
): (operationId: string) => Promise<AcknowledgeOutcome> {
  return async (operationId: string): Promise<AcknowledgeOutcome> => {
    const refusal = writerRefusal(deps.writer);
    if (refusal !== null) return { kind: 'not-writer', reason: refusal };
    let db: PnssfDatabase;
    try {
      db = await deps.openDatabase();
    } catch {
      return { kind: 'refused' };
    }
    // The role can be lost while the database opens; check again just before the transaction.
    const lost = writerRefusal(deps.writer);
    if (lost !== null) return { kind: 'not-writer', reason: lost };
    let opened: ReturnType<typeof openReadWrite>;
    try {
      opened = openReadWrite(db, ['operations'], 'default');
    } catch {
      return { kind: 'refused' };
    }
    const { tx, outcome } = opened;
    let result: 'acknowledged' | 'already-acknowledged' | null = null;
    try {
      const marker = await tx.objectStore('operations').get(operationId);
      if (marker !== undefined && marker.status === 'acknowledged') {
        result = 'already-acknowledged';
      } else {
        await updateOperationStatus(tx, operationId, { status: 'acknowledged' });
        result = 'acknowledged';
      }
    } catch {
      abortQuietly(tx);
    }
    const settled = await outcome;
    if (!settled.ok || result === null) return { kind: 'refused' };
    return { kind: result };
  };
}
