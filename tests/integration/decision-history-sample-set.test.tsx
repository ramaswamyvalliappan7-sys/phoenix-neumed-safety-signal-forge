// Task 11.6: the Decision history page over the accepted Duplicate_Sample_Set (public/samples,
// task 10.1). Both Case_Files are imported in order with the real ImportService and their
// automatic runs, followed by one full Screening_Run (153 pairs, 9 listed). Through the task
// 11.5 Comparison_View form, one disposition of each of the three kinds is recorded for pairs
// A, B, and C, and then a second disposition for pair A. The global Decision history must
// show all four entries oldest first, keep the first entry of pair A unchanged, mark the
// Current_Disposition of each pair in words, and link each entry to the Comparison_View of
// its own run and pair. Expected counts are literals from public/samples/README.md. All
// data and reviewer identities are invented.
import 'fake-indexeddb/auto';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator, type WriterCoordinator } from '../../src/coordination/index.ts';
import type { DecisionEntry, Disposition, PairKey, ScreeningRunId } from '../../src/core/types.ts';
import { createCandidateReader } from '../../src/services/candidate-reader.ts';
import { createComparisonReader } from '../../src/services/comparison-reader.ts';
import { createDecisionHistoryReader } from '../../src/services/decision-history-reader.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { App } from '../../src/ui/App.tsx';
import { comparisonPath } from '../../src/ui/ComparisonPage.tsx';
import { copy } from '../../src/ui/copy.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { dumpStores } from '../support/import.ts';
import { createManualLockManager, flush } from '../support/lock-manager.ts';
import { reviewHarness } from '../support/review.ts';
import { GOLDEN_LISTED, importSampleSet } from '../support/sample-set.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
configure({ asyncUtilTimeout: 15_000 });
const TIMEOUT_MS = 240_000;
const WAIT = { timeout: 15_000 };
const STATEMENT =
  'Human screening judgment. Not a final medical assessment. No records were merged or changed.';

afterEach(() => {
  window.location.hash = '';
});

async function writerWith(granted: boolean): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(granted ? { name: 'pnssf-writer', mode: 'exclusive' } : null);
    await flush();
  });
  return writer;
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

const STEPS: readonly { pair: 'A' | 'B' | 'C'; disposition: Disposition; rationale: string }[] = [
  {
    pair: 'A',
    disposition: 'Potential duplicate',
    rationale: 'Synthetic rationale A1: all nine signals agree.',
  },
  {
    pair: 'B',
    disposition: 'Insufficient information',
    rationale: 'Synthetic rationale B1: dates differ slightly.',
  },
  {
    pair: 'C',
    disposition: 'Not a duplicate',
    rationale: 'Synthetic rationale C1: sex and age group conflict.',
  },
  {
    pair: 'A',
    disposition: 'Insufficient information',
    rationale: 'Synthetic rationale A2: second look requested.',
  },
];

