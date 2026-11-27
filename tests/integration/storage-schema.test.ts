// @vitest-environment node
// Task 8.1: IndexedDB schema version 1 of database `pnssf` (design, "Data Models";
// scientific lead decisions Q1 to Q4). Runs against fake-indexeddb with one fresh
// in-memory database per test. Expected key paths are written out independently here.
import { describe, expect, it } from 'vitest';
import { copy } from '../../src/ui/copy.ts';
import {
  addStoredCase,
  getMetaRecord,
  getStoredCase,
  openPnssfDatabase,
  PNSSF_DB_NAME,
  PNSSF_SCHEMA_VERSION,
} from '../../src/storage/index.ts';
import { recId } from '../support/candidate.ts';
import { ALL_STORES, caseRecord, commit, countAll, withFreshIndexedDb } from '../support/storage.ts';

const EXPECTED: Record<string, { keyPath: string | string[]; indexes: Record<string, string> }> = {
  meta: { keyPath: 'key', indexes: {} },
  operations: { keyPath: 'operationId', indexes: { by_status: 'status' } },
  batches: { keyPath: 'batchId', indexes: { by_importedAt: 'importedAt' } },
  cases: {
    keyPath: 'recordId',
    indexes: {
      by_batchId: 'batchId',
      by_caseReference: 'caseReference.text',
      by_importedAt: 'importedAt',
    },
  },
  importReports: { keyPath: 'reportId', indexes: { by_createdAt: 'createdAt' } },
  validationRuns: { keyPath: 'validationRunId', indexes: { by_createdAt: 'createdAt' } },
  findings: {
    keyPath: 'findingId',
    indexes: {
      by_recordId: 'recordId',
      by_validationRunId: 'validationRunId',
      by_ruleId: 'ruleId',
    },
  },
  reviewerComments: { keyPath: 'commentId', indexes: { by_recordId: 'recordId' } },
  screeningConfigs: { keyPath: 'configurationVersion', indexes: {} },
  screeningRuns: { keyPath: 'screeningRunId', indexes: { by_finishedAt: 'finishedAt' } },
  candidatePairs: {
    keyPath: ['runId', 'pairKey'],
    indexes: { by_pairKey: 'pairKey', by_runId: 'runId' },
  },
  decisionEntries: {
    keyPath: 'decisionEntryId',
    indexes: { by_pairKey: 'pairKey', by_recordedAt: 'recordedAt' },
  },
  aiSuggestions: { keyPath: 'id', indexes: { by_subject: 'subject' } },
  humanDecisions: { keyPath: 'id', indexes: { by_subject: 'subject' } },
};

const db = withFreshIndexedDb();

