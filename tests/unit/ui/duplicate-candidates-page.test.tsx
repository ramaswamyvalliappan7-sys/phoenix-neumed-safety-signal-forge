// Task 11.4: component and integration tests of the Duplicate candidates page (design 5.8,
// 5.10, 5.11, 5.12, 12.4, 12.6; ADS-5.12, ADS-6.3, ADS-7.3, ADS-7.4, ADS-7.9, ADS-7.11,
// ADS-7.13, ADS-8.9, ADS-12.4, ADS-12.5). The page reads through the real CandidateReader
// over fake-indexeddb; full runs use the real ScreeningService with the stub worker that
// runs the real pure pipeline. Expected values are literals from the accepted
// Duplicate_Sample_Set documentation, never produced by the page. All data is invented.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { StoredCase } from '../../../src/core/types.ts';
import type { StartFullScreeningRun } from '../../../src/services/browser-import-service.ts';
import {
  createCandidateReader,
  type CandidateReader,
} from '../../../src/services/candidate-reader.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { recId } from '../../support/candidate.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { dumpStores, gate } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { form, reviewHarness } from '../../support/review.ts';
import {
  GOLDEN_LISTED,
  GOLDEN_RETENTION_TEXT,
  goldenRanking,
  importSampleSet,
} from '../../support/sample-set.ts';
import {
  createStubWorker,
  demoCase,
  screeningHarness,
  seedCases,
  type StubWorker,
} from '../../support/screening.ts';
import { storedCase } from '../../support/stored-case.ts';
import { withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const SCORE_LABEL = 'Heuristic similarity score (not a probability)';
const DISCLAIMER =
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.';

// Independent literal of the Screening failed banner after a worker error (design 5.11).
const WORKER_ERROR_BANNER_WRITER =
  'The last screening run did not finish (the screening worker reported an error). No result was saved. Earlier results are unchanged. Screening is not retried automatically. Use Retry screening.';
const WORKER_ERROR_BANNER = `${WORKER_ERROR_BANNER_WRITER} Only the tab with exclusive access can start screening.`;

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

async function readOnlyWriter(): Promise<WriterCoordinator> {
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

function readerFor(db: PnssfDatabase): CandidateReader {
  return createCandidateReader({
    openDatabase: () => Promise.resolve(db),
    hasher: createRecordingHasher(),
  });
}

function renderPage(
  writer: WriterCoordinator,
  reader: CandidateReader | null,
  startFullScreeningRun: StartFullScreeningRun | null = null,
) {
  window.location.hash = '#/duplicate-candidates';
  return render(
    <HashRouter>
      <App writer={writer} candidateReader={reader} startFullScreeningRun={startFullScreeningRun} />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

function statusRegion(): HTMLElement {
  return screen.getByRole('status', { name: copy.statusBarLabel });
}

function startButton(): HTMLElement {
  return within(main()).getByRole('button', { name: copy.startFullScreeningRun });
}

async function listTable(): Promise<HTMLElement> {
  return within(main()).findByRole('table', { name: copy.candidatesTableCaption });
}

function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole('row').slice(1);
}

/** The cells of a table row, keyed by column header text. */
function rowByColumn(table: HTMLElement, row: HTMLElement): Map<string, HTMLElement> {
  const headers = [...table.querySelectorAll('thead th')].map((th) => th.textContent ?? '');
  const cells = [...row.children] as HTMLElement[];
  return new Map(headers.map((h, i) => [h, cells[i] as HTMLElement]));
}

function cell(cells: Map<string, HTMLElement>, header: string): HTMLElement {
  const found = cells.get(header);
  if (found === undefined) throw new Error(`no column ${header}`);
  return found;
}

function pointsText(tenths: number): string {
  return `${String(Math.floor(tenths / 10))}.${String(tenths % 10)} points`;
}

function serviceStart(harness: ReturnType<typeof screeningHarness>): StartFullScreeningRun {
  return (options) => harness.service.startFullScreeningRun(options);
}

async function seedSimilar(db: PnssfDatabase, n = 3): Promise<StoredCase[]> {
  const cases = Array.from({ length: n }, (_, i) =>
    demoCase(recId(i + 1), `SYN-000${String(i + 1)}`),
  );
  await seedCases(db, cases);
  return cases;
}

describe('Duplicate candidates page: statements, heading, and control', () => {
  it('shows the exact scientific limitation statements, heading, banner, and control', async () => {
    const db = await fresh.open();
    renderPage(await readOnlyWriter(), readerFor(db));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Duplicate candidates' }),
    ).toBeInTheDocument();
    const statement = within(main()).getByRole('region', { name: 'About duplicate screening' });
    const items = within(statement)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toEqual([
      'Duplicate screening compares individual case records with each other. It is case-level comparison and is not aggregate pharmacovigilance safety signal detection.',
      'Similarity between two records does not show that a product caused an event, does not show that the recorded information is medically correct, and is not a clinical or medical conclusion.',
      'The Heuristic similarity score (not a probability) is an unvalidated demonstration heuristic computed by fixed rules. The score is not a probability, and its bands are not classifications.',
      'Every listed pair is a pair for human review, not a conclusion that the two records describe the same case. No record is merged, changed, or removed.',
    ]);
    expect(screen.getByRole('region', { name: copy.bannerLabel })).toHaveTextContent(DISCLAIMER);
    expect(within(main()).getByRole('region', { name: copy.fullRunHeading })).toBeInTheDocument();
    expect(startButton()).toBeInTheDocument();
    expect(await within(main()).findByText(copy.candidatesNoCases)).toBeInTheDocument();
    expect(main().textContent).not.toMatch(/no duplicates found/i);
  });

  it('is reachable from the primary navigation', async () => {
    const db = await fresh.open();
    window.location.hash = '#/import';
    render(
      <HashRouter>
        <App writer={await readOnlyWriter()} candidateReader={readerFor(db)} />
      </HashRouter>,
    );
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    fireEvent.click(within(nav).getByRole('link', { name: 'Duplicate candidates' }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Duplicate candidates' }),
    ).toBeInTheDocument();
    expect(await within(main()).findByText(copy.candidatesNoCases)).toBeInTheDocument();
  });
});

describe('Duplicate candidates page: empty and problem states', () => {
  it('empty database', async () => {
    const db = await fresh.open();
    renderPage(await readOnlyWriter(), readerFor(db));
    expect(await within(main()).findByText(copy.candidatesNoCases)).toBeInTheDocument();
    expect(within(main()).queryByText(copy.candidatesEmptyCompleted)).toBeNull();
    expect(within(main()).queryByText(copy.candidatesNoRun)).toBeNull();
  });

  it('cases stored but no completed screening run', async () => {
    const db = await fresh.open();
    await seedSimilar(db);
    renderPage(await readOnlyWriter(), readerFor(db));
    expect(await within(main()).findByText(copy.candidatesNoRun)).toBeInTheDocument();
    expect(within(main()).queryByText(copy.candidatesEmptyCompleted)).toBeNull();
  });

  it('completed run with no pair at the Reporting_Threshold: the ADS-7.9 message only', async () => {
    const db = await fresh.open();
    await seedCases(db, [demoCase(recId(1), 'SYN-0001'), demoCase(recId(2), 'SYN-0002', 'other')]);
    const outcome = await screeningHarness(db).service.startFullScreeningRun();
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    expect(outcome.candidateCount).toBe(0);
    renderPage(await readOnlyWriter(), readerFor(db));
    expect(
      await within(main()).findByText(
        'No pair reached the Reporting_Threshold under the current Screening_Configuration. This does not show that no duplicates exist.',
      ),
    ).toBeInTheDocument();
    expect(within(main()).queryByText(copy.candidatesNoRun)).toBeNull();
    expect(within(main()).queryByRole('table')).toBeNull();
    expect(main().textContent).not.toMatch(/no duplicates found/i);
  });

  it('an incomplete screening attempt is reported and never shown as complete', async () => {
    const db = await fresh.open();
    await seedSimilar(db);
    const failed = await screeningHarness(db, {
      worker: createStubWorker({ errorAfter: 1 }),
    }).service.startFullScreeningRun();
    expect(failed.kind).toBe('incomplete');
    renderPage(await readOnlyWriter(), readerFor(db));
    expect(await within(main()).findByText(WORKER_ERROR_BANNER)).toBeInTheDocument();
    expect(within(main()).getByText(copy.candidatesNoRun)).toBeInTheDocument();
    expect(within(main()).queryByText(copy.candidatesEmptyCompleted)).toBeNull();
    expect(within(main()).queryByRole('table')).toBeNull();
  });

  it('incomplete screening for some records: the incomplete empty wording', async () => {
    const db = await fresh.open();
    await seedCases(db, [demoCase(recId(1), 'SYN-0001'), demoCase(recId(2), 'SYN-0002', 'other')]);
    const outcome = await screeningHarness(db).service.startFullScreeningRun();
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    await seedCases(db, [demoCase(recId(3), 'SYN-0003', 'other')]);
    renderPage(await readOnlyWriter(), readerFor(db));
    expect(
      await within(main()).findByText(
        'No candidate pairs are shown, but screening is incomplete for 3 records. This does not show that no duplicates exist.',
      ),
    ).toBeInTheDocument();
    expect(within(main()).queryByText(copy.candidatesEmptyCompleted)).toBeNull();
  });

  it('a data-read failure shows a fixed message and never the error text', async () => {
    const reader: CandidateReader = {
      listCandidates: () =>
        Promise.reject(
          new Error('secret rec_00000000-0000-4000-8000-000000000001 SYN-9999 at x.ts:1'),
        ),
    };
    renderPage(await readOnlyWriter(), reader);
    expect(await within(main()).findByRole('alert')).toHaveTextContent(copy.candidatesReadFailed);
    expect(document.body.textContent).not.toMatch(/secret|SYN-9999|x\.ts/);
  });

  it('without a reader the page says the list is unavailable', async () => {
    renderPage(await readOnlyWriter(), null);
    expect(within(main()).getByRole('alert')).toHaveTextContent(copy.candidatesUnavailable);
  });
});

describe('Duplicate candidates page over the Duplicate_Sample_Set', () => {
  it(
    'read-only tab: ranked rows and cards show every field from the stored results',
    async () => {
      const db = await fresh.open();
      const set = await importSampleSet(db);
      const pairA = GOLDEN_LISTED.find((g) => g.pair === 'A');
      if (pairA === undefined) throw new Error('pair A missing');
      const reviewed = await reviewHarness(db).service.submitDisposition({
        target: { runId: set.runs[0].screeningRunId, pairKey: set.keyOf(pairA) },
        form: form({ disposition: 'Not a duplicate' }),
      });
      expect(reviewed.kind).toBe('committed');
      const cases = await db.getAll('cases');
      const storedPairs = await db.getAll('candidatePairs');
      const before = JSON.stringify(await dumpStores(db));

      renderPage(await readOnlyWriter(), readerFor(db), serviceStart(set.screening));
      const table = await listTable();

      // Read-only: the control is unavailable and says why; the results are readable.
      expect(startButton()).toBeDisabled();
      expect(
        within(main()).getByText(new RegExp(copy.fullRunReadOnly.replace(/[.()]/g, '\\$&'))),
      ).toBeInTheDocument();

      // Header labels, including the exact score label.
      const headers = [...table.querySelectorAll('thead th')].map((th) => th.textContent);
      expect(headers).toEqual([
        'Rank',
        'Records',
        'Review',
        'Current_Disposition',
        SCORE_LABEL,
        'Similarity_Band',
        'Pair_Relationship',
        'Evidence_Coverage',
        'Limited_Information_Flag',
        'Summary of contributions and Conflicts',
        'Provenance',
      ]);

      // Latest-run summary and the multi-run statement.
      expect(main()).toHaveTextContent(
        `Latest completed Screening_Run: ${set.runs[1].screeningRunId}, incremental run after an import`,
      );
      expect(main()).toHaveTextContent('The 9 pairs shown come from 2 completed Screening_Runs.');

      const ranking = goldenRanking(set);
      const rows = bodyRows(table);
      expect(rows).toHaveLength(9);
      for (const [index, g] of ranking.entries()) {
        const row = rows[index];
        if (row === undefined) throw new Error('row missing');
        const cells = rowByColumn(table, row);
        const ids = [set.idOf(g.a), set.idOf(g.b)].sort();
        const run = set.runs[g.run - 1];
        if (run === undefined) throw new Error('run missing');
        const stored = storedPairs.find(
          (p) => p.runId === run.screeningRunId && p.pairKey === set.keyOf(g),
        );
        if (stored === undefined) throw new Error(`stored pair ${g.pair} missing`);

        expect(cell(cells, 'Rank').textContent, g.pair).toBe(String(index + 1));
        const records = cell(cells, 'Records');
        for (const id of ids) {
          const c = cases.find((x) => x.recordId === id);
          expect(within(records).getByRole('link', { name: id }), g.pair).toHaveAttribute(
            'href',
            `#/cases/${encodeURIComponent(id)}`,
          );
          expect(records.textContent, g.pair).toContain(c?.batchId ?? 'missing');
        }
        expect(records.textContent?.indexOf(ids[0] ?? '')).toBeLessThan(
          records.textContent?.indexOf(ids[1] ?? '') ?? -1,
        );
        for (const reference of g.references)
          expect(records.textContent, g.pair).toContain(reference);
        expect(cell(cells, 'Pair_Relationship').textContent, g.pair).toContain(g.relationship);
        expect(cell(cells, SCORE_LABEL).textContent, g.pair).toBe(
          `${pointsText(g.similarityTenths)}${copy.candidateScoreStatement}`,
        );
        const band = cell(cells, 'Similarity_Band').textContent ?? '';
        expect(band.startsWith(`${g.bandLabel}${copy.candidateBandStatement}`), g.pair).toBe(true);
        for (const signal of g.caps)
          expect(band, g.pair).toContain(
            `Band limited by the ${signal} conflict rule to at most Moderate similarity.`,
          );
        expect(cell(cells, 'Evidence_Coverage').textContent, g.pair).toBe(
          `${String(g.coverage)} of 100 points`,
        );
        expect(cell(cells, 'Limited_Information_Flag').textContent, g.pair).toBe('Not flagged');

        const summary = cell(cells, 'Summary of contributions and Conflicts');
        if (g.conflictRetention) {
          expect(summary.textContent, g.pair).toContain(
            'Listed for review despite conflicting values',
          );
          expect(summary.textContent, g.pair).toContain(
            `Retention_Reason: ${GOLDEN_RETENTION_TEXT[g.pair] ?? 'missing'}`,
          );
        } else {
          expect(summary.textContent, g.pair).not.toContain(
            'Listed for review despite conflicting values',
          );
        }
        const lists = within(summary).getAllByRole('list');
        const positives = lists[0] === undefined ? [] : within(lists[0]).getAllByRole('listitem');
        expect(positives, g.pair).toHaveLength(g.positives);
        // Each line is the stored Pair_Explanation text (rule output), never recomputed.
        const supportingTexts = stored.explanation.supporting.map((l) => l.text);
        for (const li of positives) expect(supportingTexts, g.pair).toContain(li.textContent);
        if (g.conflicts.length === 0) {
          expect(summary.textContent, g.pair).toContain('No Conflicts.');
        } else {
          const conflictItems = within(lists[1] as HTMLElement).getAllByRole('listitem');
          expect(
            conflictItems.map((li) => li.textContent?.split(':')[0]),
            g.pair,
          ).toEqual([...g.conflicts]);
          for (const li of conflictItems)
            expect(li.textContent, g.pair).toContain('meet the conflict rule');
        }

        const disposition = cell(cells, 'Current_Disposition').textContent ?? '';
        if (g.pair === 'A') {
          expect(disposition).toContain('Not a duplicate');
          expect(disposition).toContain(copy.labelHumanReviewDisposition);
        } else {
          expect(disposition, g.pair).toBe('Not yet reviewed');
        }
        const provenance = cell(cells, 'Provenance').textContent ?? '';
        expect(provenance.startsWith('Rule output'), g.pair).toBe(true);
        expect(provenance, g.pair).toContain(
          `Screened in run ${run.screeningRunId} on ${run.finishedAt} (UTC)`,
        );
      }

      // Narrow-screen cards: the same pairs, in the same order, with the same labels.
      const cards = within(main()).getByRole('list', { name: copy.candidatesCardListLabel });
      expect(cards).toHaveClass('md:hidden');
      expect(table.closest('[data-layout="table"]')).toHaveClass('hidden', 'md:block');
      const articles = within(cards).getAllByRole('article');
      expect(articles).toHaveLength(9);
      for (const [index, g] of ranking.entries()) {
        const article = articles[index] as HTMLElement;
        expect(
          within(article).getByRole('heading', { name: `Candidate pair ${String(index + 1)}` }),
        ).toBeInTheDocument();
        const labels = [...article.querySelectorAll('dt')].map((dt) => dt.textContent);
        expect(labels).toContain(SCORE_LABEL);
        expect(labels).toContain('Current_Disposition');
        expect(article.textContent).toContain(pointsText(g.similarityTenths));
        expect(article.textContent).toContain(set.idOf(g.a));
        expect(article.textContent).toContain(set.idOf(g.b));
        expect(article.textContent).toContain('Rule output');
      }

      // Reading changed nothing.
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
    },
    TIMEOUT_MS,
  );

  it(
    'writer tab: a full run through the accepted service, with progress, one start, and success only after commit',
    async () => {
      const db = await fresh.open();
      const writer = await confirmedWriter();
      // One ScreeningService (one clock) for the imports and the full run; only the worker
      // is replaced, so that run times follow the order of the runs.
      let current: StubWorker = createStubWorker();
      const harness = screeningHarness(db, {
        writer,
        service: { startWorker: () => current.start() },
      });
      const firstSet = await importSampleSet(db, harness);
      const held = gate();
      const worker: StubWorker = createStubWorker({ hold: { at: 1, until: held.wait } });
      current = worker;
      const earlierPairs = JSON.stringify(await db.getAll('candidatePairs'));
      const casesBefore = JSON.stringify(await db.getAll('cases'));

      renderPage(writer, readerFor(db), serviceStart(harness));
      await listTable();
      expect(startButton()).toBeEnabled();

      // Two activations in the same task start one run only.
      act(() => {
        fireEvent.click(startButton());
        fireEvent.click(startButton());
      });
      await waitFor(() => expect(statusRegion()).toHaveTextContent('Compared 153 of 153 pairs'));
      expect(startButton()).toBeDisabled();
      expect(within(main()).getByLabelText(copy.fullRunProgressLabel)).toHaveAttribute(
        'value',
        '153',
      );
      expect(main()).toHaveTextContent('Status: Running.');
      // Held before the run's result messages: nothing committed, no success reported.
      expect(await db.count('screeningRuns')).toBe(2);
      expect(document.body.textContent).not.toContain('Full screening run finished');
      expect(main()).not.toHaveTextContent('Status: Completed.');
      fireEvent.click(startButton());

      held.open();
      await waitFor(() => expect(main()).toHaveTextContent('Status: Completed.'), {
        timeout: 20_000,
      });
      const runs = await db.getAll('screeningRuns');
      expect(runs).toHaveLength(3);
      const full = runs.find((r) => r.scopeKind === 'full');
      if (full === undefined) throw new Error('full run missing');
      expect(full).toMatchObject({ pairsCompared: 153, expectedPairs: 153, candidateCount: 9 });
      expect(worker.startedCount()).toBe(1);
      expect(worker.received[0]?.scope.kind).toBe('full');
      expect(statusRegion()).toHaveTextContent(
        `Full screening run finished and its result was saved. Pairs compared: 153. Pairs listed for human review: 9. Screening_Run ID: ${full.screeningRunId}.`,
      );

      // The list reloads and shows the committed full run only.
      await waitFor(() =>
        expect(main()).toHaveTextContent('The 9 pairs shown come from one completed Screening_Run'),
      );
      const table = await listTable();
      const rows = bodyRows(table);
      expect(rows).toHaveLength(9);
      for (const row of rows) {
        expect(cell(rowByColumn(table, row), 'Provenance').textContent).toContain(
          `Screened in run ${full.screeningRunId}`,
        );
      }
      expect(bodyRows(table).map((r) => within(r).getAllByRole('link')[0]?.textContent)).toEqual(
        goldenRanking(firstSet).map((g) => [firstSet.idOf(g.a), firstSet.idOf(g.b)].sort()[0]),
      );

      // Earlier results and cases are unchanged.
      expect(
        JSON.stringify(
          (await db.getAll('candidatePairs')).filter((p) => p.runId !== full.screeningRunId),
        ),
      ).toBe(earlierPairs);
      expect(JSON.stringify(await db.getAll('cases'))).toBe(casesBefore);
    },
    TIMEOUT_MS,
  );

  it('writer tab: the started state is announced and an incomplete run is never reported as success', async () => {
    const db = await fresh.open();
    const writer = await confirmedWriter();
    await seedSimilar(db);
    const held = gate();
    const harness = screeningHarness(db, {
      writer,
      worker: createStubWorker({ hold: { at: 0, until: held.wait }, errorAfter: 1 }),
    });
    renderPage(writer, readerFor(db), serviceStart(harness));
    fireEvent.click(startButton());
    await waitFor(() =>
      expect(statusRegion()).toHaveTextContent('Full screening run started. Pairs to compare: 3.'),
    );
    expect(main()).toHaveTextContent('Status: Started.');
    held.open();
    await waitFor(() => expect(main()).toHaveTextContent('Status: Incomplete.'));
    expect(statusRegion()).toHaveTextContent(
      'Full screening run incomplete. Screening did not compare every pair, so no result was saved. Earlier results are unchanged.',
    );
    expect(document.body.textContent).not.toContain('Full screening run finished');
    expect(await db.count('screeningRuns')).toBe(0);
    await waitFor(() =>
      expect(within(main()).getByText(WORKER_ERROR_BANNER_WRITER)).toBeInTheDocument(),
    );
    expect(startButton()).toBeEnabled();
  });

  it('writer tab: Cancel screening stops the run, saves nothing, and keeps earlier results (task 14.1)', async () => {
    const db = await fresh.open();
    const writer = await confirmedWriter();
    await seedSimilar(db);
    const held = gate();
    const harness = screeningHarness(db, {
      writer,
      worker: createStubWorker({ hold: { at: 1, until: held.wait } }),
    });
    renderPage(writer, readerFor(db), serviceStart(harness));
    fireEvent.click(startButton());
    const cancel = await within(main()).findByRole('button', { name: copy.screeningCancel });
    await waitFor(() => expect(main()).toHaveTextContent('Status: Running.'));
    fireEvent.click(cancel);
    await waitFor(() => expect(statusRegion()).toHaveTextContent(copy.screeningCancelRequested));
    expect(within(main()).getByRole('button', { name: copy.screeningCancel })).toBeDisabled();
    expect(harness.worker.cancels()).toBe(1);
    held.open();
    await waitFor(() => expect(main()).toHaveTextContent('Status: Cancelled.'));
    const text = `${copy.screeningCancelled} ${copy.screeningNoAutomaticRetry}`;
    expect(statusRegion()).toHaveTextContent(text);
    expect(document.activeElement).toHaveTextContent(text);
    expect(within(main()).queryByRole('button', { name: copy.screeningCancel })).toBeNull();
    expect(document.body.textContent).not.toContain('Full screening run finished');
    expect(await db.count('screeningRuns')).toBe(0);
    const marker = (await db.getAll('operations')).find((m) => m.kind === 'screening-run');
    expect(marker).toMatchObject({ status: 'cancelled', failureCause: 'cancelled' });
    expect(startButton()).toBeEnabled();
    expect(harness.worker.startedCount()).toBe(1);
  });
  it('a refusal from the service is shown as refused and moves focus to the message', async () => {
    const db = await fresh.open();
    const writer = await confirmedWriter();
    await seedSimilar(db);
    const refuse: StartFullScreeningRun = () =>
      Promise.resolve({
        kind: 'refused',
        reason: 'already-running',
        message: copy.screeningAlreadyRunning,
      });
    renderPage(writer, readerFor(db), refuse);
    fireEvent.click(startButton());
    await waitFor(() => expect(main()).toHaveTextContent('Status: Refused.'));
    expect(statusRegion()).toHaveTextContent(
      `Full screening run refused. ${copy.screeningAlreadyRunning}`,
    );
    expect(document.activeElement).toHaveTextContent('Status: Refused.');
  });
});

describe('Duplicate candidates page: flags, unknown batch, and escaped text', () => {
  it('shows the Limited_Information_Flag, Batch unknown, and case text as plain text', async () => {
    const db = await fresh.open();
    // Same case reference and product; everything else blank: coverage 30, below 50.
    const blankRow = {
      case_reference: 'SYN-0042',
      patient_age: '',
      patient_age_unit: '',
      patient_sex: '',
      reporter_qualification: '',
      reporter_country: '',
      receipt_date: '',
      suspect_1_start_date: '',
      suspect_1_stop_date: '',
      event_1_term: '',
      event_1_onset_date: '',
      lab_1_date: '',
      narrative: '',
    };
    const limitedA: StoredCase = { ...storedCase(blankRow), recordId: recId(1) };
    const limitedB: StoredCase = { ...storedCase(blankRow), recordId: recId(2) };
    delete limitedB.batchId;
    const markup = '<img src=x onerror="window.__pnssfInjected=1"><b>SYN-0007</b>';
    await seedCases(db, [
      limitedA,
      limitedB,
      demoCase(recId(3), markup),
      demoCase(recId(4), markup),
    ]);
    const outcome = await screeningHarness(db).service.startFullScreeningRun();
    if (outcome.kind !== 'committed') throw new Error(outcome.kind);
    renderPage(await readOnlyWriter(), readerFor(db));
    const table = await listTable();
    const rows = bodyRows(table).map((row) => rowByColumn(table, row));
    const limited = rows.find(
      (r) =>
        cell(r, 'Records').textContent?.includes(recId(2)) &&
        cell(r, 'Records').textContent?.includes(recId(1)),
    );
    if (limited === undefined) throw new Error('limited pair not listed');
    expect(cell(limited, 'Limited_Information_Flag').textContent).toBe(copy.candidateLimitedYes);
    expect(cell(limited, 'Evidence_Coverage').textContent).toBe('30 of 100 points');
    expect(cell(limited, 'Records').textContent).toContain('Batch unknown');
    expect(cell(limited, 'Pair_Relationship').textContent).toContain('Batch_Unknown');
    expect(cell(limited, 'Summary of contributions and Conflicts').textContent).toContain(
      'A shared case reference alone does not establish that two records describe the same case.',
    );

    const marked = rows.find((r) => cell(r, 'Records').textContent?.includes(recId(3)));
    if (marked === undefined) throw new Error('markup pair not listed');
    expect(cell(marked, 'Records').textContent).toContain(markup);
    expect(main().querySelector('img')).toBeNull();
    expect(main().querySelector('b')).toBeNull();
    expect((window as unknown as Record<string, unknown>).__pnssfInjected).toBeUndefined();
  });
});
