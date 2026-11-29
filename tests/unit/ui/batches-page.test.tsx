// Component tests for the Batches page (task 13.2; design 3 "Batch provenance", 12.4;
// ADS-1.5, ADS-1.6, INT-1.6, INT-9.3, INT-9.5). Most tests use the real BatchReader over
// fake-indexeddb with invented batches and cases; stub readers check the loading and
// read-failure states. Every value is synthetic.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import type { BatchId, IsoUtc, RecordId } from '../../../src/core/types.ts';
import { createBatchReader, type BatchReader } from '../../../src/services/batch-reader.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import type { WriterStatusSource } from '../../../src/ui/StatusBar.tsx';
import { dumpStores } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import {
  batchId,
  caseRecord,
  commit,
  importBatch,
  withFreshIndexedDb,
} from '../../support/storage.ts';

const fresh = withFreshIndexedDb();

const T1: IsoUtc = '2026-11-02T14:05:09.123Z';
const T2: IsoUtc = '2026-11-03T08:00:00.000Z';
const SAME_NAME = 'synthetic-demo-cases.csv';
// Ordered so that code-unit order differs from insertion order.
const B_LATE: BatchId = batchId(0x01);
const B_TIE_HIGH: BatchId = batchId(0xf2);
const B_TIE_LOW: BatchId = batchId(0xa1);
const B_REDACTED: BatchId = batchId(0x33);
const B_UNLISTED: BatchId = batchId(0x77);

