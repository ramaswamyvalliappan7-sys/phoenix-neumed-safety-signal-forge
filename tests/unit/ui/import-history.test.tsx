// Component and integration tests for "Previously Imported Files" on the Import page. The real
// ImportService, ScreeningService (stub worker) and BatchReader run over fake-indexeddb with the
// shipped synthetic sample files; stub readers check the loading, unavailable and read-failure
// states. The section only reads the stored Import_Batches; nothing here writes through it.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { BatchId, IsoUtc } from '../../../src/core/types.ts';
import {
  createBatchReader,
  type BatchListEntry,
  type BatchReader,
} from '../../../src/services/batch-reader.ts';
import { createBrowserServices } from '../../../src/services/browser-import-service.ts';
import type { ImportService } from '../../../src/services/import-service.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { newestFirst } from '../../../src/ui/ImportHistory.tsx';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../../support/fakes.ts';
import { REFERENCE_DATE } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { createStubWorker } from '../../support/screening.ts';
import { withFreshIndexedDb } from '../../support/storage.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const D1 = 'duplicate-sample-set-1-first-import.csv';
const D2 = 'duplicate-sample-set-2-second-import.csv';
const I1 = 'intake-sample-1-validation-categories.csv';
const I2 = 'intake-sample-2-privacy-examples.csv';
const fresh = withFreshIndexedDb();

afterEach(() => {
  window.location.hash = '';
});

async function confirmedWriter(): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(WRITER_LOCK);
    await flush();
  });
  return writer;
}

function sample(name: string): File {
  const text = readFileSync(path.join(root, 'public/samples', name), 'utf8');
  return new File([text], name, { type: 'text/csv' });
}

function renderApp(
  writer: WriterCoordinator,
  importService: ImportService | null,
  batchReader: BatchReader | null,
  screenAfterImport: Parameters<typeof App>[0]['screenAfterImport'] = null,
) {
  window.location.hash = '#/import';
  return render(
    <HashRouter>
      <App
        writer={writer}
        importService={importService}
        screenAfterImport={screenAfterImport}
        batchReader={batchReader}
      />
    </HashRouter>,
  );
}

/** A tab's real services and BatchReader over the one test database (a new "page load"). */
async function loadTab() {
  const writer = await confirmedWriter();
  let db: Promise<PnssfDatabase> | null = null;
  const openDatabase = () => (db ??= fresh.open());
  const worker = createStubWorker();
  const services = createBrowserServices({
    writer,
    clock: createFixedStepClock(),
    ids: createSequentialIdGenerator(),
    hasher: createRecordingHasher(),
    startWorker: worker.start,
    openDatabase,
  });
  const batchReader = createBatchReader({ openDatabase });
  const view = renderApp(writer, services.importService, batchReader, services.screenAfterImport);
  fireEvent.change(screen.getByRole('textbox', { name: copy.importReferenceDateLabel }), {
    target: { value: REFERENCE_DATE },
  });
  return { view, db: () => openDatabase() };
}

function history(): HTMLElement {
  return screen.getByRole('region', { name: copy.importHistoryHeading });
}

function totals(batches: number, cases: number): string {
  return `Recorded import batches: ${String(batches)}. Stored cases in these batches: ${String(cases)}.`;
}

/** Each body row as [file name cell text, cases stored]. */
function rows(): [string, string][] {
  const table = within(history()).getByRole('table', { name: copy.importHistoryTableCaption });
  return [...table.querySelectorAll('tbody tr')].map((row) => {
    const cells = row.querySelectorAll('th, td');
    return [cells[0]?.textContent ?? '', cells[3]?.textContent ?? ''];
  });
}

function statusRegion(): HTMLElement {
  return screen.getByRole('status', { name: copy.statusBarLabel });
}

async function importFile(name: string) {
  fireEvent.change(screen.getByLabelText(copy.importFileLabel), {
    target: { files: [sample(name)] },
  });
  fireEvent.click(screen.getByRole('button', { name: copy.importButton }));
  await waitFor(() => expect(statusRegion()).toHaveTextContent(/Duplicate screening finished/), {
    timeout: 15000,
  });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: copy.importButton })).toBeEnabled(),
  );
}

