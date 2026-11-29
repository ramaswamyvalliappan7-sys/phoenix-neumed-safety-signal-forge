// Task 14.2: status badges, banners, and the three explicit actions of the Duplicate
// candidates page, over the real CandidateReader and ScreeningService (fake-indexeddb, stub
// worker). Expected texts are literals. All data is invented.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { StartFullScreeningRun } from '../../../src/services/browser-import-service.ts';
import { createCandidateReader } from '../../../src/services/candidate-reader.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { recId } from '../../support/candidate.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { dumpStores, storeRevision } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import {
  createStubWorker,
  demoCase,
  screeningHarness,
  seedCases,
} from '../../support/screening.ts';
import { commit, marker, runId, screeningRun, withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };

afterEach(() => {
  window.location.hash = '';
});

async function tab(confirmed: boolean): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(confirmed ? WRITER_LOCK : null);
    await flush();
  });
  return writer;
}

function render14(
  writer: WriterCoordinator,
  db: PnssfDatabase,
  start: StartFullScreeningRun | null = null,
  startScreening: StartFullScreeningRun | null = null,
) {
  window.location.hash = '#/duplicate-candidates';
  const reader = createCandidateReader({
    openDatabase: () => Promise.resolve(db),
    hasher: createRecordingHasher(),
  });
  return render(
    <HashRouter>
      <App
        writer={writer}
        candidateReader={reader}
        startFullScreeningRun={start}
        startScreeningRun={startScreening}
      />
    </HashRouter>,
  );
}

const main = (): HTMLElement => screen.getByRole('main');
const button = (name: string): HTMLElement => within(main()).getByRole('button', { name });
const badge = async (): Promise<string> =>
  (await within(main()).findByText(/./, { selector: '[data-screening-badge]' })).textContent ?? '';

async function seed(db: PnssfDatabase, n = 3): Promise<void> {
  await seedCases(
    db,
    Array.from({ length: n }, (_, i) => demoCase(recId(i + 1), `SYN-000${String(i + 1)}`)),
  );
}

