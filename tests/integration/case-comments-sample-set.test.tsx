// Task 13.3 golden workflow: Reviewer_Comments over the accepted two-file
// Duplicate_Sample_Set (public/samples), imported with the real ImportService and each import
// followed by its automatic ScreeningService run (fake-indexeddb, the real runWrite, and the
// stub worker that runs the real screening pipeline). One real Decision_Entry is recorded
// first so that the Decision_History is not empty. Comments are then saved through the Case
// detail page with the real CommentService and a confirmed WriterCoordinator.
//
// Expected values are literal: 16 records in the first Import_Batch and 2 in the second, two
// Import_Batches, the nine listed golden pairs of the sample README (tests/support/sample-set
// GOLDEN_LISTED), and the sample positions [1, 2] and [1, 3], which share the Case_Reference
// "DSS-0001". The sample files are read, never changed. All data is invented.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../src/coordination/index.ts';
import { screenValue } from '../../src/core/privacy/screen.ts';
import type { RecordId, ReviewerComment } from '../../src/core/types.ts';
import { createCaseReader } from '../../src/services/case-reader.ts';
import { createCommentReader } from '../../src/services/comment-reader.ts';
import { createCommentService } from '../../src/services/comment-service.ts';
import { createRunWrite, type PnssfDatabase } from '../../src/storage/index.ts';
import { App } from '../../src/ui/App.tsx';
import { copy } from '../../src/ui/copy.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import { createManualLockManager, flush } from '../support/lock-manager.ts';
import { RATIONALE_OK, reviewHarness } from '../support/review.ts';
import { GOLDEN_LISTED, importSampleSet } from '../support/sample-set.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
const T0 = '2026-11-07T11:00:00.000Z';
const NAME_1 = 'Reviewer A (demo)';
const ROLE_1 = 'Drug safety physician (demo)';
const TEXT_1 =
  'Synthetic demonstration comment: onset date and suspect product agree with the narrative.';
const NAME_2 = 'Reviewer B (demo)';
const ROLE_2 = 'pharmacovigilance physician (demo)';
const TEXT_2 =
  'Second synthetic note.\nThe laboratory value is recorded without a reference range.';
const UNCHANGED_STORES = [
  'cases',
  'batches',
  'importReports',
  'validationRuns',
  'findings',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'decisionEntries',
  'aiSuggestions',
  'humanDecisions',
] as const;

afterEach(() => {
  window.location.hash = '';
});

function main(): HTMLElement {
  return screen.getByRole('main');
}
function section(): HTMLElement {
  return within(main()).getByRole('region', { name: 'Human comments' });
}
function items(): HTMLElement[] {
  return [...section().querySelectorAll<HTMLElement>('[data-comment-id]')];
}

