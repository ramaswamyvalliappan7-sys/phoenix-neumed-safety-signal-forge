// @vitest-environment node
// Task 18.1: handover and cross-tab notification with the real runWrite on fake-indexeddb.
// A tab that is awaiting handover cannot save anything; a failing notification never affects
// a committed write; a commit hint makes another tab read the actual Store_Revision. All
// values are invented synthetic fixtures.
import { describe, expect, it, vi } from 'vitest';
import {
  createStoreChannel,
  createStoreSync,
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../src/coordination/index.ts';
import type { DecisionEntry, PreparedWrite } from '../../src/core/types.ts';
import { createRunWrite, getMetaRecord, type PnssfDatabase } from '../../src/storage/index.ts';
import { createBroadcastHub } from '../support/broadcast.ts';
import { recId } from '../support/candidate.ts';
import { PAIR_1, decId, decisionEntry } from '../support/decision.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import { createSimulatedLockManager, flush } from '../support/lock-manager.ts';
import { countAll, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

function runWriteFor(db: PnssfDatabase, writer: WriterCoordinator) {
  return createRunWrite({
    db,
    writer,
    clock: createFixedStepClock('2026-11-02T14:05:09.123Z', 1000),
    ids: createSequentialIdGenerator(),
    tabSession: 'tab_demo_1',
    onCommitted: (revision, kind) => writer.notifyCommitted(revision, kind),
  });
}
function plan(n: number): PreparedWrite<string> {
  const entry: DecisionEntry = decisionEntry({
    decisionEntryId: decId(n),
    pairKey: PAIR_1,
    recordIds: [recId(1), recId(2)],
    recordedAt: `2026-11-02T15:00:0${n}.000Z`,
  });
  return {
    kind: 'review-disposition',
    adds: [{ store: 'decisionEntries', items: [entry] }],
    result: 'saved',
  };
}
async function storeRevision(db: PnssfDatabase): Promise<number> {
  return (await getMetaRecord(db, 'storeRevision'))?.value ?? -1;
}
async function settle(): Promise<void> {
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('a tab awaiting handover cannot save anything', () => {
  it('runWrite refuses in the offered tab, stores nothing, then commits after acceptance', async () => {
    const db = await fresh.open();
    const locks = createSimulatedLockManager();
    const first = createWriterCoordinator({ locks });
    await first.start();
    const reload = vi.fn(() => Promise.resolve());
    const second = createWriterCoordinator({ locks, reloadData: reload });
    await second.start();
    first.stop();
    await flush();
    expect(second.offerAvailable()).toBe(true);

    const prepare = vi.fn(() => Promise.resolve(plan(1)));
    const refused = await createRunWrite({
      db,
      writer: second,
      clock: createFixedStepClock('2026-11-02T14:05:09.123Z', 1000),
      ids: createSequentialIdGenerator(),
      tabSession: 'tab_demo_2',
    })('review-disposition', prepare);
    expect(refused.kind).toBe('not-writer');
    expect(prepare).not.toHaveBeenCalled();
    const counts: Record<string, number> = await countAll(db);
    delete counts.meta;
    delete counts.operations;
    expect(Object.values(counts).every((n) => n === 0)).toBe(true);
    expect(await storeRevision(db)).toBe(0);

    await second.acceptWriterRole();
    expect(reload).toHaveBeenCalledTimes(1);
    const accepted = await runWriteFor(db, second)('review-disposition', () =>
      Promise.resolve(plan(1)),
    );
    expect(accepted).toMatchObject({ kind: 'committed', revision: 1 });
    first.stop();
    second.stop();
  });

  it('a write already in preparation is refused when the role is lost before commit', async () => {
    const db = await fresh.open();
    const locks = createSimulatedLockManager();
    const writer = createWriterCoordinator({ locks });
    await writer.start();
    const result = await runWriteFor(db, writer)('review-disposition', async () => {
      locks.endHeldLock('pnssf-writer');
      await flush();
      return plan(1);
    });
    expect(result.kind).toBe('not-writer');
    expect(await db.count('decisionEntries')).toBe(0);
    expect(await storeRevision(db)).toBe(0);
  });
});

describe('message delivery failure cannot affect a committed write', () => {
  it('commits and keeps the data when the channel cannot send', async () => {
    const db = await fresh.open();
    const hub = createBroadcastHub();
    const raw = hub.open();
    raw.failNextPosts(5);
    const writer = createWriterCoordinator({
      locks: createSimulatedLockManager(),
      channel: createStoreChannel(() => raw),
    });
    await writer.start();
    const result = await runWriteFor(db, writer)('review-disposition', () =>
      Promise.resolve(plan(1)),
    );
    expect(result).toMatchObject({ kind: 'committed', revision: 1 });
    expect(await db.count('decisionEntries')).toBe(1);
    expect(await storeRevision(db)).toBe(1);
    writer.stop();
  });
});

describe('a commit hint makes another tab read the actual stored revision', () => {
  it('refreshes after a real commit, ignores a forged hint, and never changes the role', async () => {
    const db = await fresh.open();
    const hub = createBroadcastHub();
    const locks = createSimulatedLockManager();
    const writer = createWriterCoordinator({
      locks,
      channel: createStoreChannel(() => hub.open()),
    });
    await writer.start();
    const reader = createWriterCoordinator({ locks });
    await reader.start();
    const readRevision = vi.fn(() => storeRevision(db));
    const changed = vi.fn();
    const sync = createStoreSync({
      channel: createStoreChannel(() => hub.open()),
      readRevision,
      isWriter: () => reader.role() === 'writer',
      onChanged: changed,
    });
    sync.start();
    await settle();
    expect(readRevision).toHaveBeenCalledTimes(1);

    hub.inject({ type: 'commit', revision: 424242, kind: 'import' });
    await settle();
    expect(readRevision).toHaveBeenCalledTimes(2);
    expect(changed).not.toHaveBeenCalled();
    expect(reader.role()).toBe('read-only');

    const result = await runWriteFor(db, writer)('review-disposition', () =>
      Promise.resolve(plan(1)),
    );
    expect(result.kind).toBe('committed');
    await settle();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(1);
    expect(reader.role()).toBe('read-only');
    sync.dispose();
    writer.stop();
    reader.stop();
  });
});
