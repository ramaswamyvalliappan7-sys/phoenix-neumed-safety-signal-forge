// Task 15.2: UI tests of the Duplicate candidates search and filters (design 5.7, 12.4;
// ADS-7.5 to ADS-7.8). The page reads through the real CandidateReader over fake-indexeddb;
// expected pairs come from the literal Duplicate_Sample_Set golden values, never from the
// page. All data is invented.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import type { StoredCase } from '../../../src/core/types.ts';
import { createCandidateReader } from '../../../src/services/candidate-reader.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { recId } from '../../support/candidate.ts';
import { REDACTED } from '../../support/compare-pair.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { dumpStores } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { form, reviewHarness } from '../../support/review.ts';
import {
  GOLDEN_LISTED,
  goldenRanking,
  importSampleSet,
  type GoldenListed,
  type SampleSet,
} from '../../support/sample-set.ts';
import { demoCase, screeningHarness, seedCases } from '../../support/screening.ts';
import { withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;

afterEach(() => {
  window.location.hash = '';
});

async function renderPage(db: PnssfDatabase) {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(null);
    await flush();
  });
  const reader = createCandidateReader({
    openDatabase: () => Promise.resolve(db),
    hasher: createRecordingHasher(),
  });
  window.location.hash = '#/duplicate-candidates';
  render(
    <HashRouter>
      <App writer={writer} candidateReader={reader} startFullScreeningRun={null} />
    </HashRouter>,
  );
  return within(screen.getByRole('main')).findByRole('table', {
    name: copy.candidatesTableCaption,
  });
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

function ranksShown(): string[] {
  const table = within(main()).queryByRole('table', { name: copy.candidatesTableCaption });
  if (table === null) return [];
  return [...table.querySelectorAll('tbody tr')].map(
    (row) => row.querySelector('th')?.textContent ?? '',
  );
}

function setSearch(text: string) {
  fireEvent.change(within(main()).getByLabelText(copy.candidatesSearchLabel), {
    target: { value: text },
  });
}

function setSelect(label: string, value: string) {
  fireEvent.change(within(main()).getByLabelText(label), { target: { value } });
}

function expectedRanks(set: SampleSet, keep: (g: GoldenListed) => boolean): string[] {
  return goldenRanking(set)
    .map((g, index) => ({ g, rank: String(index + 1) }))
    .filter(({ g }) => keep(g))
    .map(({ rank }) => rank);
}