describe('Reviewer_Comments over the Duplicate_Sample_Set', () => {
  it(
    'attaches fictional comments to the chosen Record_ID only and changes no source data, rule output, screening result, or Decision_History',
    async () => {
      const db: PnssfDatabase = await fresh.open();
      const set = await importSampleSet(db);
      const [first, second] = set.imports;

      // The accepted sample composition.
      const cases = await db.getAll('cases');
      expect(cases.filter((c) => c.batchId === first.batchId)).toHaveLength(16);
      expect(cases.filter((c) => c.batchId === second.batchId)).toHaveLength(2);
      expect(cases).toHaveLength(18);
      expect(await db.count('batches')).toBe(2);
      expect(GOLDEN_LISTED).toHaveLength(9);
      for (const g of GOLDEN_LISTED) {
        const run = set.runs[g.run - 1];
        if (run === undefined) throw new Error('golden run');
        const stored = await db.get('candidatePairs', [run.screeningRunId, set.keyOf(g)]);
        expect(stored?.kind).toBe('candidate');
      }

      // Two distinct records that share the Case_Reference "DSS-0001".
      const target: RecordId = set.idOf([1, 2]);
      const sibling: RecordId = set.idOf([1, 3]);
      const byId = new Map(cases.map((c) => [c.recordId, c]));
      expect(target).not.toBe(sibling);
      expect(byId.get(target)?.caseReference.text).toBe('DSS-0001');
      expect(byId.get(sibling)?.caseReference.text).toBe('DSS-0001');

      // One real Decision_Entry, so that the Decision_History must stay unchanged.
      const pairA = GOLDEN_LISTED.find((g) => g.pair === 'A');
      if (pairA === undefined) throw new Error('golden pair A');
      const reviewed = await reviewHarness(db).service.submitDisposition({
        target: { runId: set.runs[0].screeningRunId, pairKey: set.keyOf(pairA) },
        form: {
          disposition: 'Potential duplicate',
          reviewerIdentity: 'Reviewer C (demo), pharmacovigilance physician',
          rationale: RATIONALE_OK,
        },
      });
      expect(reviewed.kind).toBe('committed');

      for (const t of [NAME_1, ROLE_1, TEXT_1, NAME_2, ROLE_2, TEXT_2]) {
        expect(screenValue('text', t).matches).toEqual([]);
      }
      const before = await dumpStores(db);
      const revision = await storeRevision(db);

      // A confirmed Writer_Tab with the real CommentService.
      const locks = createManualLockManager();
      const writer = createWriterCoordinator({ locks });
      await act(async () => {
        void writer.start();
        await flush();
        locks.answer({ name: 'pnssf-writer', mode: 'exclusive' });
        await flush();
      });
      const ids = createSequentialIdGenerator(0x700000);
      const clock = createFixedStepClock(T0, 0);
      const runWrite = createRunWrite({ db, writer, clock, ids, tabSession: 'tab_demo_golden' });
      const service = createCommentService({ db, runWrite, writer, clock, ids });
      const open = () => Promise.resolve(db);

      function renderCase(recordId: RecordId) {
        window.location.hash = `#/cases/${recordId}`;
        return render(
          <HashRouter>
            <App
              writer={writer}
              caseReader={createCaseReader({ openDatabase: open })}
              commentReader={createCommentReader({ openDatabase: open })}
              submitComment={(s) => service.submitComment(s)}
            />
          </HashRouter>,
        );
      }
      async function ready() {
        await waitFor(() => expect(section()).toBeInTheDocument());
        await waitFor(() =>
          expect(within(section()).queryByText(copy.caseCommentsLoading)).toBeNull(),
        );
      }
      async function addComment(name: string, role: string, text: string) {
        const form = within(section()).getByRole('form', { name: copy.caseCommentFormHeading });
        fireEvent.change(within(form).getByLabelText('Synthetic reviewer name'), {
          target: { value: name },
        });
        fireEvent.change(within(form).getByLabelText('Role label'), { target: { value: role } });
        fireEvent.change(within(form).getByLabelText('Comment'), { target: { value: text } });
        fireEvent.click(within(form).getByRole('button', { name: 'Save comment' }));
        await waitFor(() =>
          expect(section().querySelector('[data-comment-result]')).toHaveTextContent(
            copy.caseCommentSaved,
          ),
        );
      }
      function regionText(name: string): string {
        return within(main()).getByRole('region', { name }).textContent ?? '';
      }

      // 1. First comment on the target record.
      let view = renderCase(target);
      await ready();
      const sourceBefore = regionText('Source data');
      const ruleBefore = regionText('Rule output');
      await addComment(NAME_1, ROLE_1, TEXT_1);
      await waitFor(() => expect(items()).toHaveLength(1));
      const firstItem = items()[0];
      if (firstItem === undefined) throw new Error('no comment shown');
      expect(firstItem.querySelector('[data-comment-statement]')).toHaveTextContent(
        'Not a final medical assessment',
      );
      expect(within(firstItem).getAllByText('Human comment').length).toBeGreaterThan(0);
      expect([...firstItem.querySelectorAll('dd')].slice(0, 5).map((d) => d.textContent)).toEqual([
        NAME_1,
        ROLE_1,
        T0,
        TEXT_1,
        target,
      ]);
      expect(regionText('Source data')).toBe(sourceBefore);
      expect(regionText('Rule output')).toBe(ruleBefore);
      view.unmount();

      // 2. The sibling record with the same Case_Reference shows no comment.
      view = renderCase(sibling);
      await ready();
      expect(within(main()).getByLabelText(copy.caseIdentificationLabel)).toHaveTextContent(
        sibling,
      );
      expect(items()).toHaveLength(0);
      expect(within(section()).getByText(copy.caseCommentsEmpty)).toBeVisible();
      view.unmount();

      // 3. A second comment is appended to the target; the first is unchanged.
      const [storedFirst] = (await db.getAll('reviewerComments')) as ReviewerComment[];
      view = renderCase(target);
      await ready();
      await addComment(NAME_2, ROLE_2, TEXT_2);
      await waitFor(() => expect(items()).toHaveLength(2));
      const all = (await db.getAll('reviewerComments')) as ReviewerComment[];
      expect(all).toHaveLength(2);
      expect(all).toContainEqual(storedFirst);
      expect(all.every((c) => c.recordId === target && c.label === 'Human comment')).toBe(true);
      expect(all.map((c) => c.recordedAt)).toEqual([T0, T0]);
      // The line break is kept in the rendered text node.
      expect(items()[1]?.querySelector('[data-comment-text] span')?.textContent).toBe(TEXT_2);
      expect(regionText('Source data')).toBe(sourceBefore);
      expect(regionText('Rule output')).toBe(ruleBefore);
      view.unmount();

      // Every other store, including screening results and the Decision_History, is unchanged;
      // the Store_Revision advanced once per saved comment.
      const after = await dumpStores(db);
      for (const store of UNCHANGED_STORES) {
        expect(JSON.stringify(after[store])).toBe(JSON.stringify(before[store]));
      }
      expect(await storeRevision(db)).toBe((revision ?? 0) + 2);
      expect(await createCommentReader({ openDatabase: open }).commentsForRecord(sibling)).toEqual(
        [],
      );
    },
    TIMEOUT_MS,
  );
});
