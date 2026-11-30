// Task 11.5: the Comparison_View over the accepted Duplicate_Sample_Set (public/samples,
// task 10.1). Both Case_Files are imported in order with the real ImportService, each with
// its automatic run, followed by one full Screening_Run (153 pairs, 9 listed). Three
// representative pairs are opened in the Comparison_View: A (exact duplicate), B
// (near-duplicate across imports), and C (misleading pair listed under Conflict_Retention).
// Expected outcomes, scores, coverages, and bands are literals from public/samples/README.md;
// none is produced by the view. One disposition of each kind is then recorded through the
// form with a fictional identity. All data is invented.
import 'fake-indexeddb/auto';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator, type WriterCoordinator } from '../../src/coordination/index.ts';
import { SIGNAL_IDS } from '../../src/core/config/index.ts';
import type { Disposition, PairKey, ScreeningRunId, SignalOutcome } from '../../src/core/types.ts';
import { createCandidateReader } from '../../src/services/candidate-reader.ts';
import { createComparisonReader } from '../../src/services/comparison-reader.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { App } from '../../src/ui/App.tsx';
import { comparisonPath } from '../../src/ui/ComparisonPage.tsx';
import { OUTCOME_LABELS } from '../../src/ui/comparison-labels.ts';
import { copy } from '../../src/ui/copy.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { dumpStores } from '../support/import.ts';
import { createManualLockManager, flush } from '../support/lock-manager.ts';
import { reviewHarness } from '../support/review.ts';
import { GOLDEN_LISTED, GOLDEN_RETENTION_TEXT, importSampleSet } from '../support/sample-set.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
// Saves through fake-indexeddb can take longer than 1 s while the whole suite runs.
configure({ asyncUtilTimeout: 15_000 });
const TIMEOUT_MS = 180_000;
/** Saves can take longer while the whole suite runs in parallel. */
const WAIT = { timeout: 15_000 };
const STATEMENT =
  'Human screening judgment. Not a final medical assessment. No records were merged or changed.';

afterEach(() => {
  window.location.hash = '';
});

/** README "Signal_Outcomes" rows, in documented signal order. */
const OUTCOMES: Readonly<Record<'A' | 'B' | 'C', readonly SignalOutcome[]>> = {
  A: Array<SignalOutcome>(9).fill('Exact_Match'),
  B: [
    'No_Match',
    'Exact_Match',
    'Exact_Match',
    'Approximate_Match',
    'Exact_Match',
    'Approximate_Match',
    'Approximate_Match',
    'Exact_Match',
    'Approximate_Match',
  ],
  C: [
    'No_Match',
    'Conflict',
    'Conflict',
    'Exact_Match',
    'Exact_Match',
    'No_Match',
    'No_Match',
    'No_Match',
    'No_Match',
  ],
};

const DISPOSITION_OF: Readonly<Record<'A' | 'B' | 'C', Disposition>> = {
  A: 'Potential duplicate',
  B: 'Insufficient information',
  C: 'Not a duplicate',
};

async function confirmedWriter(): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer({ name: 'pnssf-writer', mode: 'exclusive' });
    await flush();
  });
  return writer;
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

function points(tenths: number): string {
  return `${String(Math.floor(tenths / 10))}.${String(tenths % 10)} points`;
}

