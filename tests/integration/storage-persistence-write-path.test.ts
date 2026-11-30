// @vitest-environment node
// Task 18.4: the persistent-storage request follows only a confirmed commit (design 8.4;
// ADS-15.13, ADS-15.17) and never touches the Local_Store. Integration tests against
// fake-indexeddb with the real runWrite. Limits: fake-indexeddb and a fake StorageManager;
// no real browser decides persistence here.
import { describe, expect, it, vi } from 'vitest';
import type { PreparedWrite, WriteKind } from '../../src/core/types.ts';
import {
  PreparationCancelled,
  PreparationFailed,
  createRunWrite,
  getMetaRecord,
  type PnssfDatabase,
  type WriterRole,
} from '../../src/storage/index.ts';
import { createPersistenceMonitor } from '../../src/services/platform/storage-persistence.ts';
import { recId } from '../support/candidate.ts';
import { PAIR_1, decId, decisionEntry } from '../support/decision.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const WRITER: WriterRole = { role: () => 'writer', readOnlyReason: () => null };
const READ_ONLY: WriterRole = {
  role: () => 'read-only',
  readOnlyReason: () => 'lock-held-elsewhere',
};

function plan(n: number): PreparedWrite<string> {
  const entry = decisionEntry({
    decisionEntryId: decId(n),
    pairKey: PAIR_1,
    recordIds: [recId(1), recId(2)],
    recordedAt: `2026-11-02T15:00:0${n}.000Z`,
  });
  return {
    kind: 'review-disposition' as WriteKind,
    adds: [{ store: 'decisionEntries', items: [entry] }],
    result: 'saved',
  };
}

function tab(
  db: PnssfDatabase,
  writer: WriterRole,
  onCommitted: () => void,
  idStart = 1,
  session = 'tab_demo_1',
) {
  return createRunWrite({
    db,
    writer,
    clock: createFixedStepClock('2026-11-02T14:05:09.123Z', 1000),
    ids: createSequentialIdGenerator(idStart),
    tabSession: session,
    onCommitted,
  });
}

