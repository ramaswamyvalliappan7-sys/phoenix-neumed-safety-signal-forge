// @vitest-environment node
// Task 18.2 storage tests for interrupted operations (design 8.3; ADS-20.12, ADS-20.13).
// The reader lists only genuine interrupted markers of other tabs. Acknowledgement changes only
// the marker status, never data, the Store_Revision, or another marker. Fake IndexedDB only.
import { describe, expect, it } from 'vitest';
import { createInterruptedOperationsReader } from '../../src/services/interrupted-operations.ts';
import {
  addImportBatch,
  addOperationMarker,
  createAcknowledgeInterruptedOperation,
  updateOperationStatus,
  type PnssfDatabase,
  type WriterRole,
} from '../../src/storage/index.ts';
import { batchId, commit, importBatch, marker, withFreshIndexedDb } from '../support/storage.ts';

const OWN = 'tab_own_session';
const OTHER = 'tab_closed_session';
const LATE = '2026-11-02T14:05:00.000Z';
const EARLY = '2026-11-01T09:00:00.000Z';
const END = '2026-11-02T14:06:00.000Z';

const WRITER: WriterRole = { role: () => 'writer', readOnlyReason: () => null };
const READ_ONLY: WriterRole = {
  role: () => 'read-only',
  readOnlyReason: () => 'lock-held-elsewhere',
};
const WRITER_WITH_REASON: WriterRole = {
  role: () => 'writer',
  readOnlyReason: () => 'lock-request-failed',
};

const { open } = withFreshIndexedDb();

/** Stores one marker per case and one committed batch, with the Store_Revision at 5. */
async function seed(db: PnssfDatabase): Promise<void> {
  await commit(db, ['meta', 'batches', 'operations'], async (tx) => {
    await tx.objectStore('meta').put({ key: 'storeRevision', value: 5 });
    await addImportBatch(tx, importBatch(batchId(1), '2026-11-02T13:00:00.000Z'));
    await addOperationMarker(
      tx,
      marker('op_late', { kind: 'import', startedAt: LATE, tabSession: OTHER }),
    );
    await addOperationMarker(
      tx,
      marker('op_early', { kind: 'screening-run', startedAt: EARLY, tabSession: OTHER }),
    );
    await addOperationMarker(
      tx,
      marker('op_own', { kind: 'import', startedAt: LATE, tabSession: OWN }),
    );
    for (const id of ['op_committed', 'op_failed', 'op_cancelled', 'op_acked']) {
      await addOperationMarker(tx, marker(id, { startedAt: EARLY, tabSession: OTHER }));
    }
  });
  await commit(db, ['operations'], async (tx) => {
    await updateOperationStatus(tx, 'op_committed', { status: 'committed', endedAt: END });
    await updateOperationStatus(tx, 'op_failed', {
      status: 'failed',
      endedAt: END,
      failureCause: 'quota',
    });
    await updateOperationStatus(tx, 'op_cancelled', {
      status: 'cancelled',
      endedAt: END,
      failureCause: 'cancelled',
    });
    await updateOperationStatus(tx, 'op_acked', { status: 'acknowledged' });
  });
}

/** Every stored item of the stores that a notice or an acknowledgement could touch. */
async function dump(db: PnssfDatabase) {
  const operations = await db.getAll('operations');
  return {
    operations: [...operations].sort((a, b) => a.operationId.localeCompare(b.operationId)),
    batches: await db.getAll('batches'),
    cases: await db.getAll('cases'),
    decisionEntries: await db.getAll('decisionEntries'),
    meta: await db.getAll('meta'),
  };
}

describe('reader of interrupted operations (task 18.2)', () => {
  it('lists only started markers of other tabs, earliest first, with three fields each', async () => {
    const db = await open();
    await seed(db);
    const read = createInterruptedOperationsReader({
      openDatabase: () => Promise.resolve(db),
      ownTabSession: OWN,
    });
    expect(await read()).toEqual([
      { operationId: 'op_early', kind: 'screening-run', startedAt: EARLY },
      { operationId: 'op_late', kind: 'import', startedAt: LATE },
    ]);
  });

  it('never lists the active operation of this tab, nor committed, failed, cancelled, or acknowledged markers', async () => {
    const db = await open();
    await seed(db);
    const read = createInterruptedOperationsReader({
      openDatabase: () => Promise.resolve(db),
      ownTabSession: OWN,
    });
    const ids = (await read()).map((item) => item.operationId);
    expect(ids).not.toContain('op_own');
    expect(ids).not.toContain('op_committed');
    expect(ids).not.toContain('op_failed');
    expect(ids).not.toContain('op_cancelled');
    expect(ids).not.toContain('op_acked');
  });
});

