// @vitest-environment node
// Task 8.2: runWrite with operation markers and Store_Revision (design 8.2, 8.4; ADS-15.14,
// ADS-20.7, ADS-20.8, ADS-20.9, ADS-20.11). Integration tests against fake-indexeddb.
// Every assertion about stored state reads the actual IndexedDB stores, markers, and
// revision through separate read transactions; runWrite's own result is never the only
// evidence. All values are invented synthetic fixtures. The model-based property test
// P42 (two simulated tabs, interleavings) is task 18.3 on disk and is not implemented here.
//
// Limits of this environment: fake-indexeddb is an in-memory implementation; it is not a
// real device quota, durability, tab-close, or power-loss test. Quota errors are simulated.
import { openDB } from 'idb';
import { describe, expect, it, vi } from 'vitest';
import { BUNDLED_SCREENING_CONFIG, configurationVersion } from '../../src/core/config/index.ts';
import type {
  DecisionEntry,
  PairKey,
  PreparedWrite,
  ScreeningConfig,
  WriteContext,
  WriteKind,
} from '../../src/core/types.ts';
import {
  COMMIT_STORE_SCOPES,
  PreparationCancelled,
  PreparationFailed,
  createRunWrite,
  decisionEntriesByPairKey,
  getMetaRecord,
  getOperationMarker,
  listDecisionEntries,
  updateOperationStatus,
  verifyScreeningConfigEnvelope,
  type OperationMarker,
  type PnssfDatabase,
  type RunWriteDependencies,
  type VerifiedScreeningConfig,
  type WriterRole,
} from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { RUN_A, recId } from '../support/candidate.ts';
import { PAIR_1, decId, decisionEntry } from '../support/decision.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../support/fakes.ts';
import { deepFreeze } from '../support/stored-case.ts';
import {
  batchId,
  caseRecord,
  countAll,
  finding,
  importBatch,
  importReport,
  openWrite,
  screeningRun,
  storedPair,
  valId,
  validationRun,
  withFreshIndexedDb,
} from '../support/storage.ts';
const fresh = withFreshIndexedDb();
const WRITER: WriterRole = { role: () => 'writer', readOnlyReason: () => null };
const PAIR_2: PairKey = `${recId(3)}|${recId(4)}`;
const T0 = '2026-11-02T14:05:09.123Z';
function setup(
  db: PnssfDatabase,
  extra: Partial<RunWriteDependencies> = {},
): {
  runWrite: ReturnType<typeof createRunWrite>;
  notified: [number, WriteKind][];
  clockCalls: () => number;
} {
  const clock = createFixedStepClock(T0, 1000);
  const notified: [number, WriteKind][] = [];
  const runWrite = createRunWrite({
    db,
    writer: WRITER,
    clock,
    ids: createSequentialIdGenerator(),
    tabSession: 'tab_demo_1',
    onCommitted: (revision, kind) => {
      notified.push([revision, kind]);
    },
    ...extra,
  });
  return { runWrite, notified, clockCalls: () => clock.issued.length };
}
function plan<T>(kind: WriteKind, adds: PreparedWrite<T>['adds'], result: T): PreparedWrite<T> {
  return { kind, adds, result };
}
function ready<T>(p: PreparedWrite<T>): () => Promise<PreparedWrite<T>> {
  return () => Promise.resolve(p);
}
function entry(n: number, pairKey: PairKey = PAIR_1): DecisionEntry {
  return decisionEntry({
    decisionEntryId: decId(n),
    pairKey,
    recordIds: pairKey === PAIR_1 ? [recId(1), recId(2)] : [recId(3), recId(4)],
    recordedAt: `2026-11-02T15:00:0${n}.000Z`,
  });
}
function dispositionPlan(...entries: DecisionEntry[]): PreparedWrite<string> {
  return plan('review-disposition', [{ store: 'decisionEntries', items: entries }], 'saved');
}
function importPlan(): PreparedWrite<number> {
  const at = '2026-11-02T14:00:00.000Z';
  const ids = [recId(1), recId(2), recId(3)];
  return plan(
    'import',
    [
      { store: 'batches', items: [importBatch(batchId(1), at, { storedCaseCount: 3 })] },
      {
        store: 'cases',
        items: ids.map((id, i) => caseRecord(id, `DEMO-000${i + 1}`, batchId(1), at)),
      },
      { store: 'importReports', items: [importReport('rep_demo_1', at)] },
      { store: 'validationRuns', items: [validationRun(valId(1), at, ids)] },
      { store: 'findings', items: [finding('fnd_demo_1', recId(1), valId(1), 'BLANK-DOSE')] },
    ],
    3,
  );
}
async function revision(db: PnssfDatabase): Promise<number | undefined> {
  return (await getMetaRecord(db, 'storeRevision'))?.value;
}
function markers(db: PnssfDatabase): Promise<OperationMarker[]> {
  return db.getAll('operations');
}
async function dataCounts(db: PnssfDatabase): Promise<Record<string, number>> {
  const all: Record<string, number> = await countAll(db);
  delete all.meta;
  delete all.operations;
  return all;
}
const EMPTY_DATA: Record<string, number> = {
  batches: 0,
  cases: 0,
  importReports: 0,
  validationRuns: 0,
  findings: 0,
  reviewerComments: 0,
  screeningConfigs: 0,
  screeningRuns: 0,
  candidatePairs: 0,
  decisionEntries: 0,
  aiSuggestions: 0,
  humanDecisions: 0,
};
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
interface TxLog {
  stores: string[];
  mode: string;
  durability: string;
  outcome: 'pending' | 'complete' | 'abort';
  error: string | null;
}
/** Records every transaction opened through IDBDatabase.prototype.transaction, with its outcome. */
function recordTransactions(events: string[] = []): TxLog[] {
  const logs: TxLog[] = [];
  const original = IDBDatabase.prototype.transaction;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
    this: IDBDatabase,
    ...args: Parameters<IDBDatabase['transaction']>
  ) {
    const tx = original.apply(this, args);
    const log: TxLog = {
      stores: Array.from(tx.objectStoreNames).sort(),
      mode: tx.mode,
      durability: tx.durability,
      outcome: 'pending',
      error: null,
    };
    logs.push(log);
    const label = log.stores.join(',');
    events.push(`open ${label}`);
    tx.addEventListener('complete', () => {
      log.outcome = 'complete';
      events.push(`complete ${label}`);
    });
    tx.addEventListener('abort', () => {
      log.outcome = 'abort';
      log.error = tx.error?.name ?? null;
      events.push(`abort ${label}`);
    });
    return tx;
  });
  return logs;
}
/** Records the requests of IDBObjectStore.add on one store; optionally injects a failure on call `n`. */
function recordAdds(
  storeName: string,
  inject?: { onCall: number; how: 'transaction-quota' | 'request-quota' },
): IDBRequest[] {
  const requests: IDBRequest[] = [];
  const original = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['add']>
  ) {
    const request = original.apply(this, args);
    if (this.name !== storeName) return request;
    requests.push(request);
    if (inject !== undefined && requests.length === inject.onCall) {
      if (inject.how === 'transaction-quota') {
        // Simulation: fake-indexeddb's internal abort step with the error name a browser
        // reports when storage is full (the transaction aborts with QuotaExceededError).
        (this.transaction as unknown as { _abort(name: string): void })._abort(
          'QuotaExceededError',
        );
      } else {
        throw new DOMException('Simulated storage refusal.', 'QuotaExceededError');
      }
    }
    return request;
  });
  return requests;
}
async function verifiedBundled(): Promise<VerifiedScreeningConfig> {
  const config = structuredClone(BUNDLED_SCREENING_CONFIG) as ScreeningConfig;
  const check = await verifyScreeningConfigEnvelope(
    { configurationVersion: await configurationVersion(config, createRecordingHasher()), config },
    createRecordingHasher(),
  );
  if (!check.ok) throw new Error('expected the bundled configuration to verify');
  return check.envelope;
}
function screeningPlan(config: unknown): PreparedWrite<null> {
  const ids = [recId(1), recId(2)];
  return plan(
    'screening-run',
    [
      { store: 'screeningConfigs', items: [config] },
      { store: 'screeningRuns', items: [screeningRun(RUN_A, '2026-11-02T14:06:00.000Z', ids)] },
      { store: 'candidatePairs', items: [storedPair(RUN_A, 1, 2)] },
    ],
    null,
  );
}
describe('writer role is confirmed before T1', () => {
  it.each([
    [
      { role: () => 'read-only', readOnlyReason: () => 'lock-held-elsewhere' },
      'lock-held-elsewhere',
    ],
    [{ role: () => 'read-only', readOnlyReason: () => 'no-web-locks' }, 'no-web-locks'],
    [{ role: () => 'writer', readOnlyReason: () => 'lock-request-failed' }, 'lock-request-failed'],
    [{ role: () => 'read-only', readOnlyReason: () => null }, 'lock-request-failed'],
    [{ role: () => 'something', readOnlyReason: () => 'invented' }, 'lock-request-failed'],
    [
      {
        role: () => {
          throw new Error('no lock manager');
        },
        readOnlyReason: () => null,
      },
      'lock-request-failed',
    ],
  ] as [WriterRole, string][])(
    'refuses with not-writer (%#), creating no marker',
    async (writer, reason) => {
      const db = await fresh.open();
      const logs = recordTransactions();
      const prepare = vi.fn(ready(dispositionPlan(entry(1))));
      const { runWrite, notified } = setup(db, { writer });
      const result = await runWrite('review-disposition', prepare);
      expect(result).toEqual({ kind: 'not-writer', reason });
      expect(prepare).not.toHaveBeenCalled();
      expect(logs.filter((l) => l.mode === 'readwrite')).toEqual([]);
      expect(await markers(db)).toEqual([]);
      expect(await revision(db)).toBe(0);
      expect(await dataCounts(db)).toEqual(EMPTY_DATA);
      expect(notified).toEqual([]);
    },
  );
});
describe('T1: operation start marker', () => {
  it('adds exactly one started marker in a meta+operations transaction and keeps the revision', async () => {
    const db = await fresh.open();
    const logs = recordTransactions();
    const { runWrite } = setup(db);
    let seenCtx: WriteContext | undefined;
    let seenMarkers: OperationMarker[] = [];
    let seenRevision: number | undefined;
    let seenData: Record<string, number> = {};
    const result = await runWrite('review-disposition', async (ctx) => {
      seenCtx = ctx;
      seenMarkers = await markers(db);
      seenRevision = await revision(db);
      seenData = await dataCounts(db);
      return dispositionPlan(entry(1));
    });
    expect(result.kind).toBe('committed');
    expect(seenCtx).toEqual({
      startRevision: 0,
      operationId: 'op_00000000-0000-4000-8000-000000000001',
    });
    expect(Object.isFrozen(seenCtx)).toBe(true);
    expect(seenMarkers).toEqual([
      {
        operationId: 'op_00000000-0000-4000-8000-000000000001',
        kind: 'review-disposition',
        status: 'started',
        startedAt: T0,
        tabSession: 'tab_demo_1',
      },
    ]);
    expect(seenRevision).toBe(0);
    expect(seenData).toEqual(EMPTY_DATA);
    const t1 = logs[0];
    expect(t1?.stores).toEqual(['meta', 'operations']);
    expect(t1?.outcome).toBe('complete');
  });
  it('gives the next operation the committed revision as its start revision', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    const starts: number[] = [];
    await runWrite('review-disposition', (ctx) => {
      starts.push(ctx.startRevision);
      return Promise.resolve(dispositionPlan(entry(2)));
    });
    expect(starts).toEqual([1]);
  });
  it('a quota error in T1 stores no marker, never calls prepare, and reports the backup message', async () => {
    const db = await fresh.open();
    recordAdds('operations', { onCall: 1, how: 'request-quota' });
    const prepare = vi.fn(ready(dispositionPlan(entry(1))));
    const { runWrite, notified } = setup(db);
    const result = await runWrite('review-disposition', prepare);
    expect(result).toEqual({
      kind: 'aborted',
      cause: 'quota',
      message: copy.writeQuotaNotice,
      failureRecorded: false,
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(await markers(db)).toEqual([]);
    expect(await revision(db)).toBe(0);
    expect(notified).toEqual([]);
  });
});
describe('T2: atomic commit', () => {
  it('commits one record with the committed marker and revision 1 in one strict transaction', async () => {
    const db = await fresh.open();
    const logs = recordTransactions();
    const { runWrite, notified } = setup(db);
    const result = await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    expect(result).toEqual({ kind: 'committed', revision: 1, result: 'saved', notified: true });
    expect(await listDecisionEntries(db)).toEqual([entry(1)]);
    expect(await revision(db)).toBe(1);
    expect(await markers(db)).toEqual([
      {
        operationId: 'op_00000000-0000-4000-8000-000000000001',
        kind: 'review-disposition',
        status: 'committed',
        startedAt: T0,
        tabSession: 'tab_demo_1',
        endedAt: '2026-11-02T14:05:10.123Z',
      },
    ]);
    const writes = logs.filter((l) => l.mode === 'readwrite');
    expect(writes.map((l) => [l.stores, l.durability, l.outcome])).toEqual([
      [['meta', 'operations'], 'default', 'complete'],
      [['decisionEntries', 'meta', 'operations'], 'strict', 'complete'],
    ]);
    expect(notified).toEqual([[1, 'review-disposition']]);
  });
  it('commits several records in one store and records in five stores together', async () => {
    const db = await fresh.open();
    const logs = recordTransactions();
    const { runWrite } = setup(db);
    const multi = await runWrite(
      'review-disposition',
      ready(dispositionPlan(entry(1), entry(2), entry(3))),
    );
    expect(multi.kind).toBe('committed');
    expect((await listDecisionEntries(db)).map((e) => e.decisionEntryId)).toEqual([
      decId(1),
      decId(2),
      decId(3),
    ]);
    const imported = await runWrite('import', ready(importPlan()));
    expect(imported).toEqual({ kind: 'committed', revision: 2, result: 3, notified: true });
    expect(await dataCounts(db)).toEqual({
      ...EMPTY_DATA,
      batches: 1,
      cases: 3,
      importReports: 1,
      validationRuns: 1,
      findings: 1,
      decisionEntries: 3,
    });
    const t2 = logs.filter((l) => l.durability === 'strict').at(-1);
    expect(t2?.stores).toEqual([
      'batches',
      'cases',
      'findings',
      'importReports',
      'meta',
      'operations',
      'validationRuns',
    ]);
    expect((await markers(db)).map((m) => m.status)).toEqual(['committed', 'committed']);
  });
  it('increases the revision by exactly one per commit and never on T1 or T3', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    const revisions: (number | undefined)[] = [];
    for (let n = 1; n <= 3; n += 1) {
      const r = await runWrite('review-disposition', ready(dispositionPlan(entry(n))));
      expect(r.kind === 'committed' ? r.revision : null).toBe(n);
      revisions.push(await revision(db));
    }
    await runWrite('review-disposition', () => Promise.reject(new Error('prepare failed')));
    revisions.push(await revision(db));
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    revisions.push(await revision(db));
    expect(revisions).toEqual([1, 2, 3, 3, 3]);
  });
  it('stores items unchanged and does not change the prepared objects', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    const prepared = importPlan();
    const snapshot = structuredClone(prepared);
    deepFreeze(prepared);
    expect((await runWrite('import', ready(prepared))).kind).toBe('committed');
    expect(prepared).toEqual(snapshot);
    const storedCases = await db.getAll('cases');
    expect(storedCases).toEqual(snapshot.adds[1]?.items);
  });
  it('appends Decision_Entries without changing earlier ones and never merges Pair_Keys', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    const before = await listDecisionEntries(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(2), entry(3, PAIR_2))));
    const after = await listDecisionEntries(db);
    expect(after.slice(0, 1)).toEqual(before);
    expect(after).toHaveLength(3);
    expect((await decisionEntriesByPairKey(db, PAIR_1)).map((e) => e.decisionEntryId)).toEqual([
      decId(1),
      decId(2),
    ]);
    expect((await decisionEntriesByPairKey(db, PAIR_2)).map((e) => e.decisionEntryId)).toEqual([
      decId(3),
    ]);
    expect((await countAll(db)).candidatePairs).toBe(0);
  });
  it('keeps committed records, markers, and the revision after the database is reopened', async () => {
    const first = await fresh.open();
    const { runWrite } = setup(first);
    await runWrite('import', ready(importPlan()));
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    const beforeMarkers = await markers(first);
    first.close();
    const reopened = await fresh.open();
    expect(await revision(reopened)).toBe(2);
    expect(await markers(reopened)).toEqual(beforeMarkers);
    expect(await listDecisionEntries(reopened)).toEqual([entry(1)]);
    expect((await countAll(reopened)).cases).toBe(3);
  });
});
describe('authorised stores and prepared-write checks (before T2)', () => {
  it('lists the design 8.2 data stores per kind, never meta, operations, or the reserved stores', () => {
    expect(COMMIT_STORE_SCOPES).toEqual({
      import: ['batches', 'cases', 'validationRuns', 'findings', 'importReports'],
      'import-report': ['importReports'],
      'validation-run': ['validationRuns', 'findings'],
      'screening-run': ['screeningRuns', 'candidatePairs', 'screeningConfigs'],
      'review-disposition': ['decisionEntries'],
      'reviewer-comment': ['reviewerComments'],
      'backup-restore': [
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
      ],
      // Owner-authorised replacement (docs/restore-replace.md): the same ten stores.
      'backup-replace': [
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
      ],
    });
    expect(Object.isFrozen(COMMIT_STORE_SCOPES)).toBe(true);
  });
  it.each([
    [
      'kind differs from runWrite kind',
      plan('reviewer-comment', [{ store: 'decisionEntries', items: [entry(1)] }], 0),
    ],
    [
      'store not authorised for the kind',
      plan('review-disposition', [{ store: 'cases', items: [entry(1)] }], 0),
    ],
    [
      'reserved aiSuggestions store',
      plan(
        'review-disposition',
        [{ store: 'aiSuggestions', items: [{ id: 'x', subject: 'y' }] }],
        0,
      ),
    ],
    [
      'reserved humanDecisions store',
      plan(
        'review-disposition',
        [{ store: 'humanDecisions', items: [{ id: 'x', subject: 'y' }] }],
        0,
      ),
    ],
    [
      'meta written as data',
      plan(
        'review-disposition',
        [{ store: 'meta', items: [{ key: 'storeRevision', value: 9 }] }],
        0,
      ),
    ],
    [
      'operations written as data',
      plan('review-disposition', [{ store: 'operations', items: [{ operationId: 'x' }] }], 0),
    ],
    ['no items at all', plan('review-disposition', [{ store: 'decisionEntries', items: [] }], 0)],
    [
      'an item that is not an object',
      plan('review-disposition', [{ store: 'decisionEntries', items: ['text'] }], 0),
    ],
  ] as [string, PreparedWrite<number>][])(
    'refuses %s without opening T2',
    async (_label, prepared) => {
      const db = await fresh.open();
      const logs = recordTransactions();
      const { runWrite, notified } = setup(db);
      const result = await runWrite('review-disposition', ready(prepared));
      expect(result).toEqual({
        kind: 'preparation-failed',
        failureCause: 'unknown',
        message: copy.writeFailedNotice,
        failureRecorded: true,
      });
      expect(logs.filter((l) => l.durability === 'strict')).toEqual([]);
      expect(await dataCounts(db)).toEqual(EMPTY_DATA);
      expect(await revision(db)).toBe(0);
      expect((await markers(db)).map((m) => [m.status, m.failureCause])).toEqual([
        ['failed', 'unknown'],
      ]);
      expect(notified).toEqual([]);
    },
  );
  it('the reserved backup-restore scope also refuses aiSuggestions and humanDecisions', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    for (const store of ['aiSuggestions', 'humanDecisions'] as const) {
      const result = await runWrite(
        'backup-restore',
        ready(plan('backup-restore', [{ store, items: [{ id: 'x', subject: 'y' }] }], 0)),
      );
      expect(result.kind).toBe('preparation-failed');
    }
    expect(await dataCounts(db)).toEqual(EMPTY_DATA);
  });
});
describe('screening configuration envelopes', () => {
  it('commits a verified configuration with its Screening_Run and Candidate_Pair', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    const result = await runWrite('screening-run', async () =>
      screeningPlan(await verifiedBundled()),
    );
    expect(result.kind).toBe('committed');
    expect(await dataCounts(db)).toEqual({
      ...EMPTY_DATA,
      screeningConfigs: 1,
      screeningRuns: 1,
      candidatePairs: 1,
    });
  });
  it('aborts the whole T2 when the configuration envelope was not verified', async () => {
    const db = await fresh.open();
    const logs = recordTransactions();
    const { runWrite } = setup(db);
    const genuine = await verifiedBundled();
    const copied = { configurationVersion: genuine.configurationVersion, config: genuine.config };
    const result = await runWrite('screening-run', ready(screeningPlan(copied)));
    expect(result).toEqual({
      kind: 'aborted',
      cause: 'unknown',
      message: copy.writeFailedNotice,
      failureRecorded: true,
    });
    expect(logs.filter((l) => l.durability === 'strict').map((l) => l.outcome)).toEqual(['abort']);
    expect(await dataCounts(db)).toEqual(EMPTY_DATA);
    expect(await revision(db)).toBe(0);
    expect((await markers(db)).map((m) => [m.status, m.failureCause])).toEqual([
      ['failed', 'unknown'],
    ]);
  });
});
describe('constraint errors (real duplicate keys)', () => {
  it('a duplicate key aborts every add of the operation, keeps earlier items, and records the cause', async () => {
    const db = await fresh.open();
    const { runWrite, notified } = setup(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    const before = await listDecisionEntries(db);
    const logs = recordTransactions();
    const requests = recordAdds('decisionEntries');
    const result = await runWrite(
      'review-disposition',
      ready(dispositionPlan(entry(2), entry(1, PAIR_1), entry(3))),
    );
    expect(result).toEqual({
      kind: 'aborted',
      cause: 'constraint',
      message: copy.writeConstraintNotice,
      failureRecorded: true,
    });
    // The first add request succeeded on its own, yet its item is not stored: success is
    // decided by the transaction, not by individual requests.
    expect(requests[0]?.readyState).toBe('done');
    expect(requests[0]?.error ?? null).toBeNull();
    expect(requests[0]?.result).toBe(decId(2));
    expect(requests[1]?.error?.name).toBe('ConstraintError');
    const t2 = logs.find((l) => l.durability === 'strict');
    expect(t2).toMatchObject({ outcome: 'abort', error: 'ConstraintError' });
    expect(await listDecisionEntries(db)).toEqual(before);
    expect(await revision(db)).toBe(1);
    const failed = (await markers(db))[1];
    expect(failed).toMatchObject({
      status: 'failed',
      failureCause: 'constraint',
      kind: 'review-disposition',
    });
    expect(failed?.endedAt).toEqual(expect.any(String));
    expect(notified).toEqual([[1, 'review-disposition']]);
  });
  it('two items with the same key inside one operation store nothing', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    const prepared = importPlan();
    const cases = prepared.adds[1];
    if (cases !== undefined) cases.items = [...cases.items, cases.items[0]];
    const result = await runWrite('import', ready(prepared));
    expect(result.kind === 'aborted' ? result.cause : null).toBe('constraint');
    expect(await dataCounts(db)).toEqual(EMPTY_DATA);
    expect(await revision(db)).toBe(0);
  });
});
describe('quota errors (simulated)', () => {
  it.each(['transaction-quota', 'request-quota'] as const)(
    'a %s error inside T2 rolls back every issued add and leaves the revision unchanged',
    async (how) => {
      const db = await fresh.open();
      const { runWrite, notified } = setup(db);
      await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
      const beforeEntries = await listDecisionEntries(db);
      const logs = recordTransactions();
      const requests = recordAdds('cases', { onCall: 2, how });
      const result = await runWrite('import', ready(importPlan()));
      expect(result).toEqual({
        kind: 'aborted',
        cause: 'quota',
        message: copy.writeQuotaNotice,
        failureRecorded: true,
      });
      expect(result.kind === 'aborted' ? result.message : '').toContain(
        'Consider creating a backup.',
      );
      // The batch and the first case were really issued inside T2 before the failure.
      expect(requests.length).toBeGreaterThanOrEqual(2);
      const t2 = logs.find((l) => l.durability === 'strict');
      expect(t2?.outcome).toBe('abort');
      if (how === 'transaction-quota') expect(t2?.error).toBe('QuotaExceededError');
      expect(await dataCounts(db)).toEqual({ ...EMPTY_DATA, decisionEntries: 1 });
      expect(await listDecisionEntries(db)).toEqual(beforeEntries);
      expect(await revision(db)).toBe(1);
      expect((await markers(db)).map((m) => [m.status, m.failureCause ?? null])).toEqual([
        ['committed', null],
        ['failed', 'quota'],
      ]);
      expect(notified).toHaveLength(1);
    },
  );
});
describe('Stale_Write (deterministic interleaving of two connections)', () => {
  it('refuses operation A after B committed from the same start revision', async () => {
    const dbA = await fresh.open();
    const dbB = await fresh.open();
    const a = setup(dbA, { tabSession: 'tab_demo_a', ids: createSequentialIdGenerator(1) });
    const b = setup(dbB, { tabSession: 'tab_demo_b', ids: createSequentialIdGenerator(100) });
    const entered = deferred();
    const gate = deferred();
    const pendingA = a.runWrite('review-disposition', async (ctx) => {
      expect(ctx.startRevision).toBe(0);
      entered.resolve();
      await gate.promise;
      return dispositionPlan(entry(1));
    });
    await entered.promise;
    const resultB = await b.runWrite('review-disposition', (ctx) => {
      expect(ctx.startRevision).toBe(0);
      return Promise.resolve(dispositionPlan(entry(2, PAIR_2)));
    });
    expect(resultB.kind).toBe('committed');
    const afterB = await listDecisionEntries(dbB);
    gate.resolve();
    const resultA = await pendingA;
    expect(resultA).toEqual({
      kind: 'stale',
      expectedRevision: 0,
      foundRevision: 1,
      message:
        'Stored data changed elsewhere, so this operation was not saved. Reload the data and try again.',
      failureRecorded: true,
    });
    expect(await revision(dbA)).toBe(1);
    expect(await listDecisionEntries(dbA)).toEqual(afterB);
    expect(await listDecisionEntries(dbA)).toEqual([entry(2, PAIR_2)]);
    const all = await markers(dbA);
    expect(all.find((m) => m.tabSession === 'tab_demo_a')).toMatchObject({
      status: 'failed',
      failureCause: 'stale',
    });
    expect(all.find((m) => m.tabSession === 'tab_demo_b')).toMatchObject({ status: 'committed' });
    expect(a.notified).toEqual([]);
    expect(b.notified).toEqual([[1, 'review-disposition']]);
  });
});
describe('preparation failure and cancellation (T3)', () => {
  it('a failed preparation never opens T2 and T3 touches only the operations store', async () => {
    const db = await fresh.open();
    const logs = recordTransactions();
    const { runWrite, notified } = setup(db);
    const result = await runWrite('review-disposition', () =>
      Promise.reject(new Error('Synthetic narrative DEMO-0001 text that must not be repeated')),
    );
    expect(result).toEqual({
      kind: 'preparation-failed',
      failureCause: 'unknown',
      message: copy.writeFailedNotice,
      failureRecorded: true,
    });
    expect(JSON.stringify(result)).not.toContain('DEMO-0001');
    expect(logs.map((l) => [l.stores, l.outcome])).toEqual([
      [['meta', 'operations'], 'complete'],
      [['operations'], 'complete'],
    ]);
    const [m] = await markers(db);
    expect(m).toEqual({
      operationId: 'op_00000000-0000-4000-8000-000000000001',
      kind: 'review-disposition',
      status: 'failed',
      startedAt: T0,
      tabSession: 'tab_demo_1',
      endedAt: '2026-11-02T14:05:10.123Z',
      failureCause: 'unknown',
    });
    expect(await revision(db)).toBe(0);
    expect(await dataCounts(db)).toEqual(EMPTY_DATA);
    expect(notified).toEqual([]);
  });
  it('a documented preparation failure cause is kept on the marker and the result', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    const result = await runWrite('screening-run', () =>
      Promise.reject(new PreparationFailed('worker-error')),
    );
    expect(result.kind === 'preparation-failed' ? result.failureCause : null).toBe('worker-error');
    expect((await markers(db))[0]).toMatchObject({
      status: 'failed',
      failureCause: 'worker-error',
    });
  });
  it('a cancelled preparation records a cancelled marker and stores nothing', async () => {
    const db = await fresh.open();
    const { runWrite, notified } = setup(db);
    const result = await runWrite('screening-run', () =>
      Promise.reject(new PreparationCancelled()),
    );
    expect(result).toEqual({
      kind: 'cancelled',
      message: copy.writeCancelledNotice,
      failureRecorded: true,
    });
    expect((await markers(db))[0]).toMatchObject({
      status: 'cancelled',
      failureCause: 'cancelled',
      kind: 'screening-run',
      startedAt: T0,
      tabSession: 'tab_demo_1',
    });
    expect(await revision(db)).toBe(0);
    expect(await dataCounts(db)).toEqual(EMPTY_DATA);
    expect(notified).toEqual([]);
  });
  it('if T3 fails, the marker stays started, nothing is stored, and failureRecorded is false', async () => {
    const db = await fresh.open();
    const original = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const [stores] = args;
      const names = typeof stores === 'string' ? [stores] : Array.from(stores);
      if (args[1] === 'readwrite' && names.length === 1 && names[0] === 'operations') {
        throw new DOMException('Simulated marker failure.', 'QuotaExceededError');
      }
      return original.apply(this, args);
    });
    const { runWrite } = setup(db);
    const result = await runWrite('review-disposition', ready(dispositionPlan(entry(1), entry(1))));
    expect(result).toEqual({
      kind: 'aborted',
      cause: 'constraint',
      message: copy.writeConstraintNotice,
      failureRecorded: false,
    });
    expect((await markers(db)).map((m) => m.status)).toEqual(['started']);
    expect(await dataCounts(db)).toEqual(EMPTY_DATA);
    expect(await revision(db)).toBe(0);
  });
});
describe('post-commit notification', () => {
  it('is called once, only after the T2 transaction has completed', async () => {
    const db = await fresh.open();
    const events: string[] = [];
    recordTransactions(events);
    const { runWrite } = setup(db, {
      onCommitted: (rev, kind) => {
        events.push(`notify ${rev} ${kind}`);
      },
    });
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    expect(events).toEqual([
      'open meta,operations',
      'complete meta,operations',
      'open decisionEntries,meta,operations',
      'complete decisionEntries,meta,operations',
      'notify 1 review-disposition',
    ]);
  });
  it('an exception in the notifier does not change the committed result or the stored state', async () => {
    const db = await fresh.open();
    const logs = recordTransactions();
    const { runWrite } = setup(db, {
      onCommitted: () => {
        throw new Error('channel closed');
      },
    });
    const result = await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    expect(result).toEqual({ kind: 'committed', revision: 1, result: 'saved', notified: false });
    expect(logs.filter((l) => l.mode === 'readwrite').map((l) => l.stores)).toEqual([
      ['meta', 'operations'],
      ['decisionEntries', 'meta', 'operations'],
    ]);
    expect((await markers(db))[0]).toMatchObject({ status: 'committed' });
    expect((await markers(db))[0]).not.toHaveProperty('failureCause');
    expect(await listDecisionEntries(db)).toEqual([entry(1)]);
    expect(await revision(db)).toBe(1);
  });
  it('without a notifier the commit still succeeds with notified false', async () => {
    const db = await fresh.open();
    const runWrite = createRunWrite({
      db,
      writer: WRITER,
      clock: createFixedStepClock(),
      ids: createSequentialIdGenerator(),
      tabSession: 'tab_demo_1',
    });
    expect(await runWrite('review-disposition', ready(dispositionPlan(entry(1))))).toEqual({
      kind: 'committed',
      revision: 1,
      result: 'saved',
      notified: false,
    });
  });
});
describe('no non-IndexedDB work inside T2', () => {
  it('reads the clock and hashes only outside the T2 transaction', async () => {
    const db = await fresh.open();
    const events: string[] = [];
    recordTransactions(events);
    const stepClock = createFixedStepClock();
    const clock = {
      nowUtc: () => {
        events.push('clock');
        return stepClock.nowUtc();
      },
    };
    const { runWrite } = setup(db, { clock });
    await runWrite('screening-run', async () => {
      events.push('prepare');
      const envelope = await verifiedBundled();
      events.push('hashed');
      return screeningPlan(envelope);
    });
    const open = events.indexOf(
      'open candidatePairs,meta,operations,screeningConfigs,screeningRuns',
    );
    const done = events.indexOf(
      'complete candidatePairs,meta,operations,screeningConfigs,screeningRuns',
    );
    expect(open).toBeGreaterThan(-1);
    expect(done).toBeGreaterThan(open);
    expect(events.slice(open + 1, done)).toEqual([]);
    expect(events.indexOf('hashed')).toBeLessThan(open);
    expect(events.filter((e) => e === 'clock')).toHaveLength(2);
  });
});
describe('marker transitions and safety', () => {
  it('a committed marker cannot be rewritten as failed', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    const id = 'op_00000000-0000-4000-8000-000000000001';
    const before = await getOperationMarker(db, id);
    const { tx, outcome } = openWrite(db, ['operations']);
    await expect(
      updateOperationStatus(tx, id, { status: 'failed', endedAt: T0, failureCause: 'unknown' }),
    ).rejects.toThrow();
    await outcome;
    expect(await getOperationMarker(db, id)).toEqual(before);
  });
  it('makes no network request and writes nothing to the console', async () => {
    const db = await fresh.open();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const { runWrite } = setup(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    await runWrite('review-disposition', () => Promise.reject(new Error('x')));
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
  it('after a version change closes the connection, runWrite fails safely and data stays', async () => {
    const onVersionChange = vi.fn();
    const db = await fresh.open({ onVersionChange });
    const { runWrite } = setup(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    const newer = await openDB('pnssf', 2);
    expect(onVersionChange).toHaveBeenCalledTimes(1);
    const result = await runWrite('review-disposition', ready(dispositionPlan(entry(2))));
    expect(result).toEqual({
      kind: 'aborted',
      cause: 'unknown',
      message: copy.writeFailedNotice,
      failureRecorded: false,
    });
    expect(await newer.getAll('decisionEntries')).toEqual([entry(1)]);
    expect(await newer.get('meta', 'storeRevision')).toEqual({ key: 'storeRevision', value: 1 });
    newer.close();
  });
});
describe('writer role is rechecked after preparation, immediately before T2', () => {
  // These checks do not replace the exclusive Web Lock of the WriterCoordinator (task 8.3).
  type Switchable = WriterRole & { set: (role: () => unknown, reason: () => unknown) => void };
  function switchable(): Switchable {
    let role: () => unknown = () => 'writer';
    let reason: () => unknown = () => null;
    return {
      role: () => role() as 'writer' | 'read-only',
      readOnlyReason: () => reason() as null,
      set: (r, why) => {
        role = r;
        reason = why;
      },
    };
  }
  async function pausedRun(change: (w: Switchable) => void): Promise<{
    db: PnssfDatabase;
    result: unknown;
    logs: TxLog[];
    notified: [number, WriteKind][];
  }> {
    const db = await fresh.open();
    const logs = recordTransactions();
    const writer = switchable();
    const { runWrite, notified } = setup(db, { writer });
    const entered = deferred();
    const gate = deferred();
    const pending = runWrite('review-disposition', async (ctx) => {
      expect(ctx.startRevision).toBe(0);
      entered.resolve();
      await gate.promise;
      return dispositionPlan(entry(1), entry(2, PAIR_2));
    });
    await entered.promise;
    // T1 has completed and the marker is 'started' while preparation is paused.
    expect((await markers(db)).map((m) => m.status)).toEqual(['started']);
    change(writer);
    gate.resolve();
    return { db, result: await pending, logs, notified };
  }
  async function expectRefusedWithoutCommit(
    run: Awaited<ReturnType<typeof pausedRun>>,
    reason: string,
  ): Promise<void> {
    expect(run.result).toEqual({ kind: 'not-writer', reason, failureRecorded: true });
    expect(JSON.stringify(run.result)).not.toMatch(/Reviewer A|rationale|DEMO-/);
    expect(run.logs.filter((l) => l.durability === 'strict')).toEqual([]);
    expect(run.logs.filter((l) => l.mode === 'readwrite').map((l) => l.stores)).toEqual([
      ['meta', 'operations'],
      ['operations'],
    ]);
    expect(await dataCounts(run.db)).toEqual(EMPTY_DATA);
    expect(await revision(run.db)).toBe(0);
    const [m] = await markers(run.db);
    expect(m).toEqual({
      operationId: 'op_00000000-0000-4000-8000-000000000001',
      kind: 'review-disposition',
      status: 'failed',
      startedAt: T0,
      tabSession: 'tab_demo_1',
      endedAt: expect.any(String) as string,
      failureCause: 'unknown',
    });
    expect(run.notified).toEqual([]);
  }
  it('A: role changed to read-only during preparation: T2 never starts, nothing stored', async () => {
    const run = await pausedRun((w) => {
      w.set(
        () => 'read-only',
        () => 'lock-held-elsewhere',
      );
    });
    await expectRefusedWithoutCommit(run, 'lock-held-elsewhere');
  });
  it.each([
    [
      'role provider throws',
      () => {
        throw new Error('lock manager gone');
      },
      () => null,
    ],
    ['writer with a read-only reason', () => 'writer', () => 'no-web-locks'],
    ['read-only with no reason', () => 'read-only', () => null],
    ['unknown role and invented reason', () => 'owner', () => 'invented'],
    [
      'reason provider throws',
      () => 'writer',
      () => {
        throw new Error('no reason available');
      },
    ],
  ] as [string, () => unknown, () => unknown][])(
    'B: %s during preparation fails closed with no commit',
    async (_label, role, reason) => {
      const run = await pausedRun((w) => {
        w.set(role, reason);
      });
      const expected =
        _label === 'writer with a read-only reason' ? 'no-web-locks' : 'lock-request-failed';
      await expectRefusedWithoutCommit(run, expected);
    },
  );
  it('B: if T3 also fails after the role was lost, the marker stays started and nothing is stored', async () => {
    const db = await fresh.open();
    const writer = switchable();
    const { runWrite, notified } = setup(db, { writer });
    const original = IDBDatabase.prototype.transaction;
    const result = await runWrite('review-disposition', () => {
      writer.set(
        () => 'read-only',
        () => 'lock-held-elsewhere',
      );
      vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
        this: IDBDatabase,
        ...args: Parameters<IDBDatabase['transaction']>
      ) {
        if (args[1] === 'readwrite') throw new DOMException('Simulated.', 'QuotaExceededError');
        return original.apply(this, args);
      });
      return Promise.resolve(dispositionPlan(entry(1)));
    });
    expect(result).toEqual({
      kind: 'not-writer',
      reason: 'lock-held-elsewhere',
      failureRecorded: false,
    });
    expect((await markers(db)).map((m) => m.status)).toEqual(['started']);
    expect(await dataCounts(db)).toEqual(EMPTY_DATA);
    expect(await revision(db)).toBe(0);
    expect(notified).toEqual([]);
  });
  it('C: a role that stays valid still commits once, with notification after T2 completes', async () => {
    const db = await fresh.open();
    const events: string[] = [];
    recordTransactions(events);
    const writer = switchable();
    const roleCalls = vi.spyOn(writer, 'role');
    const { runWrite } = setup(db, {
      writer,
      onCommitted: (rev, kind) => {
        events.push(`notify ${rev} ${kind}`);
      },
    });
    const gate = deferred();
    const pending = runWrite('review-disposition', async () => {
      await gate.promise;
      return dispositionPlan(entry(1));
    });
    gate.resolve();
    const result = await pending;
    const atReturn = [...events];
    expect(result).toEqual({ kind: 'committed', revision: 1, result: 'saved', notified: true });
    expect(roleCalls).toHaveBeenCalledTimes(2);
    expect(await revision(db)).toBe(1);
    expect(await listDecisionEntries(db)).toEqual([entry(1)]);
    expect((await markers(db))[0]).toMatchObject({ status: 'committed' });
    expect(atReturn).toEqual([
      'open meta,operations',
      'complete meta,operations',
      'open decisionEntries,meta,operations',
      'complete decisionEntries,meta,operations',
      'notify 1 review-disposition',
    ]);
  });
});

// Task 22.2: the optional expectedStartRevision contract. Without it every earlier test above
// still describes runWrite exactly; with it the write is a Stale_Write unless the Store_Revision
// is the one the caller's own earlier read was based on (checked after T1 and inside T2).
describe('runWrite expectedStartRevision (task 22.2)', () => {
  it('commits when the expected revision is the stored revision', async () => {
    const db = await fresh.open();
    const { runWrite, notified } = setup(db);
    const result = await runWrite('review-disposition', ready(dispositionPlan(entry(1))), {
      expectedStartRevision: 0,
    });
    expect(result).toMatchObject({ kind: 'committed', revision: 1 });
    expect(await revision(db)).toBe(1);
    expect(notified).toEqual([[1, 'review-disposition']]);
  });
  it('treats an omitted or undefined expectation exactly like the original contract', async () => {
    const db = await fresh.open();
    const { runWrite } = setup(db);
    expect(await runWrite('review-disposition', ready(dispositionPlan(entry(1))))).toMatchObject({
      kind: 'committed',
      revision: 1,
    });
    expect(
      await runWrite('review-disposition', ready(dispositionPlan(entry(2))), {}),
    ).toMatchObject({ kind: 'committed', revision: 2 });
    expect(
      await runWrite('review-disposition', ready(dispositionPlan(entry(3))), {
        expectedStartRevision: undefined,
      } as never),
    ).toMatchObject({ kind: 'committed', revision: 3 });
  });
  it('refuses a stale preview before preparing anything and records cause stale', async () => {
    const db = await fresh.open();
    const { runWrite, notified } = setup(db);
    await runWrite('review-disposition', ready(dispositionPlan(entry(1))));
    const prepare = vi.fn(() => Promise.resolve(dispositionPlan(entry(2))));
    const result = await runWrite('review-disposition', prepare, { expectedStartRevision: 0 });
    expect(result).toMatchObject({
      kind: 'stale',
      expectedRevision: 0,
      foundRevision: 1,
      message: copy.writeStaleNotice,
      failureRecorded: true,
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(await revision(db)).toBe(1);
    expect(await listDecisionEntries(db)).toEqual([entry(1)]);
    const stored = await markers(db);
    expect(stored).toHaveLength(2);
    expect(stored[1]).toMatchObject({ status: 'failed', failureCause: 'stale' });
    expect(notified).toEqual([[1, 'review-disposition']]);
  });
  it('refuses at T2 when the revision changed during preparation, storing nothing', async () => {
    const db = await fresh.open();
    const other = await fresh.open();
    const { runWrite } = setup(db);
    const second = setup(other, { ids: createSequentialIdGenerator(100) });
    const result = await runWrite(
      'review-disposition',
      async () => {
        await second.runWrite('review-disposition', ready(dispositionPlan(entry(9))));
        return dispositionPlan(entry(1));
      },
      { expectedStartRevision: 0 },
    );
    expect(result).toMatchObject({ kind: 'stale', expectedRevision: 0, foundRevision: 1 });
    expect(await revision(db)).toBe(1);
    expect(await listDecisionEntries(db)).toEqual([entry(9)]);
    expect((await markers(db)).map((m) => m.status).sort()).toEqual(['committed', 'failed']);
  });
  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '0', null])(
    'refuses the malformed expectation %j before any transaction',
    async (bad) => {
      const db = await fresh.open();
      const { runWrite } = setup(db);
      const prepare = vi.fn(() => Promise.resolve(dispositionPlan(entry(1))));
      const result = await runWrite('review-disposition', prepare, {
        expectedStartRevision: bad as unknown as number,
      });
      expect(result).toMatchObject({ kind: 'aborted', cause: 'unknown', failureRecorded: false });
      expect(prepare).not.toHaveBeenCalled();
      expect(await markers(db)).toEqual([]);
      expect(await revision(db)).toBe(0);
      expect(await dataCounts(db)).toEqual(EMPTY_DATA);
    },
  );
});