function fakeStorage(persist = true) {
  const persisted = vi.fn(() => Promise.resolve(false));
  const request = vi.fn(() => Promise.resolve(persist));
  return { manager: { persisted, persist: request }, persisted, request };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe('persistence request after writes', () => {
  it('asks once after the first commit, never again, and changes nothing in the store', async () => {
    const db = await fresh.open();
    const { manager, persisted, request } = fakeStorage();
    const monitor = createPersistenceMonitor(manager);
    const runWrite = tab(db, WRITER, () => monitor.noteCommitted());

    expect((await runWrite('review-disposition', () => Promise.resolve(plan(1)))).kind).toBe(
      'committed',
    );
    await settle();
    expect(monitor.status()).toBe('persistent');
    expect(request).toHaveBeenCalledTimes(1);
    const markersAfterFirst = await db.getAll('operations');
    const revisionAfterFirst = (await getMetaRecord(db, 'storeRevision'))?.value;
    expect(revisionAfterFirst).toBe(1);
    expect(markersAfterFirst).toHaveLength(1);

    expect((await runWrite('review-disposition', () => Promise.resolve(plan(2)))).kind).toBe(
      'committed',
    );
    await settle();
    expect(persisted).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    // Exactly one further marker and one further revision: persistence added none.
    expect(await db.getAll('operations')).toHaveLength(2);
    expect((await getMetaRecord(db, 'storeRevision'))?.value).toBe(2);
  });

  it('does not ask after a refused writer role', async () => {
    const db = await fresh.open();
    const { manager, persisted, request } = fakeStorage();
    const monitor = createPersistenceMonitor(manager);
    const runWrite = tab(db, READ_ONLY, () => monitor.noteCommitted());
    expect((await runWrite('review-disposition', () => Promise.resolve(plan(1)))).kind).toBe(
      'not-writer',
    );
    await settle();
    expect(persisted).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(monitor.status()).toBe('not-checked');
  });

  it.each([
    ['a failed preparation', () => Promise.reject(new PreparationFailed('worker-error'))],
    ['a cancelled preparation', () => Promise.reject(new PreparationCancelled())],
  ])('does not ask after %s', async (_name, prepare) => {
    const db = await fresh.open();
    const { manager, persisted, request } = fakeStorage();
    const monitor = createPersistenceMonitor(manager);
    const runWrite = tab(db, WRITER, () => monitor.noteCommitted());
    const result = await runWrite('review-disposition', prepare);
    expect(result.kind).not.toBe('committed');
    await settle();
    expect(persisted).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not ask after an aborted transaction (duplicate key)', async () => {
    const db = await fresh.open();
    const first = fakeStorage();
    const firstMonitor = createPersistenceMonitor(first.manager);
    await tab(db, WRITER, () => firstMonitor.noteCommitted())('review-disposition', () =>
      Promise.resolve(plan(1)),
    );
    await settle();
    const second = fakeStorage();
    const secondMonitor = createPersistenceMonitor(second.manager);
    const result = await tab(db, WRITER, () => secondMonitor.noteCommitted())(
      'review-disposition',
      () => Promise.resolve(plan(1)),
    );
    expect(result.kind).toBe('aborted');
    await settle();
    expect(second.persisted).not.toHaveBeenCalled();
    expect(second.request).not.toHaveBeenCalled();
  });

  it('does not ask after a stale write', async () => {
    const db = await fresh.open();
    const otherDb = await fresh.open();
    const other = fakeStorage();
    const otherMonitor = createPersistenceMonitor(other.manager);
    const staleTab = fakeStorage();
    const staleMonitor = createPersistenceMonitor(staleTab.manager);
    const otherWrite = tab(otherDb, WRITER, () => otherMonitor.noteCommitted(), 100, 'tab_demo_b');
    const staleWrite = tab(db, WRITER, () => staleMonitor.noteCommitted(), 1, 'tab_demo_a');
    // The other tab commits while this tab is still preparing, so its revision is out of date.
    const result = await staleWrite('review-disposition', async () => {
      await otherWrite('review-disposition', () => Promise.resolve(plan(1)));
      return plan(2);
    });
    expect(result.kind).toBe('stale');
    await settle();
    expect(other.request).toHaveBeenCalledTimes(1);
    expect(staleTab.persisted).not.toHaveBeenCalled();
    expect(staleTab.request).not.toHaveBeenCalled();
  });

  it('a refused request leaves the store, markers, and revision untouched', async () => {
    const db = await fresh.open();
    const { manager } = fakeStorage(false);
    const monitor = createPersistenceMonitor(manager);
    const runWrite = tab(db, WRITER, () => monitor.noteCommitted());
    await runWrite('review-disposition', () => Promise.resolve(plan(1)));
    await settle();
    expect(monitor.status()).toBe('refused');
    expect(await db.getAll('operations')).toHaveLength(1);
    expect((await getMetaRecord(db, 'storeRevision'))?.value).toBe(1);
    expect(await db.count('decisionEntries')).toBe(1);
  });
});

describe('start-up observation and the Local_Store', () => {
  it('reads persisted() at start-up without touching the store, then requests once on the first commit', async () => {
    const db = await fresh.open();
    const persisted = vi.fn(() => Promise.resolve(false));
    const request = vi.fn(() => Promise.resolve(true));
    const monitor = createPersistenceMonitor({ persisted, persist: request });
    monitor.observe();
    await settle();
    expect(monitor.status()).toBe('not-persistent');
    expect(request).not.toHaveBeenCalled();
    expect(await db.getAll('operations')).toHaveLength(0);
    expect((await getMetaRecord(db, 'storeRevision'))?.value).toBe(0);
    expect(await db.count('decisionEntries')).toBe(0);

    const runWrite = tab(db, WRITER, () => monitor.noteCommitted());
    expect((await runWrite('review-disposition', () => Promise.resolve(plan(1)))).kind).toBe(
      'committed',
    );
    await settle();
    expect(persisted).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(monitor.status()).toBe('persistent');
    expect(await db.getAll('operations')).toHaveLength(1);
    expect((await getMetaRecord(db, 'storeRevision'))?.value).toBe(1);
  });

  it('an already persistent store is never asked again after a commit', async () => {
    const db = await fresh.open();
    const request = vi.fn(() => Promise.resolve(true));
    const monitor = createPersistenceMonitor({
      persisted: () => Promise.resolve(true),
      persist: request,
    });
    monitor.observe();
    const runWrite = tab(db, WRITER, () => monitor.noteCommitted());
    await runWrite('review-disposition', () => Promise.resolve(plan(1)));
    await settle();
    expect(request).not.toHaveBeenCalled();
    expect(monitor.status()).toBe('persistent');
  });
});
