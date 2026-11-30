// @vitest-environment node
// Task 20.1 runtime proof that an export reads the Local_Store only through read-only
// transactions. The source check in tests/unit/run-write-source.test.ts is not treated as proof.
// Every transaction the database opens is observed at the IDBDatabase level (explicit and the
// implicit ones of shortcut calls), with its requested and its actual mode. All data is invented.
import 'fake-indexeddb/auto';
import { IDBDatabase } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_TYPES, type ExportType } from '../../src/core/exports/index.ts';
import { readExportSnapshot, type ExportStoreName } from '../../src/services/export-snapshot.ts';
import type { ExportRequest } from '../../src/services/export-service.ts';
import { exportFixture, exportHarness, mustDownload } from '../support/export.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ALL_EXPORT_STORES: ExportStoreName[] = [
  'cases',
  'validationRuns',
  'findings',
  'screeningRuns',
  'candidatePairs',
  'screeningConfigs',
  'decisionEntries',
  'reviewerComments',
];

/** Observes every transaction opened from now on; returns the requested and the actual modes. */
function observeTransactions() {
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
  return {
    spy,
    opened: () =>
      spy.mock.calls.map((call, index) => ({
        stores: ([] as string[]).concat(call[0] as string | string[]),
        requestedMode: call[1],
        actualMode: (spy.mock.results[index]?.value as { mode?: string } | undefined)?.mode,
      })),
  };
}

function request(type: ExportType): ExportRequest {
  return type === 'reviewer-comments' ? { type, includeHumanComments: true } : { type };
}

/** A writer lock that fails the test if anything asks for it. */
function stubWriterLock() {
  const locks = {
    request: vi.fn(() => Promise.reject(new Error('the writer lock must not be requested'))),
    query: vi.fn(),
  };
  vi.stubGlobal('navigator', { locks });
  return locks;
}

describe('the export snapshot transaction', () => {
  it('is one read-only transaction over the meta store and the requested stores', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    const locks = stubWriterLock();
    const observed = observeTransactions();
    const snapshot = await readExportSnapshot(db, ALL_EXPORT_STORES);
    const opened = observed.opened();
    expect(opened).toHaveLength(1);
    expect(opened[0]?.requestedMode).toBe('readonly');
    expect(opened[0]?.actualMode).toBe('readonly');
    expect(opened[0]?.stores.slice().sort()).toEqual(['meta', ...ALL_EXPORT_STORES].sort());
    expect(snapshot.storeRevision).toBe(revision);
    expect(locks.request).not.toHaveBeenCalled();
    // Nothing was modified: not an item, not the Store_Revision, not an operation marker.
    expect(await dumpStores(db)).toEqual(before);
    expect(await storeRevision(db)).toBe(revision);
  });

  it('returns stored items unchanged and does not touch the stores it did not request', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const observed = observeTransactions();
    const snapshot = await readExportSnapshot(db, ['decisionEntries']);
    expect(snapshot.stores.decisionEntries).toEqual(await db.getAll('decisionEntries'));
    expect(observed.opened()[0]?.stores.slice().sort()).toEqual(['decisionEntries', 'meta']);
    expect(Object.keys(snapshot.stores)).toEqual(['decisionEntries']);
  });
});

describe('every export at runtime', () => {
  it('opens only read-only transactions, one per export, and needs no writer lock', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    const markersBefore = await db.getAll('operations');
    const locks = stubWriterLock();
    const observed = observeTransactions();
    const h = exportHarness(db);
    for (const type of EXPORT_TYPES) mustDownload(await h.service.exportCsv(request(type)));
    // A refusal path opens no transaction at all.
    expect(await h.service.exportCsv({ type: 'reviewer-comments' })).toEqual({
      kind: 'refused-comments-not-enabled',
    });
    const opened = observed.opened();
    expect(opened).toHaveLength(EXPORT_TYPES.length);
    for (const transaction of opened) {
      expect(transaction.requestedMode).toBe('readonly');
      expect(transaction.actualMode).toBe('readonly');
      expect(transaction.stores).toContain('meta');
    }
    expect(
      opened.some((t) => t.requestedMode === 'readwrite' || t.actualMode === 'readwrite'),
    ).toBe(false);
    expect(locks.request).not.toHaveBeenCalled();
    expect(h.downloads).toHaveLength(EXPORT_TYPES.length);
    expect(await dumpStores(db)).toEqual(before);
    expect(await storeRevision(db)).toBe(revision);
    expect(await db.getAll('operations')).toEqual(markersBefore);
  });

  it('opens only read-only transactions on the refusal and failure paths too', async () => {
    const db = await fresh.open();
    await exportFixture(db);
    // A strong match in a stored rationale makes the decision export refuse.
    const [entry] = await db.getAll('decisionEntries');
    if (entry === undefined) throw new Error('fixture has no decision entry');
    await db.add('decisionEntries', {
      ...entry,
      decisionEntryId: 'dec_00000000-0000-4000-8000-000000000999',
      rationale: 'Patient MRN 0000000',
    });
    const before = await dumpStores(db);
    const observed = observeTransactions();
    const h = exportHarness(db, {
      download: () => {
        throw new Error('blocked');
      },
    });
    expect((await h.service.exportCsv({ type: 'decision-history' })).kind).toBe('refused-privacy');
    expect(await h.service.exportCsv({ type: 'validation-report' })).toEqual({
      kind: 'failed',
      reason: 'download-failed',
    });
    const opened = observed.opened();
    expect(opened).toHaveLength(2);
    for (const transaction of opened) {
      expect(transaction.requestedMode).toBe('readonly');
      expect(transaction.actualMode).toBe('readonly');
    }
    expect(await dumpStores(db)).toEqual(before);
  });
});