function rec(n: number): RecordId {
  return `rec_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

async function seed(db: PnssfDatabase): Promise<void> {
  await commit(db, ['batches', 'cases'], async (tx) => {
    const batches = tx.objectStore('batches');
    await batches.add(importBatch(B_LATE, T2, { fileName: SAME_NAME, storedCaseCount: 1 }));
    await batches.add(importBatch(B_TIE_HIGH, T1, { fileName: SAME_NAME, storedCaseCount: 2 }));
    await batches.add(importBatch(B_TIE_LOW, T1, { fileName: SAME_NAME, storedCaseCount: 3 }));
    await batches.add(importBatch(B_REDACTED, T2, { fileName: '[REDACTED]', storedCaseCount: 1 }));
    const cases = tx.objectStore('cases');
    // Two records share a Case_Reference across batches; they stay separate.
    await cases.add(caseRecord(rec(1), 'SYN-0001', B_TIE_LOW, T1));
    await cases.add(caseRecord(rec(2), 'SYN-0002', B_TIE_LOW, T1));
    await cases.add(caseRecord(rec(3), 'SYN-0003', B_TIE_LOW, T1));
    await cases.add(caseRecord(rec(4), 'SYN-0001', B_TIE_HIGH, T1));
    // B_TIE_HIGH recorded 2 at import but only 1 record carries it: the difference is shown.
    await cases.add(caseRecord(rec(5), 'SYN-0001', B_LATE, T2));
    await cases.add(caseRecord(rec(6), 'SYN-0006', B_REDACTED, T2));
    await cases.add(caseRecord(rec(7), 'SYN-0007', undefined, undefined));
    await cases.add(caseRecord(rec(8), 'SYN-0008', B_UNLISTED, T2));
  });
}

function realReader(): BatchReader {
  return createBatchReader({ openDatabase: () => fresh.open() });
}

function idleWriter(): WriterStatusSource {
  return createWriterCoordinator({ locks: createManualLockManager() });
}

async function readOnlyWriter(): Promise<WriterStatusSource> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(null);
    await flush();
  });
  return writer;
}

function renderAt(hash: string, reader: BatchReader | null, writer = idleWriter()) {
  window.location.hash = hash;
  return render(
    <HashRouter>
      <App writer={writer} batchReader={reader} />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

afterEach(() => {
  window.location.hash = '';
});

async function table(): Promise<HTMLElement> {
  return within(main()).findByRole('table', { name: copy.batchesTableCaption });
}

function rows(tableElement: HTMLElement): string[][] {
  return [...tableElement.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''),
  );
}
describe('Batches page (ADS-1.6)', () => {
  it('is reachable from the navigation and has the page heading', async () => {
    const db = await fresh.open();
    await seed(db);
    renderAt('', realReader());
    fireEvent.click(screen.getByRole('link', { name: copy.navBatches }));
    expect(window.location.hash).toBe('#/batches');
    expect(screen.getByRole('heading', { level: 1, name: 'Batches' })).toBeInTheDocument();
    await table();
  });

  it('lists every Import_Batch with Batch_ID, timestamp, screened name, and stored case count', async () => {
    const db = await fresh.open();
    await seed(db);
    renderAt('#/batches', realReader());
    const t = await table();
    expect(
      within(t)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      'Batch_ID',
      'Import timestamp (UTC)',
      'Case_File name (as stored after privacy screening)',
      'Stored cases',
    ]);
    // Import time ascending; equal times by Batch_ID (code-unit order).
    expect(rows(t)).toEqual([
      [B_TIE_LOW, T1, SAME_NAME, '3'],
      [B_TIE_HIGH, T1, SAME_NAME, '1Recorded at import: 2'],
      [B_LATE, T2, SAME_NAME, '1'],
      [B_REDACTED, T2, `[REDACTED]${copy.caseValueRedacted}`, '1'],
    ]);
    expect(
      within(main()).getByText('Stored Import_Batches: 4. Stored records: 8.'),
    ).toBeInTheDocument();
    // Three batches share a file name and are never merged.
    expect(within(t).getAllByText(SAME_NAME)).toHaveLength(3);
    // Records without a stored batch are counted apart, never attributed to a batch.
    expect(
      within(main()).getByText(
        'Stored records without a Batch_ID (shown as "Batch unknown" on the Cases page): 1. They are not counted in any batch.',
      ),
    ).toBeInTheDocument();
    expect(
      within(main()).getByText(
        'Stored records whose Batch_ID names no stored Import_Batch: 1. They are not counted in any batch.',
      ),
    ).toBeInTheDocument();
    const time = within(t).getAllByText(T1)[0];
    expect(time?.tagName).toBe('TIME');
    expect(time).toHaveAttribute('datetime', T1);
  });

  it('shows a redacted file name only as the placeholder, as text', async () => {
    const db = await fresh.open();
    await seed(db);
    renderAt('#/batches', realReader());
    const t = await table();
    const redactedRow = within(t).getByRole('rowheader', { name: B_REDACTED }).closest('tr');
    if (redactedRow === null) throw new Error('row missing');
    expect(within(redactedRow).getByText('[REDACTED]')).toBeInTheDocument();
    expect(within(redactedRow).getByText(copy.caseValueRedacted)).toBeInTheDocument();
  });

  it('renders stored text as text, never as markup', async () => {
    const db = await fresh.open();
    const markup = '<img src=x onerror="alert(1)">.csv';
    await commit(db, ['batches', 'cases'], async (tx) => {
      await tx
        .objectStore('batches')
        .add(importBatch(B_LATE, T1, { fileName: markup, storedCaseCount: 1 }));
      await tx.objectStore('cases').add(caseRecord(rec(1), 'SYN-0001', B_LATE, T1));
    });
    renderAt('#/batches', realReader());
    const t = await table();
    expect(within(t).getByText(markup)).toBeInTheDocument();
    expect(t.querySelector('img')).toBeNull();
  });

  it('shows neutral labels for missing stored metadata', async () => {
    const db = await fresh.open();
    await commit(db, ['batches'], async (tx) => {
      const legacy = { ...importBatch(B_LATE, T1), fileName: '' } as Record<string, unknown>;
      delete legacy.storedCaseCount;
      await tx.objectStore('batches').add(legacy as never);
    });
    renderAt('#/batches', realReader());
    const t = await table();
    expect(rows(t)).toEqual([
      [B_LATE, T1, copy.batchesFileNameNotRecorded, `0${copy.batchesRecordedCountMissing}`],
    ]);
  });

  it('shows the empty-store message with a link to import', async () => {
    renderAt('#/batches', realReader());
    expect(await within(main()).findByText(copy.batchesEmpty)).toBeInTheDocument();
    expect(within(main()).getByRole('link', { name: copy.casesEmptyLink })).toHaveAttribute(
      'href',
      '#/import',
    );
    expect(within(main()).queryByRole('table')).toBeNull();
  });

  it('shows the loading state, then a neutral read-failure message without error details', async () => {
    let reject: (error: unknown) => void = () => undefined;
    const reader: BatchReader = {
      listBatches: () =>
        new Promise((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
    };
    renderAt('#/batches', reader);
    expect(within(main()).getByText(copy.batchesLoading)).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      await flush();
      reject(new Error('SYN-SECRET-FILE.csv could not be read'));
      await flush();
    });
    expect(await within(main()).findByRole('alert')).toHaveTextContent(copy.batchesReadFailed);
    expect(main()).not.toHaveTextContent('SYN-SECRET-FILE');
  });

  it('without a reader, says that storage is unavailable', () => {
    renderAt('#/batches', null);
    expect(within(main()).getByRole('alert')).toHaveTextContent(copy.batchesUnavailable);
  });

  it('works in a Read_Only_Tab, has no controls, and never opens a read-write transaction', async () => {
    const db = await fresh.open();
    await seed(db);
    const before = await dumpStores(db);
    const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
    renderAt('#/batches', realReader(), await readOnlyWriter());
    await table();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls.some((call) => call[1] === 'readwrite')).toBe(false);
    expect(within(main()).queryByRole('button')).toBeNull();
    expect(within(main()).queryByRole('textbox')).toBeNull();
    spy.mockRestore();
    expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));
  });
});
