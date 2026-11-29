// @vitest-environment node
// Task 14.2: every screening status transition over fake-indexeddb with the real
// ScreeningService (stub worker running the real pure pipeline) and the real CandidateReader.
// Expected states are literals. Per-Pair_Key selection across runs (scenario H) is covered by
// tests/integration/candidate-reader.test.ts, "Decision D8 selection". All data is invented.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { recId } from '../support/candidate.ts';
import { createCandidateReader } from '../../src/services/candidate-reader.ts';
import { emptyListText } from '../../src/ui/DuplicateCandidatesPage.tsx';
import { copy } from '../../src/ui/copy.ts';
import type { PnssfDatabase, WriterRole } from '../../src/storage/index.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { dumpStores, gate, storeRevision } from '../support/import.ts';
import {
  createStubWorker,
  demoCase,
  screeningHarness,
  seedCases,
} from '../support/screening.ts';
import { commit, marker, runId, screeningRun, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

function readerFor(db: PnssfDatabase) {
  return createCandidateReader({
    openDatabase: () => Promise.resolve(db),
    hasher: createRecordingHasher(),
  });
}

async function seed(db: PnssfDatabase, n: number, variant: 'similar' | 'other' = 'similar') {
  await seedCases(
    db,
    Array.from({ length: n }, (_, i) =>
      demoCase(recId(i + 1), `SYN-000${String(i + 1)}`, i === 0 ? 'similar' : variant),
    ),
  );
}

describe('screening status transitions (task 14.2)', () => {
  it('A: no runs gives Not yet screened and an empty list that is not a negative result', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    const data = await readerFor(db).listCandidates();
    expect(data.status.state).toBe('not-yet-screened');
    expect(data.status.hasAnyRun).toBe(false);
    expect(data.entries).toEqual([]);
    expect(emptyListText(data)).toBe(copy.candidatesNoRun);
    expect(emptyListText(data)).not.toBe(copy.candidatesEmptyCompleted);
  });

  it('B: a screening in progress gives Screening in progress (and writes nothing)', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    expect((await readerFor(db).listCandidates({ activity: 'running-here' })).status.state).toBe(
      'in-progress',
    );
    await commit(db, ['operations'], async (tx) => {
      await tx.objectStore('operations').add(marker('op_started', { kind: 'screening-run' }));
    });
    const before = await dumpStores(db);
    const elsewhere = await readerFor(db).listCandidates({ activity: 'unconfirmed' });
    expect(elsewhere.status).toMatchObject({ state: 'in-progress', progress: 'possibly-elsewhere' });
    const interrupted = await readerFor(db).listCandidates({ activity: 'idle-writer' });
    expect(interrupted.status).toMatchObject({
      state: 'failed',
      failure: { kind: 'interrupted' },
    });
    expect(await dumpStores(db)).toEqual(before);
  });

  it('C and E: a complete run gives Screened; a failed run, then a new run, recovers', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    // One harness, so one clock: later events have later times.
    let current = createStubWorker({ errorAfter: 1 });
    const harness = screeningHarness(db, { service: { startWorker: () => current.start() } });
    const failed = await harness.service.startFullScreeningRun();
    expect(failed.kind).toBe('incomplete');
    const afterFailure = await readerFor(db).listCandidates();
    expect(afterFailure.status).toMatchObject({ state: 'failed', failure: { kind: 'failed' } });
    expect(afterFailure.runs).toEqual([]);

    current = createStubWorker();
    const ok = await harness.service.startFullScreeningRun();
    expect(ok.kind).toBe('committed');    const recovered = await readerFor(db).listCandidates();
    expect(recovered.status).toMatchObject({ state: 'screened', screenedCount: 3, failure: null });
  });

  it('D: a cancelled run gives Screening failed with the cancelled outcome; earlier results stay', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    // One harness, so one clock: the cancelled marker is later than the earlier committed run.
    let current = createStubWorker();
    const harness = screeningHarness(db, { service: { startWorker: () => current.start() } });
    expect((await harness.service.startFullScreeningRun()).kind).toBe('committed');
    const held = gate();
    const controller = new AbortController();
    const worker = createStubWorker({ hold: { at: 1, until: held.wait } });
    current = worker;
    const running = harness.service.startFullScreeningRun({ signal: controller.signal });
    // The worker holds message 1 until the gate opens, so the cancel arrives mid-run.
    for (let i = 0; i < 200 && worker.startedCount() === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 1));
    }
    controller.abort();
    for (let i = 0; i < 200 && worker.cancels() === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 1));
    }
    expect(worker.cancels()).toBe(1);
    held.open();
    expect((await running).kind).toBe('cancelled');
    const data = await readerFor(db).listCandidates();
    expect(data.status).toMatchObject({ state: 'failed', failure: { kind: 'cancelled' } });
    expect(data.runs).toHaveLength(1);
  });
  it('F: an additional stored record is never falsely Screened', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    await screeningHarness(db, { idStart: 0x100000 }).service.startFullScreeningRun();
    expect((await readerFor(db).listCandidates()).status.state).toBe('screened');
    await seedCases(db, [demoCase(recId(4), 'SYN-0004')]);
    const data = await readerFor(db).listCandidates();
    expect(data.status).toMatchObject({ state: 'not-yet-screened', screenedCount: 0 });
    expect(data.status.unscreenedCount).toBe(4);
  });

  it('G: results stored under other versions give Out of date, and old results stay as stored', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    // The stored version of this run differs from the bundled configuration's version.
    await commit(db, ['screeningRuns'], async (tx) => {
      await tx
        .objectStore('screeningRuns')
        .add(screeningRun(runId(1), '2026-11-02T14:05:09.123Z', [recId(1), recId(2), recId(3)]));
    });
    const before = await dumpStores(db);
    const data = await readerFor(db).listCandidates();
    expect(data.status).toMatchObject({ state: 'out-of-date', outOfDateCount: 3 });
    expect(emptyListText(data)).toContain('earlier configuration or screener version');
    expect(await dumpStores(db)).toEqual(before);
  });

  it('a stored run with equal but wrong counters never gives Screened', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    const version = (await readerFor(db).listCandidates()).currentConfigurationVersion;
    if (version === null) throw new Error('no bundled configuration version');
    // A current-version run of three records whose two counters agree (1 and 1) but not with
    // the 3 pairs its scope requires.
    await commit(db, ['screeningRuns'], async (tx) => {
      await tx.objectStore('screeningRuns').add({
        ...screeningRun(runId(1), '2026-11-02T14:05:09.123Z', [recId(1), recId(2), recId(3)]),
        configurationVersion: version,
        pairsCompared: 1,
        expectedPairs: 1,
      });
    });
    const data = await readerFor(db).listCandidates();
    expect(data.status.state).toBe('not-yet-screened');
    expect(data.status.hasCurrentRun).toBe(false);
  });
  it('I: an empty list with incomplete coverage shows the incomplete notice, not a negative result', async () => {
    const db = await fresh.open();
    await seed(db, 2, 'other');
    await screeningHarness(db, { idStart: 0x100000 }).service.startFullScreeningRun();
    const done = await readerFor(db).listCandidates();
    expect(done.status.state).toBe('screened');
    expect(done.entries).toEqual([]);
    expect(emptyListText(done)).toBe(copy.candidatesEmptyCompleted);
    await seedCases(db, [demoCase(recId(3), 'SYN-0003', 'other')]);
    const incomplete = await readerFor(db).listCandidates();
    expect(incomplete.entries).toEqual([]);
    expect(incomplete.status.state).toBe('not-yet-screened');
    expect(emptyListText(incomplete)).toBe(
      'No candidate pairs are shown, but screening is incomplete for 3 records. This does not show that no duplicates exist.',
    );
  });

  it('J: a Read_Only_Tab cannot start screening: no worker, no write, Store_Revision unchanged', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'lock-held-elsewhere',
    };
    const worker = createStubWorker();
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    const outcome = await screeningHarness(db, { writer: readOnly, worker }).service.startFullScreeningRun();
    expect(outcome.kind).not.toBe('committed');
    expect(worker.startedCount()).toBe(0);
    expect(await dumpStores(db)).toEqual(before);
    expect(await storeRevision(db)).toBe(revision);
    // Reading the status afterwards writes nothing either.
    await readerFor(db).listCandidates({ activity: 'unconfirmed' });
    expect(await dumpStores(db)).toEqual(before);
    expect(await storeRevision(db)).toBe(revision);
  });
});