describe('Duplicate candidates page: search and filters (task 15.2)', () => {
  it(
    'shows all five controls and the full list before any filter is set',
    async () => {
      const db = await fresh.open();
      await importSampleSet(db);
      await renderPage(db);
      for (const label of [
        copy.candidatesSearchLabel,
        copy.candidatesRelationshipFilterLabel,
        copy.candidatesBandFilterLabel,
        copy.candidatesDispositionFilterLabel,
        copy.candidatesLimitedFilterLabel,
      ]) {
        expect(within(main()).getByLabelText(label)).toBeInTheDocument();
      }
      expect(within(main()).getByRole('search')).toBeInTheDocument();
      expect(main()).toHaveTextContent('Candidate pairs shown: 9 of 9.');
      expect(ranksShown()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    },
    TIMEOUT_MS,
  );

  it(
    '"Not yet reviewed" is separate from the three dispositions and keeps ranks',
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
      await renderPage(db);
      const select = within(main()).getByLabelText(copy.candidatesDispositionFilterLabel);
      const options = [...select.querySelectorAll('option')].map((o) => o.textContent);
      expect(options).toEqual([
        copy.candidatesFilterAny,
        copy.candidateNotYetReviewed,
        'Potential duplicate',
        'Not a duplicate',
        'Insufficient information',
      ]);

      setSelect(copy.candidatesDispositionFilterLabel, 'not-yet-reviewed');
      expect(ranksShown()).toEqual(expectedRanks(set, (g) => g.pair !== 'A'));
      expect(main()).toHaveTextContent('Candidate pairs shown: 8 of 9.');

      setSelect(copy.candidatesDispositionFilterLabel, 'Not a duplicate');
      expect(ranksShown()).toEqual(expectedRanks(set, (g) => g.pair === 'A'));

      setSelect(copy.candidatesDispositionFilterLabel, 'Potential duplicate');
      expect(ranksShown()).toEqual([]);
      expect(main()).toHaveTextContent(copy.candidatesNoMatch.replace('{count}', '9'));
    },
    TIMEOUT_MS,
  );

  it(
    'relationship and band filters combine, and the band filter uses the stored identifier',
    async () => {
      const db = await fresh.open();
      const set = await importSampleSet(db);
      await renderPage(db);
      setSelect(copy.candidatesRelationshipFilterLabel, 'Cross_Import');
      expect(ranksShown()).toEqual(expectedRanks(set, (g) => g.relationship === 'Cross_Import'));

      const bandSelect = within(main()).getByLabelText(copy.candidatesBandFilterLabel);
      const higher = [...bandSelect.querySelectorAll('option')].find(
        (o) => o.textContent === 'Higher similarity',
      );
      if (higher === undefined) throw new Error('band option missing');
      expect(higher.value).not.toBe('Higher similarity');
      expect(higher.value).not.toBe('');
      setSelect(copy.candidatesBandFilterLabel, higher.value);
      expect(ranksShown()).toEqual(
        expectedRanks(
          set,
          (g) => g.relationship === 'Cross_Import' && g.bandLabel === 'Higher similarity',
        ),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'search ignores letter case for Case_Reference and Record_ID of either record',
    async () => {
      const db = await fresh.open();
      const set = await importSampleSet(db);
      await renderPage(db);

      setSearch('dss-0102');
      expect(ranksShown()).toEqual(
        expectedRanks(set, (g) => g.references.some((r) => r.toLowerCase().includes('dss-0102'))),
      );
      expect(ranksShown().length).toBeGreaterThan(0);
      setSearch('  DSS-0102  ');
      expect(ranksShown()).toEqual(
        expectedRanks(set, (g) => g.references.some((r) => r.toLowerCase().includes('dss-0102'))),
      );

      const target = GOLDEN_LISTED[1];
      if (target === undefined) throw new Error('golden pair missing');
      const id = set.idOf(target.b);
      setSearch(id.toUpperCase());
      expect(ranksShown()).toEqual(
        expectedRanks(set, (g) => [set.idOf(g.a), set.idOf(g.b)].includes(id)),
      );
      expect(ranksShown().length).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  it(
    'an unmatched search shows the no-match message, writes nothing, and Clear filters restores the list',
    async () => {
      const db = await fresh.open();
      await importSampleSet(db);
      await renderPage(db);
      const before = JSON.stringify(await dumpStores(db));

      setSearch('no-such-reference');
      expect(ranksShown()).toEqual([]);
      expect(within(main()).queryByRole('table')).toBeNull();
      expect(main()).toHaveTextContent(
        'No candidate pairs match the current search and filters. The 9 listed pairs are unchanged.',
      );
      // Not the empty-list or no-run wording.
      expect(main()).not.toHaveTextContent(copy.candidatesNoRun);
      expect(main()).not.toHaveTextContent(copy.candidatesEmptyCompleted);
      expect(within(main()).getByLabelText(copy.candidatesSearchLabel)).toHaveValue(
        'no-such-reference',
      );

      fireEvent.click(within(main()).getByRole('button', { name: copy.candidatesClearFilters }));
      expect(ranksShown()).toHaveLength(9);
      expect(within(main()).getByLabelText(copy.candidatesSearchLabel)).toHaveValue('');
      expect(within(main()).getByLabelText(copy.candidatesSearchLabel)).toHaveFocus();
      expect(main()).toHaveTextContent('Candidate pairs shown: 9 of 9.');
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
    },
    TIMEOUT_MS,
  );

  it(
    'a redacted Case_Reference is searchable only by its placeholder, never by an original value',
    async () => {
      const db = await fresh.open();
      const withRedacted = (n: number): StoredCase => ({
        ...demoCase(recId(n), 'SYN-9999'),
        caseReference: { ...REDACTED },
      });
      await seedCases(db, [
        withRedacted(1),
        withRedacted(2),
        demoCase(recId(3), 'SYN-0003'),
        demoCase(recId(4), 'SYN-0004'),
      ]);
      const outcome = await screeningHarness(db).service.startFullScreeningRun();
      if (outcome.kind !== 'committed') throw new Error(outcome.kind);
      await renderPage(db);
      const total = ranksShown().length;
      expect(total).toBeGreaterThan(0);

      setSearch('[redacted]');
      const shown = ranksShown().length;
      expect(shown).toBeGreaterThan(0);
      expect(shown).toBeLessThan(total);
      const rows = [...main().querySelectorAll('table tbody tr')];
      for (const row of rows) expect(row.textContent).toContain('[REDACTED]');

      setSearch('SYN-9999');
      expect(ranksShown()).toEqual([]);
      expect(main()).toHaveTextContent('No candidate pairs match');
    },
    TIMEOUT_MS,
  );
});
