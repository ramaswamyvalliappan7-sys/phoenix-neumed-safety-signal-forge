// Task 14.1: cancellation and failure handling of Screening_Runs (design 5.10, 5.11, 8.2;
// ADS-2.6, ADS-2.8, ADS-2.10, ADS-14.7, ADS-20.7). Every record is an invented synthetic
// case. The worker is the controllable stub of tests/support/screening.ts and the stall and
// cancel timers are manual, so no test waits 2 or 30 real seconds.
import { describe, expect, it, vi } from 'vitest';
import {
  SCREENING_CANCEL_GRACE_MS,
  SCREENING_STALL_TIMEOUT_MS,
  STORED_PAIR_LIMIT,
} from '../../src/core/screening/index.ts';
import {
  incompleteText,
  type ScreeningOutcome,
  type ScreeningStatusEvent,
} from '../../src/services/screening-service.ts';
import type { OperationMarker, PnssfDatabase } from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { recId } from '../support/candidate.ts';
import { dumpStores, gate, storeRevision } from '../support/import.ts';
import {
  createManualTimers,
  createStubWorker,
  demoCase,
  screeningHarness,
  seedCases,
  type StubWorkerOptions,
} from '../support/screening.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

const S1 = demoCase(recId(1), 'SYN-0001');
const S2 = demoCase(recId(2), 'SYN-0002');
const S3 = demoCase(recId(3), 'SYN-0003');
const O4 = demoCase(recId(4), 'SYN-0004', 'other');

/** Never resolves: the stub stops delivering at this message (a stalled worker). */
const NEVER = new Promise<void>(() => undefined);

function mustCommit(o: ScreeningOutcome): Extract<ScreeningOutcome, { kind: 'committed' }> {
  if (o.kind !== 'committed') throw new Error(`expected committed, got ${o.kind}`);
  return o;
}

function withoutOperations(d: Record<string, unknown[]>): Record<string, unknown[]> {
  const copyOf = { ...d };
  delete copyOf.operations;
  return copyOf;
}

/** Four stored cases and one committed earlier run, as the "previous results". */
async function withEarlierRun() {
  const db = await fresh.open();
  await seedCases(db, [S1, S2, S3, O4]);
  const earlier = mustCommit(
    await screeningHarness(db, { idStart: 0x900000 }).service.startFullScreeningRun(),
  );
  return { db, earlier, before: await dumpStores(db), revision: await storeRevision(db) };
}

async function screeningMarkers(db: PnssfDatabase): Promise<OperationMarker[]> {
  return (await db.getAll('operations')).filter(
    (m) => m.kind === 'screening-run' && m.status !== 'committed',
  );
}

async function expectNothingSaved(
  db: PnssfDatabase,
  before: Record<string, unknown[]>,
  revision: number | undefined,
): Promise<void> {
  expect(withoutOperations(await dumpStores(db))).toEqual(withoutOperations(before));
  expect(await storeRevision(db)).toBe(revision);
}

function setup(
  db: PnssfDatabase,
  worker: StubWorkerOptions,
  service: { storedPairLimit?: number } = {},
) {
  const timers = createManualTimers();
  const h = screeningHarness(db, {
    worker: createStubWorker(worker),
    service: { scheduleTimeout: timers.schedule, ...service },
  });
  return { h, timers };
}