describe('schema version 1 of database pnssf', () => {
  it('is named pnssf and opens at version 1 on first creation', async () => {
    expect(PNSSF_DB_NAME).toBe('pnssf');
    expect(PNSSF_SCHEMA_VERSION).toBe(1);
    const conn = await db.open();
    expect(conn.name).toBe('pnssf');
    expect(conn.version).toBe(1);
    const listed = await indexedDB.databases();
    expect(listed).toEqual([{ name: 'pnssf', version: 1 }]);
  });

  it('has exactly the 14 documented object stores', async () => {
    const conn = await db.open();
    expect([...conn.objectStoreNames].sort()).toEqual([...ALL_STORES].sort());
    expect(Object.keys(EXPECTED).sort()).toEqual([...ALL_STORES].sort());
    expect(conn.objectStoreNames.length).toBe(14);
  });

  it.each(Object.entries(EXPECTED))(
    'store %s has the documented primary key and exactly the documented indexes',
    async (name, expected) => {
      const conn = await db.open();
      const tx = conn.transaction(name as (typeof ALL_STORES)[number], 'readonly');
      const store = tx.objectStore(name as (typeof ALL_STORES)[number]);
      expect(store.keyPath).toEqual(expected.keyPath);
      expect(store.autoIncrement).toBe(false);
      expect([...store.indexNames].sort()).toEqual(Object.keys(expected.indexes).sort());
      for (const [indexName, keyPath] of Object.entries(expected.indexes)) {
        const index = store.index(indexName as never) as unknown as {
          keyPath: unknown;
          unique: boolean;
          multiEntry: boolean;
        };
        expect(index.keyPath).toBe(keyPath);
        expect(index.unique).toBe(false);
        expect(index.multiEntry).toBe(false);
      }
      await tx.done;
    },
  );

  it('uses the compound primary key [runId, pairKey] for candidatePairs (decision Q1)', async () => {
    const conn = await db.open();
    const store = conn.transaction('candidatePairs').objectStore('candidatePairs');
    expect(store.keyPath).toEqual(['runId', 'pairKey']);
  });

  it('creates meta storeRevision 0 and schemaVersion 1 and nothing else (decision Q4)', async () => {
    const conn = await db.open();
    expect(await conn.getAll('meta')).toEqual([
      { key: 'schemaVersion', value: 1 },
      { key: 'storeRevision', value: 0 },
    ]);
    expect(await getMetaRecord(conn, 'storeRevision')).toEqual({ key: 'storeRevision', value: 0 });
    expect(await getMetaRecord(conn, 'schemaVersion')).toEqual({ key: 'schemaVersion', value: 1 });
  });

  it('starts with every store other than meta empty', async () => {
    const conn = await db.open();
    const counts = await countAll(conn);
    for (const store of ALL_STORES) expect(counts[store]).toBe(store === 'meta' ? 2 : 0);
  });
});

describe('reopening and connection lifecycle', () => {
  it('reopening keeps saved records and does not recreate the schema or the meta entries', async () => {
    const first = await db.open();
    const saved = caseRecord(recId(1), 'DEMO-0001', undefined, undefined);
    await commit(first, ['cases'], (tx) => addStoredCase(tx, saved));
    first.close();
    const second = await db.open();
    expect(second.version).toBe(1);
    expect(await getStoredCase(second, recId(1))).toEqual(saved);
    const counts = await countAll(second);
    expect(counts.cases).toBe(1);
    expect(counts.meta).toBe(2);
    expect(await getMetaRecord(second, 'storeRevision')).toEqual({
      key: 'storeRevision',
      value: 0,
    });
  });

  it('a closed connection refuses further transactions', async () => {
    const conn = await db.open();
    conn.close();
    expect(() => conn.transaction('cases')).toThrow();
  });

  it('closes itself on versionchange so a newer version is not blocked, and keeps the data', async () => {
    let notified = 0;
    const conn = await db.open({ onVersionChange: () => (notified += 1) });
    const saved = caseRecord(recId(2), 'DEMO-0002', undefined, undefined);
    await commit(conn, ['cases'], (tx) => addStoredCase(tx, saved));

    // Simulates another tab opening a later version. This test-only upgrade adds nothing.
    let blocked = false;
    const newer = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('pnssf', 2);
      request.onblocked = () => (blocked = true);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('the newer version did not open'));
    });
    expect(blocked).toBe(false);
    expect(notified).toBe(1);
    expect(() => conn.transaction('cases')).toThrow();
    expect(newer.version).toBe(2);
    const stored = await new Promise<unknown>((resolve, reject) => {
      const request = newer.transaction('cases').objectStore('cases').get(recId(2));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('read failed'));
    });
    expect(stored).toEqual(saved);
    newer.close();

    // The version 1 application refuses to open the newer database instead of changing it.
    await expect(openPnssfDatabase()).rejects.toMatchObject({ name: 'VersionError' });
  });

  it('the version-change notice text is defined for the later interface (task 18.2)', () => {
    expect(copy.versionChangeNotice).toBe(
      'A newer version of the application was opened in another tab. Reload this tab.',
    );
  });
});
