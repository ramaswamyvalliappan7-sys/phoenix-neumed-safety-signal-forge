// @vitest-environment node
// Task 14.2 closure: malformed stored runs are ignored by candidate selection, "Run screening"
// is incremental when design 5.11 allows it, the list-level mixed-version state, and the
// browser service's isScreeningRunning. Expected values are literals. All data is invented.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createCandidateReader, runCompared, selectCurrentPairs } from '../../src/services/candidate-reader.ts';
import { createBrowserServices } from '../../src/services/browser-import-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { REQUIRED_HEADERS, SYNTHETIC_ROW, caseFileText } from '../support/case-file.ts';
import { RUN_A, recId } from '../support/candidate.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../support/fakes.ts';
import { REFERENCE_DATE, WRITER, dumpStores, fakeFile, gate } from '../support/import.ts';
import { createStubWorker, demoCase, screeningHarness, seedCases } from '../support/screening.ts';
import { commit, runId, screeningRun, storedPair, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

function readerFor(db: PnssfDatabase) {
  return createCandidateReader({
    openDatabase: () => Promise.resolve(db),
    hasher: createRecordingHasher(),
  });
}

async function seed(db: PnssfDatabase, from: number, to: number): Promise<void> {
  await seedCases(
    db,
    Array.from({ length: to - from + 1 }, (_, i) =>
      demoCase(recId(from + i), `SYN-000${String(from + i)}`),
    ),
  );
}

describe('malformed stored runs are ignored by candidate selection (task 14.2 closure)', () => {
  it('pure: runCompared and selectCurrentPairs ignore a run whose counters do not match its scope', () => {
    const good = screeningRun(RUN_A, '2026-11-02T14:05:09.123Z', [1, 2, 3].map(recId));
    const bad = { ...screeningRun(runId(9), '2026-11-03T09:30:00.000Z', [1, 2, 3].map(recId)), pairsCompared: 1, expectedPairs: 1 };
    expect(runCompared(good, recId(1), recId(2))).toBe(true);
    expect(runCompared(bad, recId(1), recId(2))).toBe(false);
    const earlier = storedPair(RUN_A, 1, 2);
    const unlisted = { ...storedPair(runId(9), 1, 2), listed: false };
    const selected = selectCurrentPairs([good, bad], [earlier, unlisted]);
    expect(selected.map((s) => [s.run.screeningRunId, s.pair.runId])).toEqual([[RUN_A, RUN_A]]);
    // Pairs stored under a malformed run alone are not shown.
    expect(selectCurrentPairs([bad], [{ ...storedPair(runId(9), 1, 2) }])).toEqual([]);
  });

  it('a later run with equal but wrong counters cannot override a valid earlier result or provenance', async () => {
    const db = await fresh.open();
    await seed(db, 1, 3);
    expect((await screeningHarness(db).service.startFullScreeningRun()).kind).toBe('committed');
    const before = await readerFor(db).listCandidates();
    expect(before.entries).toHaveLength(3);
    const firstRun = before.latestRun;
    if (firstRun === null || before.currentConfigurationVersion === null) throw new Error('no run');

    // A later run of the same three records: current versions, counters 1 and 1 (3 pairs needed),
    // with a stored copy of pair 1-2 that does not list it.
    const bad = {
      ...firstRun,
      screeningRunId: runId(77),
      startedAt: '2026-12-01T10:00:00.000Z',
      finishedAt: '2026-12-01T10:01:00.000Z',
      pairsCompared: 1,
      expectedPairs: 1,
    };
    const original = before.entries[0];
    if (original === undefined) throw new Error('no entry');
    await commit(db, ['screeningRuns', 'candidatePairs'], async (tx) => {
      await tx.objectStore('screeningRuns').add(bad);
      await tx.objectStore('candidatePairs').add({ ...original.pair, runId: bad.screeningRunId, listed: false });
    });
    const stored = await dumpStores(db);
    const after = await readerFor(db).listCandidates();
    expect(await dumpStores(db)).toEqual(stored); // reading changed nothing
    expect(after.entries).toHaveLength(3);
    expect(after.entries.every((e) => e.run.screeningRunId === firstRun.screeningRunId)).toBe(true);
    expect(after.latestRun?.screeningRunId).toBe(firstRun.screeningRunId);
    expect(after.runs.map((r) => r.screeningRunId)).toEqual([firstRun.screeningRunId]);
    expect(after.status.state).toBe('screened');
    // The malformed record and the earlier results are still stored unchanged (append-only).
    expect(stored.screeningRuns).toHaveLength(2);
    expect(after.entries.map((e) => e.pair)).toEqual(before.entries.map((e) => e.pair));
  });
});

describe('"Run screening" scope (design 5.11, task 14.2 closure)', () => {
  it('is incremental when every earlier record is Screened, and then covers every pair', async () => {
    const db = await fresh.open();
    await seed(db, 1, 3);
    const worker = createStubWorker();
    const h = screeningHarness(db, { service: { startWorker: () => worker.start() } });
    expect((await h.service.startFullScreeningRun()).kind).toBe('committed');
    await seed(db, 4, 4);
    const outcome = await h.service.startIncrementalScreeningRun();
    expect(outcome.kind).toBe('committed');
    expect(worker.received[1]?.scope).toEqual({
      kind: 'batch',
      newIds: [recId(4)],
      existingIds: [recId(1), recId(2), recId(3)],
    });
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    expect(outcome.run).toMatchObject({
      scopeKind: 'batch',
      newRecordIds: [recId(4)],
      pairsCompared: 3,
      expectedPairs: 3,
    });
    expect(outcome.run.batchId).toBeUndefined();
    const data = await readerFor(db).listCandidates();
    expect(data.status).toMatchObject({ state: 'screened', screenedCount: 4 });
    // Earlier pairs keep their own run; new pairs come from the new run.
    const runsOfPairs = new Set(data.entries.map((e) => e.run.screeningRunId));
    expect(runsOfPairs.size).toBe(2);
    expect(await db.count('screeningRuns')).toBe(2);
  });

  it('falls back to full scope when nothing was screened before', async () => {
    const db = await fresh.open();
    await seed(db, 1, 3);
    const worker = createStubWorker();
    const h = screeningHarness(db, { service: { startWorker: () => worker.start() } });
    const outcome = await h.service.startIncrementalScreeningRun();
    expect(worker.received[0]?.scope.kind).toBe('full');
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    expect(outcome.run).toMatchObject({ scopeKind: 'full', pairsCompared: 3 });
    expect(outcome.run.newRecordIds).toBeUndefined();
  });

  it('falls back to full scope when an earlier record is not Screened', async () => {
    const db = await fresh.open();
    await seed(db, 1, 5);
    const version = (await readerFor(db).listCandidates()).currentConfigurationVersion;
    if (version === null) throw new Error('no version');
    // Current-version runs of {1,2} and of {3,4}: records 1 to 4 are listed by runs, but 1 and 3
    // were never compared, so an earlier record is not Screened. Record 5 is new.
    const current = (n: number, ids: number[]) => ({
      ...screeningRun(runId(n), `2026-11-0${String(n)}T10:00:00.000Z`, ids.map(recId)),
      configurationVersion: version,
    });
    await commit(db, ['screeningRuns'], async (tx) => {
      await tx.objectStore('screeningRuns').add(current(1, [1, 2]));
      await tx.objectStore('screeningRuns').add(current(2, [3, 4]));
    });
    const worker = createStubWorker();
    const h = screeningHarness(db, { service: { startWorker: () => worker.start() } });
    const outcome = await h.service.startIncrementalScreeningRun();
    expect(worker.received[0]?.scope.kind).toBe('full');
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    expect(outcome.run).toMatchObject({ scopeKind: 'full', pairsCompared: 10, expectedPairs: 10 });
    expect((await readerFor(db).listCandidates()).status.state).toBe('screened');
  });
  it('refuses in a Read_Only_Tab without starting a worker or writing', async () => {
    const db = await fresh.open();
    await seed(db, 1, 3);
    const worker = createStubWorker();
    const readOnly = { role: () => 'read-only' as const, readOnlyReason: () => 'lock-held-elsewhere' as const };
    const before = await dumpStores(db);
    const outcome = await screeningHarness(db, { writer: readOnly, worker }).service.startIncrementalScreeningRun();
    expect(outcome).toMatchObject({ kind: 'refused', reason: 'not-writer' });
    expect(worker.startedCount()).toBe(0);
    expect(await dumpStores(db)).toEqual(before);
  });
});

describe('list-level freshness over stored versions (task 14.2 closure)', () => {
  it('results from an earlier version and from the current version give a mixed list', async () => {
    const db = await fresh.open();
    await seed(db, 1, 3);
    const h = screeningHarness(db);
    expect((await h.service.startFullScreeningRun()).kind).toBe('committed');
    const first = await readerFor(db).listCandidates();
    const source = first.latestRun;
    if (source === null) throw new Error('no run');
    // An earlier-version copy of that run (and of its pairs), stored as a later run: a stored
    // fixture, not a result of this software version.
    const earlier = {
      ...source,
      screeningRunId: runId(60),
      startedAt: '2026-12-01T10:00:00.000Z',
      finishedAt: '2026-12-01T10:01:00.000Z',
      screenerVersion: 'screener-0',
    };
    const stored = await db.getAll('candidatePairs');
    await commit(db, ['screeningRuns', 'candidatePairs'], async (tx) => {
      await tx.objectStore('screeningRuns').add(earlier);
      for (const p of stored) {
        await tx.objectStore('candidatePairs').add({
          ...p,
          runId: earlier.screeningRunId,
          screenerVersion: 'screener-0',
          runFinishedAt: earlier.finishedAt,
        });
      }
    });
    // Record 4 is new; the earlier-version run does not cover it.
    await seed(db, 4, 4);
    expect((await h.service.startIncrementalScreeningRun()).kind).toBe('committed');
    const data = await readerFor(db).listCandidates();
    expect(data.listFreshness).toBe('mixed');
    expect(data.mixedOrEarlierVersions).toBe(true);
    const kinds = new Map<string, string>();
    for (const e of data.entries) kinds.set(e.pair.pairKey, e.freshness.kind);
    const lowOnly = data.entries.filter((e) => e.records[1].recordId !== recId(4));
    const withNew = data.entries.filter((e) => e.records[1].recordId === recId(4));
    expect(lowOnly).toHaveLength(3);
    expect(withNew).toHaveLength(3);
    // Pairs among records 1 to 3 keep the run that last compared them (the earlier-version copy);
    // the new run compared only pairs with record 4.
    expect(lowOnly.every((e) => e.run.screeningRunId === earlier.screeningRunId)).toBe(true);
    expect(lowOnly.every((e) => e.freshness.kind === 'historical')).toBe(true);
    expect(withNew.every((e) => e.freshness.kind === 'current')).toBe(true);
    expect(new Set(data.entries.map((e) => e.run.screeningRunId)).size).toBe(2);
  });
});
describe('browser service isScreeningRunning (task 14.2 closure)', () => {
  it('is true only between the start of a run and its result', async () => {
    const held = gate();
    const slow = createStubWorker({ hold: { at: 0, until: held.wait } });
    const s = createBrowserServices({
      writer: WRITER,
      clock: createFixedStepClock(),
      ids: createSequentialIdGenerator(),
      hasher: createRecordingHasher(),
      startWorker: slow.start,
      openDatabase: () => fresh.open(),
    });
    expect(s.isScreeningRunning()).toBe(false);
    const imported = await s.importService.importCaseFile({
      file: fakeFile('a.csv', caseFileText(REQUIRED_HEADERS, [SYNTHETIC_ROW])),
      referenceDate: REFERENCE_DATE,
    });
    expect(imported.kind).toBe('committed');
    const running = s.startScreeningRun();
    expect(s.isScreeningRunning()).toBe(true);
    held.open();
    await running;
    expect(s.isScreeningRunning()).toBe(false);
    const full = s.startFullScreeningRun();
    expect(s.isScreeningRunning()).toBe(true);
    await full;
    expect(s.isScreeningRunning()).toBe(false);
  });
});