describe('screening status and actions on the Duplicate candidates page (task 14.2)', () => {
  it('Not yet screened: badge, banner, and the actions the Writer_Tab may use', async () => {
    const db = await fresh.open();
    await seed(db);
    const harness = screeningHarness(db, { worker: createStubWorker() });
    render14(
      await tab(true),
      db,
      (o) => harness.service.startFullScreeningRun(o),
      (o) => harness.service.startIncrementalScreeningRun(o),
    );
    expect(await badge()).toBe('Not yet screened');
    expect(main()).toHaveTextContent(
      '3 records have not been screened. The candidate list does not include pairs involving them.',
    );
    // Case C: no prior run, so no incremental scope is eligible; the full action is offered.
    expect(button('Run screening')).toBeDisabled();
    expect(main()).toHaveTextContent('Not offered: an incremental run needs every earlier record to be fully screened first. Use Run full screening.');
    expect(button('Run full screening')).toBeEnabled();
    expect(button('Retry screening')).toBeDisabled();
  });

  it('a full run ends in Screened, and Run screening is then not offered', async () => {
    const db = await fresh.open();
    await seed(db);
    const harness = screeningHarness(db);
    render14(await tab(true), db, (o) => harness.service.startFullScreeningRun(o));
    await badge();
    fireEvent.click(button('Run full screening'));
    await waitFor(() => expect(main().querySelector('[data-screening-badge]')).toHaveTextContent('Screened'));
    expect(main().querySelector('[data-screening-state="screened"]')).not.toBeNull();
    expect(button('Run screening')).toBeDisabled();
    expect(button('Retry screening')).toBeDisabled();
    expect(await db.count('screeningRuns')).toBe(1);
  });

  it('Retry screening is an explicit new request after a failed run, and recovers the status', async () => {
    const db = await fresh.open();
    await seed(db);
    let current = createStubWorker({ errorAfter: 1 });
    const harness = screeningHarness(db, { service: { startWorker: () => current.start() } });
    expect((await harness.service.startFullScreeningRun()).kind).toBe('incomplete');
    const started = current.startedCount();
    expect(started).toBe(1);
    render14(await tab(true), db, (o) => harness.service.startFullScreeningRun(o));
    await waitFor(() =>
      expect(main().querySelector('[data-screening-badge]')).toHaveTextContent('Screening failed'),
    );
    expect(button('Run screening')).toBeDisabled();
    await waitFor(() => expect(button('Retry screening')).toBeEnabled());
    // No automatic retry happened while the page was shown.
    expect(current.startedCount()).toBe(1);
    current = createStubWorker();
    fireEvent.click(button('Retry screening'));
    await waitFor(() =>
      expect(main().querySelector('[data-screening-badge]')).toHaveTextContent('Screened'),
    );
    expect(current.startedCount()).toBe(1);
    // Case D: Retry screening is a full-scope run.
    expect(current.received[0]?.scope.kind).toBe('full');
  });

  it('Read_Only_Tab: all three actions are disabled, nothing starts or is written', async () => {
    const db = await fresh.open();
    await seed(db);
    const worker = createStubWorker();
    const harness = screeningHarness(db, { worker });
    render14(await tab(false), db, (o) => harness.service.startFullScreeningRun(o));
    expect(await badge()).toBe('Not yet screened');
    for (const name of ['Run screening', 'Run full screening', 'Retry screening']) {
      expect(button(name)).toBeDisabled();
    }
    expect(main()).toHaveTextContent('Only the tab with exclusive access can start screening.');
    const before = await dumpStores(db);
    const revision = await storeRevision(db);
    fireEvent.click(button('Run full screening'));
    await flush();
    expect(worker.startedCount()).toBe(0);
    expect(await dumpStores(db)).toEqual(before);
    expect(await storeRevision(db)).toBe(revision);
  });

  it('Read_Only_Tab with an unfinished screening marker: may be running in another tab', async () => {
    const db = await fresh.open();
    await seed(db);
    await commit(db, ['operations'], async (tx) => {
      await tx.objectStore('operations').add(marker('op_s1', { kind: 'screening-run' }));
    });
    render14(await tab(false), db);
    await waitFor(() =>
      expect(main().querySelector('[data-screening-badge]')).toHaveTextContent('Screening in progress'),
    );
    expect(main()).toHaveTextContent('Screening may be running in another tab.');
  });

  it('Out of date: results from another version are labelled and the full run is offered', async () => {
    const db = await fresh.open();
    await seed(db);
    await commit(db, ['screeningRuns'], async (tx) => {
      await tx
        .objectStore('screeningRuns')
        .add(screeningRun(runId(1), '2026-11-02T14:05:09.123Z', [recId(1), recId(2), recId(3)]));
    });
    const harness = screeningHarness(db);
    render14(await tab(true), db, (o) => harness.service.startFullScreeningRun(o));
    expect(await badge()).toBe('Out of date');
    expect(main()).toHaveTextContent(
      'Some results were produced with an earlier configuration or screener version. Run a full screening to update them.',
    );
    await waitFor(() => expect(button('Run full screening')).toBeEnabled());
  });

  it('empty list with incomplete coverage never reads as a negative result', async () => {
    const db = await fresh.open();
    await seedCases(db, [
      demoCase(recId(1), 'SYN-0001'),
      demoCase(recId(2), 'SYN-0002', 'other'),
      demoCase(recId(3), 'SYN-0003', 'other'),
    ]);
    render14(await tab(true), db);
    expect(await badge()).toBe('Not yet screened');
    await waitFor(() => expect(main()).toHaveTextContent('No duplicate screening run has completed'));
    expect(main()).not.toHaveTextContent('No pair reached the Reporting_Threshold');
    expect(main()).toHaveTextContent('This does not show that no duplicates exist.');
  });

  it('Run screening is incremental after a new import when every earlier record is Screened', async () => {
    const db = await fresh.open();
    await seed(db, 3);
    const worker = createStubWorker();
    const harness = screeningHarness(db, { service: { startWorker: () => worker.start() } });
    expect((await harness.service.startFullScreeningRun()).kind).toBe('committed');
    await seedCases(db, [demoCase(recId(4), 'SYN-0004')]);
    render14(
      await tab(true),
      db,
      (o) => harness.service.startFullScreeningRun(o),
      (o) => harness.service.startIncrementalScreeningRun(o),
    );
    expect(await badge()).toBe('Not yet screened');
    await waitFor(() => expect(button('Run screening')).toBeEnabled());
    fireEvent.click(button('Run screening'));
    await waitFor(() =>
      expect(main().querySelector('[data-screening-badge]')).toHaveTextContent('Screened'),
    );
    expect(worker.received[1]?.scope.kind).toBe('batch');
    expect(await db.count('screeningRuns')).toBe(2);
  });

  it('case B: earlier records lack pair coverage and no record is new: Run screening unavailable, Run full screening available', async () => {
    const db = await fresh.open();
    await seed(db, 4);
    const version = (await createCandidateReader({ openDatabase: () => Promise.resolve(db), hasher: createRecordingHasher() }).listCandidates()).currentConfigurationVersion;
    if (version === null) throw new Error('no version');
    await commit(db, ['screeningRuns'], async (tx) => {
      await tx.objectStore('screeningRuns').add({ ...screeningRun(runId(1), '2026-11-02T14:05:09.123Z', [recId(1), recId(2)]), configurationVersion: version });
      await tx.objectStore('screeningRuns').add({ ...screeningRun(runId(2), '2026-11-02T15:05:09.123Z', [recId(3), recId(4)]), configurationVersion: version });
    });
    const worker = createStubWorker();
    const harness = screeningHarness(db, { service: { startWorker: () => worker.start() } });
    render14(
      await tab(true),
      db,
      (o) => harness.service.startFullScreeningRun(o),
      (o) => harness.service.startIncrementalScreeningRun(o),
    );
    expect(await badge()).toBe('Not yet screened');
    await waitFor(() => expect(button('Run full screening')).toBeEnabled());
    expect(button('Run screening')).toBeDisabled();
    expect(main()).toHaveTextContent('Not offered: an incremental run needs every earlier record to be fully screened first. Use Run full screening.');
  });
});