// @vitest-environment node
// Task 8.3: the real WriterCoordinator as runWrite's writer role (design 8.1, 8.2; ADS-20.1,
// ADS-20.2, ADS-20.4, ADS-20.15). Integration tests against fake-indexeddb with a
// simulated lock manager standing for the tabs of one browser profile. Every assertion
// about stored state reads the stores, markers, and revision directly. All values are
// invented synthetic fixtures.
import { describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator, type WriterCoordinator } from '../../src/coordination/index.ts';
import type { DecisionEntry, PreparedWrite, WriteKind } from '../../src/core/types.ts';
import {
  createRunWrite,
  getMetaRecord,
  type OperationMarker,
  type PnssfDatabase,
} from '../../src/storage/index.ts';
import { recId } from '../support/candidate.ts';
import { PAIR_1, decId, decisionEntry } from '../support/decision.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import { createSimulatedLockManager, flush } from '../support/lock-manager.ts';
import { countAll, withFreshIndexedDb } from '../support/storage.ts';
const fresh = withFreshIndexedDb();
function setup(db: PnssfDatabase, writer: WriterCoordinator) {
  const notified: [number, WriteKind][] = [];
  const runWrite = createRunWrite({
    db,
    writer,
    clock: createFixedStepClock('2026-11-02T14:05:09.123Z', 1000),
    ids: createSequentialIdGenerator(),
    tabSession: 'tab_demo_1',
    onCommitted: (revision, kind) => {
      notified.push([revision, kind]);
    },
  });
  return { runWrite, notified };
}
function entry(n: number): DecisionEntry {
  return decisionEntry({
    decisionEntryId: decId(n),
    pairKey: PAIR_1,
    recordIds: [recId(1), recId(2)],
    recordedAt: `2026-11-02T15:00:0${n}.000Z`,
  });
}
function plan(n: number): PreparedWrite<string> {
  return {
    kind: 'review-disposition',
    adds: [{ store: 'decisionEntries', items: [entry(n)] }],
    result: 'saved',
  };
}
async function revision(db: PnssfDatabase): Promise<number | undefined> {
  return (await getMetaRecord(db, 'storeRevision'))?.value;
}
function markers(db: PnssfDatabase): Promise<OperationMarker[]> {
  return db.getAll('operations');
}
async function expectNothingStored(db: PnssfDatabase): Promise<void> {
  const counts: Record<string, number> = await countAll(db);
  delete counts.meta;
  delete counts.operations;
  expect(Object.values(counts).every((n) => n === 0)).toBe(true);
  expect(await revision(db)).toBe(0);
}
describe('runWrite with the WriterCoordinator', () => {
  it('the Writer_Tab commits a write', async () => {
    const db = await fresh.open();
    const writer = createWriterCoordinator({ locks: createSimulatedLockManager() });
    await writer.start();
    const { runWrite, notified } = setup(db, writer);
    const result = await runWrite('review-disposition', () => Promise.resolve(plan(1)));
    expect(result).toMatchObject({ kind: 'committed', revision: 1, notified: true });
    expect(await revision(db)).toBe(1);
    expect(await db.count('decisionEntries')).toBe(1);
    expect(notified).toEqual([[1, 'review-disposition']]);
    writer.stop();
  });
  it('a second tab returns not-writer before T1: no marker, no data, no revision change', async () => {
    const db = await fresh.open();
    const locks = createSimulatedLockManager();
    const first = createWriterCoordinator({ locks });
    await first.start();
    const second = createWriterCoordinator({ locks });
    await second.start();
    const { runWrite, notified } = setup(db, second);
    const prepare = vi.fn(() => Promise.resolve(plan(1)));
    expect(await runWrite('review-disposition', prepare)).toEqual({
      kind: 'not-writer',
      reason: 'lock-held-elsewhere',
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(await markers(db)).toEqual([]);
    await expectNothingStored(db);
    expect(notified).toEqual([]);
    expect(first.role()).toBe('writer');
    first.stop();
  });
  it('a tab without Web Locks returns not-writer with reason no-web-locks', async () => {
    const db = await fresh.open();
    const writer = createWriterCoordinator({ locks: undefined });
    await writer.start();
    const { runWrite, notified } = setup(db, writer);
    expect(await runWrite('review-disposition', () => Promise.resolve(plan(1)))).toEqual({
      kind: 'not-writer',
      reason: 'no-web-locks',
    });
    expect(await markers(db)).toEqual([]);
    await expectNothingStored(db);
    expect(notified).toEqual([]);
  });
  it('a tab that has not finished start-up returns not-writer', async () => {
    const db = await fresh.open();
    const writer = createWriterCoordinator({ locks: createSimulatedLockManager() });
    const { runWrite } = setup(db, writer);
    expect(await runWrite('review-disposition', () => Promise.resolve(plan(1)))).toEqual({
      kind: 'not-writer',
      reason: 'lock-request-failed',
    });
    expect(await markers(db)).toEqual([]);
    await expectNothingStored(db);
  });
  it('after stop(), new writes are refused before T1', async () => {
    const db = await fresh.open();
    const writer = createWriterCoordinator({ locks: createSimulatedLockManager() });
    await writer.start();
    writer.stop();
    const { runWrite } = setup(db, writer);
    expect(await runWrite('review-disposition', () => Promise.resolve(plan(1)))).toEqual({
      kind: 'not-writer',
      reason: 'lock-request-failed',
    });
    expect(await markers(db)).toEqual([]);
    await expectNothingStored(db);
  });
  it('stop() during preparation: T2 never runs, the marker is recorded failed, nothing stored', async () => {
    const db = await fresh.open();
    const locks = createSimulatedLockManager();
    const writer = createWriterCoordinator({ locks });
    await writer.start();
    const { runWrite, notified } = setup(db, writer);
    const result = await runWrite('review-disposition', () => {
      writer.stop();
      return Promise.resolve(plan(1));
    });
    expect(result).toEqual({
      kind: 'not-writer',
      reason: 'lock-request-failed',
      failureRecorded: true,
    });
    const [m] = await markers(db);
    expect(m).toMatchObject({ status: 'failed', failureCause: 'unknown' });
    await expectNothingStored(db);
    expect(notified).toEqual([]);
    await flush();
    expect(locks.isHeld('pnssf-writer')).toBe(false);
  });
  it('a lock that ends during preparation: T2 never runs, nothing stored', async () => {
    const db = await fresh.open();
    const locks = createSimulatedLockManager();
    const writer = createWriterCoordinator({ locks });
    await writer.start();
    const { runWrite } = setup(db, writer);
    const result = await runWrite('review-disposition', async () => {
      locks.endHeldLock('pnssf-writer');
      await flush();
      return plan(1);
    });
    expect(result).toEqual({
      kind: 'not-writer',
      reason: 'lock-request-failed',
      failureRecorded: true,
    });
    await expectNothingStored(db);
  });
});