describe('Comparison_View over the Duplicate_Sample_Set', () => {
  it(
    'shows the documented rule output for pairs A, B, and C and records one disposition of each kind',
    async () => {
      const db: PnssfDatabase = await fresh.open();
      const set = await importSampleSet(db);
      expect(set.runs.map((r) => [r.pairsCompared, r.candidateCount])).toEqual([
        [120, 7],
        [33, 2],
      ]);
      const full = await set.screening.service.startFullScreeningRun();
      if (full.kind !== 'committed') throw new Error('full run not committed');
      expect([full.run.pairsCompared, full.candidateCount]).toEqual([153, 9]);
      const fullRun: ScreeningRunId = full.run.screeningRunId;
      const before = await dumpStores(db);
      const writer = await confirmedWriter();
      const review = reviewHarness(db);
      const reader = createComparisonReader({ openDatabase: () => Promise.resolve(db) });
      const keys: Partial<Record<'A' | 'B' | 'C', PairKey>> = {};

      for (const name of ['A', 'B', 'C'] as const) {
        const golden = GOLDEN_LISTED.find((g) => g.pair === name);
        if (golden === undefined) throw new Error(`golden ${name} missing`);
        const key = set.keyOf(golden);
        keys[name] = key;
        window.location.hash = `#${comparisonPath(fullRun, key)}`;
        const view = render(
          <HashRouter>
            <App
              writer={writer}
              candidateReader={createCandidateReader({
                openDatabase: () => Promise.resolve(db),
                hasher: createRecordingHasher(),
              })}
              comparisonReader={reader}
              submitDisposition={(s) => review.service.submitDisposition(s)}
            />
          </HashRouter>,
        );
        const table = await within(main()).findByRole('table', {
          name: copy.comparisonSignalsCaption,
        });
        expect(main(), name).toHaveTextContent(copy.comparisonCurrent);
        const summary = main().querySelector('[data-pair-summary]') as HTMLElement;
        expect(summary, name).toHaveTextContent(points(golden.similarityTenths));
        expect(summary, name).toHaveTextContent(`${String(golden.coverage)} of 100 points`);
        expect(summary, name).toHaveTextContent(golden.bandLabel);
        expect(summary, name).toHaveTextContent(golden.relationship);
        expect(summary, name).toHaveTextContent(fullRun);
        for (const reference of golden.references) {
          expect(
            within(main()).getByRole('region', { name: copy.comparisonRecordsHeading }),
          ).toHaveTextContent(reference);
        }
        if (golden.conflictRetention) {
          expect(summary, name).toHaveTextContent(GOLDEN_RETENTION_TEXT[name] ?? 'missing');
        }
        const rows = [...table.querySelectorAll<HTMLElement>('tr[data-signal]')];
        expect(rows).toHaveLength(9);
        const expected = OUTCOMES[name];
        for (const [index, id] of SIGNAL_IDS.entries()) {
          const outcome = expected[index] as SignalOutcome;
          expect(rows[index]?.getAttribute('data-signal'), name).toBe(id);
          expect(rows[index]?.children[4]?.textContent, `${name} ${id}`).toContain(
            `${OUTCOME_LABELS[outcome]} (${outcome})`,
          );
        }

        // Record one disposition with a fictional identity.
        fireEvent.click(
          within(main()).getByRole('radio', { name: new RegExp(`^${DISPOSITION_OF[name]}`) }),
        );
        fireEvent.change(within(main()).getByLabelText(copy.reviewFieldReviewerIdentity), {
          target: { value: 'Reviewer C (demo), pharmacovigilance physician' },
        });
        fireEvent.change(within(main()).getByLabelText(copy.reviewFieldRationale), {
          target: { value: `Synthetic rationale for sample pair ${name}.` },
        });
        fireEvent.click(within(main()).getByRole('button', { name: copy.comparisonSubmit }));
        const history = await waitFor(
          () => within(main()).getByRole('list', { name: copy.comparisonHistoryHeading }),
          WAIT,
        );
        expect(history, name).toHaveTextContent(DISPOSITION_OF[name]);
        expect(history, name).toHaveTextContent(STATEMENT);
        const current = main().querySelector('[data-current-disposition]') as HTMLElement;
        await waitFor(() => expect(current, name).toHaveTextContent(DISPOSITION_OF[name]), WAIT);
        expect(current, name).toHaveTextContent(STATEMENT);
        view.unmount();
      }

      // Exactly three Decision_Entries, one per pair, each with the evidence of the full run.
      const stored = await db.getAll('decisionEntries');
      expect(stored).toHaveLength(3);
      for (const name of ['A', 'B', 'C'] as const) {
        const key = keys[name] as PairKey;
        const own = stored.filter((e) => e.pairKey === key);
        expect(
          own.map((e) => e.disposition),
          name,
        ).toEqual([DISPOSITION_OF[name]]);
        expect(own[0]?.screeningRunId, name).toBe(fullRun);
        expect(
          SIGNAL_IDS.map((id) => own[0]?.signalOutcomes[id]),
          name,
        ).toEqual([...OUTCOMES[name]]);
        const data = await reader.getComparison(fullRun, key);
        expect(
          data?.history.map((e) => e.decisionEntryId),
          name,
        ).toEqual(own.map((e) => e.decisionEntryId));
        expect(data?.currentDisposition?.disposition, name).toBe(DISPOSITION_OF[name]);
      }

      // The list shows the same Current_Disposition; cases and rule output are unchanged.
      const list = await createCandidateReader({
        openDatabase: () => Promise.resolve(db),
        hasher: createRecordingHasher(),
      }).listCandidates();
      expect(list.entries).toHaveLength(9);
      for (const name of ['A', 'B', 'C'] as const) {
        const entry = list.entries.find((e) => e.pair.pairKey === keys[name]);
        expect(entry?.currentDisposition?.disposition, name).toBe(DISPOSITION_OF[name]);
      }
      const after = await dumpStores(db);
      for (const storeName of [
        'cases',
        'batches',
        'findings',
        'screeningRuns',
        'candidatePairs',
        'screeningConfigs',
        'aiSuggestions',
        'humanDecisions',
      ] as const) {
        expect(JSON.stringify(after[storeName]), storeName).toBe(JSON.stringify(before[storeName]));
      }
    },
    TIMEOUT_MS,
  );
});