describe('Previously Imported Files: states', () => {
  it('shows the empty state for an empty Local_Store, below the import form', async () => {
    await loadTab();
    await waitFor(() => expect(history()).toHaveTextContent(copy.importHistoryEmpty));
    expect(within(history()).queryByRole('table')).toBeNull();
    const main = screen.getByRole('main');
    const form = within(main).getByRole('form', { name: copy.importFormLabel });
    expect(form.compareDocumentPosition(history()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(history()).toHaveTextContent(copy.importHistoryFilesNote);
  });

  it('says the history is unavailable when there is no BatchReader', async () => {
    renderApp(await confirmedWriter(), null, null);
    expect(history()).toHaveTextContent(copy.importHistoryUnavailable);
  });

  it('shows a loading state, then a read failure as an alert, without other content', async () => {
    let reject: (reason: unknown) => void = () => undefined;
    const reader: BatchReader = {
      listBatches: () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    };
    renderApp(await confirmedWriter(), null, reader);
    await waitFor(() => expect(history()).toHaveTextContent(copy.importHistoryLoading));
    await act(async () => {
      await flush();
      reject(new Error('SYN-SECRET stored text'));
      await flush();
    });
    const alert = await within(history()).findByRole('alert');
    expect(alert).toHaveTextContent(copy.importHistoryReadFailed);
    expect(document.body.textContent).not.toContain('SYN-SECRET');
  });

  it('is not read again after an import that was not committed', async () => {
    const listBatches = vi.fn<BatchReader['listBatches']>(() =>
      Promise.resolve({
        batches: [],
        totalCases: 0,
        casesWithoutBatch: 0,
        casesWithUnlistedBatch: 0,
      }),
    );
    const importCaseFile = vi.fn<ImportService['importCaseFile']>(() =>
      Promise.resolve({ kind: 'refused', reason: 'invalid-configuration', message: 'refused' }),
    );
    renderApp(await confirmedWriter(), { importCaseFile }, { listBatches });
    await waitFor(() => expect(history()).toHaveTextContent(copy.importHistoryEmpty));
    fireEvent.change(screen.getByRole('textbox', { name: copy.importReferenceDateLabel }), {
      target: { value: REFERENCE_DATE },
    });
    fireEvent.change(screen.getByLabelText(copy.importFileLabel), {
      target: { files: [sample(D2)] },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.importButton }));
    await waitFor(() => expect(importCaseFile).toHaveBeenCalledTimes(1));
    await act(async () => {
      await flush();
    });
    expect(listBatches).toHaveBeenCalledTimes(1);
    expect(within(history()).queryByRole('table')).toBeNull();
  });
});

describe('Previously Imported Files: the four sample files (real services)', () => {
  it('lists each import newest first, keeps earlier batches, and survives navigation and reload', async () => {
    const first = await loadTab();

    await importFile(D1);
    await waitFor(() => expect(history()).toHaveTextContent(totals(1, 16)));
    expect(rows()).toEqual([[`${D1}${copy.importHistoryLatest}`, '16']]);

    await importFile(D2);
    await waitFor(() => expect(history()).toHaveTextContent(totals(2, 18)));
    expect(rows()).toEqual([
      [`${D2}${copy.importHistoryLatest}`, '2'],
      [D1, '16'],
    ]);

    await importFile(I1);
    await waitFor(() => expect(history()).toHaveTextContent(totals(3, 21)));
    expect(rows()[0]).toEqual([`${I1}${copy.importHistoryLatest}`, '3']);

    await importFile(I2);
    await waitFor(() => expect(history()).toHaveTextContent(totals(4, 23)));
    expect(rows()).toEqual([
      [`${I2}${copy.importHistoryLatest}`, '2'],
      [I1, '3'],
      [D2, '2'],
      [D1, '16'],
    ]);
    // The rejected privacy row is documented in the Import_Report, not in the history.
    const report = screen.getByRole('region', { name: copy.reportHeading });
    expect(
      within(report).getByRole('region', { name: copy.reportCountsHeading }),
    ).toHaveTextContent(`${copy.reportCasesRejected}1`);
    expect(report).toHaveTextContent('PRIVACY-STRONG-REJECTED');

    // Identical content again: warned, cancelled, no additional batch.
    fireEvent.change(screen.getByLabelText(copy.importFileLabel), {
      target: { files: [sample(D1)] },
    });
    fireEvent.click(screen.getByRole('button', { name: copy.importButton }));
    const warning = await screen.findByRole(
      'region',
      { name: copy.importRepeatHeading },
      {
        timeout: 15000,
      },
    );
    fireEvent.click(within(warning).getByRole('button', { name: copy.importRepeatCancel }));
    await waitFor(() => expect(statusRegion()).toHaveTextContent(copy.importRepeatCancelled));
    expect(history()).toHaveTextContent(totals(4, 23));
    expect(rows()).toHaveLength(4);
    expect(await (await first.db()).getAll('batches')).toHaveLength(4);

    // Away to the Batches page (through the history link) and back.
    fireEvent.click(within(history()).getByRole('link', { name: copy.importHistoryBatchesLink }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(copy.navBatches),
    );
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    fireEvent.click(within(nav).getByRole('link', { name: 'Import' }));
    await waitFor(() => expect(history()).toHaveTextContent(totals(4, 23)));
    expect(rows()).toHaveLength(4);

    // A reload: a new page with new services over the same stored data.
    first.view.unmount();
    await loadTab();
    await waitFor(() => expect(history()).toHaveTextContent(totals(4, 23)));
    expect(rows().map(([name]) => name)).toEqual([`${I2}${copy.importHistoryLatest}`, I1, D2, D1]);
  }, 60_000);
});

describe('newestFirst', () => {
  const entry = (id: number, importedAt: IsoUtc | null): BatchListEntry => ({
    batchId: `bat_00000000-0000-4000-8000-${id.toString(16).padStart(12, '0')}` as BatchId,
    fileName: 'synthetic.csv',
    importedAt,
    storedCaseCount: 1,
    recordedCaseCount: 1,
  });
  it('orders by import time descending, then Batch_ID descending, missing times last', () => {
    const a = entry(1, '2026-11-02T10:00:00.000Z');
    const b = entry(2, '2026-11-03T10:00:00.000Z');
    const c = entry(3, '2026-11-03T10:00:00.000Z');
    const d = entry(4, null);
    expect(newestFirst([d, a, b, c]).map((e) => e.batchId)).toEqual([
      c.batchId,
      b.batchId,
      a.batchId,
      d.batchId,
    ]);
  });
});