describe('Task 14.1 demonstration defaults (design 14, E2 and E7)', () => {
  it('uses a 5,000 stored-pair limit, a 30-second stall timeout, and a 2-second cancel grace', () => {
    expect(STORED_PAIR_LIMIT).toBe(5000);
    expect(SCREENING_STALL_TIMEOUT_MS).toBe(30_000);
    expect(SCREENING_CANCEL_GRACE_MS).toBe(2_000);
    expect(incompleteText('pair-limit', STORED_PAIR_LIMIT)).toBe(
      'More pairs reached the Reporting_Threshold than this demonstration can store (limit 5,000). No result was saved. Earlier results are unchanged.',
    );
    expect(incompleteText('stall', STORED_PAIR_LIMIT)).toBe(copy.screeningStalled);
    expect(incompleteText('worker-error', STORED_PAIR_LIMIT)).toBe(copy.screeningIncomplete);
    expect(incompleteText('count-mismatch', STORED_PAIR_LIMIT)).toBe(copy.screeningIncomplete);
    expect(copy.screeningCancelled).toBe(
      'Screening cancelled. No result was saved. Earlier results are unchanged and are labelled with their run date.',
    );
    expect(copy.screeningNoAutomaticRetry).toBe(
      'Screening is not retried automatically. Use Retry screening.',
    );
  });
});

describe('Cancel screening (design 5.10, "Cancellation")', () => {
  it('stops at the next chunk boundary, saves nothing, and marks the operation cancelled', async () => {
    const { db, earlier, before, revision } = await withEarlierRun();
    const release = gate();
    const { h, timers } = setup(db, { hold: { at: 1, until: release.wait } });
    const controller = new AbortController();
    const events: ScreeningStatusEvent[] = [];
    const pending = h.service.startFullScreeningRun({
      signal: controller.signal,
      onStatus: (e) => events.push(e),
    });
    await vi.waitFor(() => {
      expect(h.worker.delivered).toHaveLength(1);
    });
    // The stall timer runs with the default 30 seconds while the run is in progress.
    expect(timers.pending()).toEqual([SCREENING_STALL_TIMEOUT_MS]);
    // Earlier results stay readable during the run (ADS-2.10).
    expect(await db.get('screeningRuns', earlier.run.screeningRunId)).toEqual(earlier.run);
    controller.abort();
    expect(h.worker.cancels()).toBe(1);
    // The stall timer is replaced by the 2-second cancel grace timer.
    expect(timers.pending()).toEqual([SCREENING_CANCEL_GRACE_MS]);
    release.open();
    const outcome = await pending;
    expect(outcome).toMatchObject({
      kind: 'cancelled',
      message: copy.screeningCancelled,
      write: { kind: 'cancelled', failureRecorded: true },
    });
    expect(h.worker.delivered.at(-1)).toMatchObject({ kind: 'stopped', reason: 'cancelled' });
    expect(h.worker.terminated()).toBe(1);
    expect(timers.pending()).toEqual([]);
    expect(events.at(-1)).toEqual({ kind: 'cancelled', message: copy.screeningCancelled });
    await expectNothingSaved(db, before, revision);
    expect(await screeningMarkers(db)).toMatchObject([
      { status: 'cancelled', failureCause: 'cancelled' },
    ]);
    expect(h.notified).toEqual([]);
    expect(h.service.isRunning()).toBe(false);
  });

  it('terminates a worker that has not stopped 2 seconds after the cancel', async () => {
    const { db, before, revision } = await withEarlierRun();
    const { h, timers } = setup(db, { hold: { at: 1, until: NEVER }, onCancel: 'ignore' });
    const controller = new AbortController();
    const pending = h.service.startFullScreeningRun({ signal: controller.signal });
    await vi.waitFor(() => {
      expect(h.worker.delivered).toHaveLength(1);
    });
    controller.abort();
    expect(h.worker.terminated()).toBe(0);
    expect(timers.fire(SCREENING_CANCEL_GRACE_MS)).toBe(true);
    const outcome = await pending;
    expect(outcome).toMatchObject({ kind: 'cancelled', message: copy.screeningCancelled });
    expect(h.worker.terminated()).toBe(1);
    await expectNothingSaved(db, before, revision);
    expect(await screeningMarkers(db)).toMatchObject([
      { status: 'cancelled', failureCause: 'cancelled' },
    ]);
  });

  it('a cancel requested before the worker starts starts no worker and saves nothing', async () => {
    const { db, before, revision } = await withEarlierRun();
    const { h } = setup(db, {});
    const controller = new AbortController();
    controller.abort();
    const outcome = await h.service.startFullScreeningRun({ signal: controller.signal });
    expect(outcome.kind).toBe('cancelled');
    expect(h.worker.startedCount()).toBe(0);
    await expectNothingSaved(db, before, revision);
    expect(await screeningMarkers(db)).toMatchObject([{ status: 'cancelled' }]);
  });

  it('a cancel during the last message still saves nothing, even when done arrives', async () => {
    const { db, before, revision } = await withEarlierRun();
    const { h } = setup(db, { onCancel: 'ignore' });
    const controller = new AbortController();
    const outcome = await h.service.startFullScreeningRun({
      signal: controller.signal,
      onStatus: (e) => {
        if (e.kind === 'progress' && e.evaluated === e.expected) controller.abort();
      },
    });
    expect(h.worker.delivered.at(-1)).toMatchObject({ kind: 'done' });
    expect(outcome.kind).toBe('cancelled');
    await expectNothingSaved(db, before, revision);
  });

  it('a worker error after the cancel is still reported as cancelled', async () => {
    const { db, before, revision } = await withEarlierRun();
    const release = gate();
    const { h } = setup(db, {
      hold: { at: 1, until: release.wait },
      onCancel: 'ignore',
      // Message 1 is delivered (and ignored) after the release; the error follows it.
      errorAfter: 2,
    });
    const controller = new AbortController();
    const pending = h.service.startFullScreeningRun({ signal: controller.signal });
    await vi.waitFor(() => {
      expect(h.worker.delivered).toHaveLength(1);
    });
    controller.abort();
    release.open();
    expect((await pending).kind).toBe('cancelled');
    await expectNothingSaved(db, before, revision);
  });
});