describe('Decision history over the Duplicate_Sample_Set', () => {
  it(
    'shows every recorded disposition oldest first, appends a second one for pair A, and changes nothing else',
    async () => {
      const db: PnssfDatabase = await fresh.open();
      const set = await importSampleSet(db);
      expect(set.runs.map((r) => [r.pairsCompared, r.candidateCount])).toEqual([
        [120, 7],
        [33, 2],
      ]);
      expect(await db.count('cases')).toBe(18);
      const full = await set.screening.service.startFullScreeningRun();
      if (full.kind !== 'committed') throw new Error('full run not committed');
      expect([full.run.pairsCompared, full.candidateCount]).toEqual([153, 9]);
      const fullRun: ScreeningRunId = full.run.screeningRunId;
      const keyOf = (name: 'A' | 'B' | 'C'): PairKey => {
        const golden = GOLDEN_LISTED.find((g) => g.pair === name);
        if (golden === undefined) throw new Error(`golden ${name} missing`);
        return set.keyOf(golden);
      };
      const before = await dumpStores(db);
      const writer = await writerWith(true);
      const review = reviewHarness(db);
      const open = () => Promise.resolve(db);
      const app = (w: WriterCoordinator) => (
        <HashRouter>
          <App
            writer={w}
            candidateReader={createCandidateReader({
              openDatabase: open,
              hasher: createRecordingHasher(),
            })}
            comparisonReader={createComparisonReader({ openDatabase: open })}
            submitDisposition={(s) => review.service.submitDisposition(s)}
            decisionHistoryReader={createDecisionHistoryReader({ openDatabase: open })}
          />
        </HashRouter>
      );

      // Record the four dispositions through the Comparison_View form (task 11.5).
      let firstOfA: DecisionEntry | undefined;
      for (const [index, step] of STEPS.entries()) {
        window.location.hash = `#${comparisonPath(fullRun, keyOf(step.pair))}`;
        const view = render(app(writer));
        await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
        fireEvent.click(
          within(main()).getByRole('radio', { name: new RegExp(`^${step.disposition}`) }),
        );
        fireEvent.change(within(main()).getByLabelText(copy.reviewFieldReviewerIdentity), {
          target: { value: 'Reviewer A (demo), drug safety physician' },
        });
        fireEvent.change(within(main()).getByLabelText(copy.reviewFieldRationale), {
          target: { value: step.rationale },
        });
        fireEvent.click(within(main()).getByRole('button', { name: copy.comparisonSubmit }));
        await waitFor(() => {
          if (main().querySelector('[data-review-result="saved"]') === null)
            throw new Error('not saved yet');
        }, WAIT);
        view.unmount();
        expect(await db.count('decisionEntries')).toBe(index + 1);
        if (index === 0) firstOfA = structuredClone((await db.getAll('decisionEntries'))[0]);
      }
      if (firstOfA === undefined) throw new Error('first entry missing');

      // The first entry of pair A is unchanged after the second disposition for pair A.
      expect(await db.get('decisionEntries', firstOfA.decisionEntryId)).toEqual(firstOfA);
      const stored = await db.getAll('decisionEntries');
      expect(new Set(stored.map((e) => e.disposition))).toEqual(
        new Set(['Potential duplicate', 'Not a duplicate', 'Insufficient information']),
      );

      // The global Decision history, in a Writer_Tab and a Read_Only_Tab.
      for (const granted of [true, false]) {
        window.location.hash = '';
        const view = render(app(await writerWith(granted)));
        fireEvent.click(screen.getByRole('link', { name: copy.navDecisionHistory }));
        const cards = await waitFor(() => {
          const found = [...main().querySelectorAll<HTMLElement>('[data-decision-entry]')];
          if (found.length !== 4) throw new Error('entries not shown yet');
          return found;
        });
        expect(main()).toHaveTextContent(
          'Decision_Entries: 4. Pairs (Pair_Keys) with at least one Decision_Entry: 3.',
        );
        for (const [index, step] of STEPS.entries()) {
          const card = cards[index] as HTMLElement;
          expect(card, step.rationale).toHaveTextContent(step.rationale);
          expect(card).toHaveTextContent(step.disposition);
          expect(card).toHaveTextContent(keyOf(step.pair));
          expect(card).toHaveTextContent(fullRun);
          expect(card).toHaveTextContent(STATEMENT);
          expect(card).toHaveTextContent(copy.labelHeuristicSimilarityScore);
        }
        expect(cards[0]?.getAttribute('data-decision-entry')).toBe(firstOfA.decisionEntryId);
        expect(
          cards.map((c) =>
            c.querySelector('[data-entry-status]')?.getAttribute('data-entry-status'),
          ),
        ).toEqual(['earlier', 'current', 'current', 'current']);
        expect(cards[0]).toHaveTextContent(firstOfA.rationale);
        expect(cards[0]).toHaveTextContent('Potential duplicate');
        // No entry is described as a final medical assessment or a confirmed duplicate.
        expect(main()).not.toHaveTextContent(/confirmed duplicate|final medical assessment:/i);

        // The link of the earlier pair-A entry opens that pair's Comparison_View of the cited run.
        fireEvent.click(
          within(cards[0] as HTMLElement).getByRole('link', {
            name: /^Open the Comparison_View cited by Decision_Entry 1/,
          }),
        );
        expect(window.location.hash).toBe(`#${comparisonPath(fullRun, keyOf('A'))}`);
        await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
        const summary = main().querySelector('[data-pair-summary]') as HTMLElement;
        expect(summary).toHaveTextContent(keyOf('A'));
        expect(summary).toHaveTextContent(fullRun);
        const current = main().querySelector('[data-current-disposition]') as HTMLElement;
        expect(current).toHaveTextContent('Insufficient information');
        view.unmount();
      }

      // Only the Decision_History (and its write bookkeeping) changed.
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