describe('acknowledgement of an interrupted operation (task 18.2)', () => {
  it('changes only the status of the acknowledged marker and no other stored item', async () => {
    const db = await open();
    await seed(db);
    const before = await dump(db);
    const acknowledge = createAcknowledgeInterruptedOperation({
      openDatabase: () => Promise.resolve(db),
      writer: WRITER,
    });
    expect(await acknowledge('op_late')).toEqual({ kind: 'acknowledged' });
    const after = await dump(db);
    const expected = before.operations.map((m) =>
      m.operationId === 'op_late' ? { ...m, status: 'acknowledged' } : m,
    );
    expect(after.operations).toEqual(expected);
    expect(after.batches).toEqual(before.batches);
    expect(after.cases).toEqual(before.cases);
    expect(after.decisionEntries).toEqual(before.decisionEntries);
    expect(after.meta).toEqual(before.meta);
    expect(after.meta.find((r) => r.key === 'storeRevision')).toEqual({
      key: 'storeRevision',
      value: 5,
    });
  });

  it('a repeated acknowledgement reports the state and changes nothing', async () => {
    const db = await open();
    await seed(db);
    const acknowledge = createAcknowledgeInterruptedOperation({
      openDatabase: () => Promise.resolve(db),
      writer: WRITER,
    });
    await acknowledge('op_late');
    const once = await dump(db);
    expect(await acknowledge('op_late')).toEqual({ kind: 'already-acknowledged' });
    expect(await dump(db)).toEqual(once);
  });

  it('refuses committed, failed, cancelled, previously acknowledged, and unknown markers, changing nothing', async () => {
    const db = await open();
    await seed(db);
    const before = await dump(db);
    const acknowledge = createAcknowledgeInterruptedOperation({
      openDatabase: () => Promise.resolve(db),
      writer: WRITER,
    });
    for (const id of ['op_committed', 'op_failed', 'op_cancelled', 'op_missing']) {
      expect(await acknowledge(id), id).toEqual({ kind: 'refused' });
    }
    expect(await dump(db)).toEqual(before);
    // The previously acknowledged marker stays acknowledged and is the only status of its kind.
    expect((await db.get('operations', 'op_acked'))?.status).toBe('acknowledged');
  });

  it('refuses without a confirmed writer role and changes nothing', async () => {
    const db = await open();
    await seed(db);
    const before = await dump(db);
    const readOnly = createAcknowledgeInterruptedOperation({
      openDatabase: () => Promise.resolve(db),
      writer: READ_ONLY,
    });
    expect(await readOnly('op_late')).toEqual({
      kind: 'not-writer',
      reason: 'lock-held-elsewhere',
    });
    const inconsistent = createAcknowledgeInterruptedOperation({
      openDatabase: () => Promise.resolve(db),
      writer: WRITER_WITH_REASON,
    });
    expect(await inconsistent('op_late')).toEqual({
      kind: 'not-writer',
      reason: 'lock-request-failed',
    });
    expect(await dump(db)).toEqual(before);
  });

  it('acknowledges several interrupted markers one by one, and the reader then lists none', async () => {
    const db = await open();
    await seed(db);
    const acknowledge = createAcknowledgeInterruptedOperation({
      openDatabase: () => Promise.resolve(db),
      writer: WRITER,
    });
    expect(await acknowledge('op_early')).toEqual({ kind: 'acknowledged' });
    expect(await acknowledge('op_late')).toEqual({ kind: 'acknowledged' });
    const read = createInterruptedOperationsReader({
      openDatabase: () => Promise.resolve(db),
      ownTabSession: OWN,
    });
    expect(await read()).toEqual([]);
  });
});

describe('writer role lost while the database opens (task 18.2)', () => {
  it('refuses, changes no marker, and leaves the Store_Revision unchanged', async () => {
    const db = await open();
    await seed(db);
    const before = await dump(db);
    let confirmed = true;
    const revocable: WriterRole = {
      role: () => (confirmed ? 'writer' : 'read-only'),
      readOnlyReason: () => (confirmed ? null : 'newer-version-opened'),
    };
    let release: () => void = () => undefined;
    const pendingOpen = new Promise<PnssfDatabase>((resolve) => {
      release = () => resolve(db);
    });
    const acknowledge = createAcknowledgeInterruptedOperation({
      openDatabase: () => pendingOpen,
      writer: revocable,
    });
    const outcome = acknowledge('op_late');
    // The role was confirmed when the call started; it is revoked while openDatabase() is pending.
    confirmed = false;
    release();
    expect(await outcome).toEqual({ kind: 'not-writer', reason: 'newer-version-opened' });
    expect(await dump(db)).toEqual(before);
    expect((await db.get('meta', 'storeRevision'))?.value).toBe(5);
    expect((await db.get('operations', 'op_late'))?.status).toBe('started');
  });
});