describe('Screening failures (design 5.10, "Failure recovery")', () => {
  it('stall: no worker message for 30 seconds fails the run with "Screening stopped responding"', async () => {
    const { db, before, revision } = await withEarlierRun();
    const { h, timers } = setup(db, { hold: { at: 1, until: NEVER } });
    const events: ScreeningStatusEvent[] = [];
    const pending = h.service.startFullScreeningRun({ onStatus: (e) => events.push(e) });
    await vi.waitFor(() => {
      expect(h.worker.delivered).toHaveLength(1);
    });
    // One stall timer at a time, re-armed after each message.
    expect(timers.pending()).toEqual([SCREENING_STALL_TIMEOUT_MS]);
    expect(timers.fire(SCREENING_STALL_TIMEOUT_MS)).toBe(true);
    const outcome = await pending;
    expect(outcome).toMatchObject({
      kind: 'incomplete',
      cause: 'stall',
      message: copy.screeningStalled,
      write: { kind: 'preparation-failed', failureCause: 'stall', failureRecorded: true },
    });
    expect(h.worker.terminated()).toBe(1);
    expect(events.at(-1)).toEqual({ kind: 'failed', message: copy.screeningStalled });
    await expectNothingSaved(db, before, revision);
    expect(await screeningMarkers(db)).toMatchObject([{ status: 'failed', failureCause: 'stall' }]);
  });

  it('a stall timer that fires before the first message also fails the run', async () => {
    const { db, before, revision } = await withEarlierRun();
    const { h, timers } = setup(db, { hold: { at: 0, until: NEVER } });
    const pending = h.service.startFullScreeningRun();
    await vi.waitFor(() => {
      expect(timers.pending()).toEqual([SCREENING_STALL_TIMEOUT_MS]);
    });
    timers.fire(SCREENING_STALL_TIMEOUT_MS);
    expect(await pending).toMatchObject({ kind: 'incomplete', cause: 'stall' });
    await expectNothingSaved(db, before, revision);
  });

  it('stored-pair limit reported by the worker: the limit message, nothing saved', async () => {
    const { db, before, revision } = await withEarlierRun();
    // S1, S2, S3 give three listed pairs; a limit of 2 is exceeded.
    const { h } = setup(db, {}, { storedPairLimit: 2 });
    const outcome = await h.service.startFullScreeningRun();
    expect(h.worker.received[0]?.storedPairLimit).toBe(2);
    expect(h.worker.delivered.at(-1)).toMatchObject({ kind: 'stopped', reason: 'pair-limit' });
    expect(outcome).toMatchObject({
      kind: 'incomplete',
      cause: 'pair-limit',
      message: incompleteText('pair-limit', 2),
      write: { kind: 'preparation-failed', failureCause: 'pair-limit' },
    });
    expect(h.worker.terminated()).toBe(1);
    await expectNothingSaved(db, before, revision);
    expect(await screeningMarkers(db)).toMatchObject([
      { status: 'failed', failureCause: 'pair-limit' },
    ]);
  });

  it('stored-pair limit enforced on the main thread when a worker sends too many pairs', async () => {
    const { db, before, revision } = await withEarlierRun();
    // The worker is told the default limit; the main thread checks a limit of 2.
    const timers = createManualTimers();
    const worker = createStubWorker({
      transform: (m) => m,
    });
    const start = worker.start;
    const h = screeningHarness(db, {
      worker: {
        ...worker,
        start: () => {
          const port = start();
          return {
            ...port,
            postMessage: (message) => {
              port.postMessage(
                message.kind === 'start' ? { ...message, storedPairLimit: 5000 } : message,
              );
            },
          };
        },
      },
      service: { scheduleTimeout: timers.schedule, storedPairLimit: 2 },
    });
    const outcome = await h.service.startFullScreeningRun();
    expect(worker.delivered.some((m) => (m as { kind: string }).kind === 'candidates')).toBe(true);
    expect(outcome).toMatchObject({ kind: 'incomplete', cause: 'pair-limit' });
    await expectNothingSaved(db, before, revision);
  });

  it('the default limit is sent to the worker', async () => {
    const { db } = await withEarlierRun();
    const { h } = setup(db, {});
    mustCommit(await h.service.startFullScreeningRun());
    expect(h.worker.received[0]?.storedPairLimit).toBe(STORED_PAIR_LIMIT);
  });

  it('a stopped message the main thread did not ask for is a sequence mismatch', async () => {
    const { db, before, revision } = await withEarlierRun();
    const { h } = setup(db, {
      transform: (m) => [
        { kind: 'stopped', runId: (m[0] as { runId: string }).runId, reason: 'cancelled' },
      ],
    });
    expect(await h.service.startFullScreeningRun()).toMatchObject({
      kind: 'incomplete',
      cause: 'count-mismatch',
      message: copy.screeningIncomplete,
    });
    await expectNothingSaved(db, before, revision);
  });

  it('messages after a failure are ignored and nothing is retried automatically', async () => {
    const { db, before, revision } = await withEarlierRun();
    const { h } = setup(db, { transform: (m) => [42, ...m] });
    expect((await h.service.startFullScreeningRun()).kind).toBe('incomplete');
    // Let every remaining stub message arrive; none may restart or change anything.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(h.worker.startedCount()).toBe(1);
    expect(h.worker.terminated()).toBe(1);
    await expectNothingSaved(db, before, revision);
    expect(await screeningMarkers(db)).toHaveLength(1);
  });

  it('the next explicit run after a failure commits normally', async () => {
    const { db, before } = await withEarlierRun();
    const { h, timers } = setup(db, { hold: { at: 1, until: NEVER } });
    const pending = h.service.startFullScreeningRun();
    await vi.waitFor(() => {
      expect(h.worker.delivered).toHaveLength(1);
    });
    timers.fire(SCREENING_STALL_TIMEOUT_MS);
    expect((await pending).kind).toBe('incomplete');
    const again = screeningHarness(db, { idStart: 0x700000 });
    mustCommit(await again.service.startFullScreeningRun());
    expect(await db.count('screeningRuns')).toBe(before.screeningRuns.length + 1);
  });
});
