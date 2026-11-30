// Task 18.1 correction: a reviewer cannot submit a disposition from an outdated comparison
// view. Another tab commits a decision for the same pair; the first tab's view lags, but that
// tab is read-only, so it cannot submit; when editing is handed over, the data is reloaded
// before the form is enabled. All data is invented synthetic fixtures.
import 'fake-indexeddb/auto';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import type { PairKey } from '../../src/core/types.ts';
import { describe, expect, it } from 'vitest';
import { createStoreSync, createWriterCoordinator } from '../../src/coordination/index.ts';
import type { SubmitDisposition } from '../../src/services/browser-import-service.ts';
import { createCandidateReader } from '../../src/services/candidate-reader.ts';
import { createComparisonReader } from '../../src/services/comparison-reader.ts';
import { getMetaRecord } from '../../src/storage/index.ts';
import { App } from '../../src/ui/App.tsx';
import { comparisonPath } from '../../src/ui/ComparisonPage.tsx';
import { copy } from '../../src/ui/copy.ts';
import { createDataRefresh } from '../../src/ui/data-refresh.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { createSimulatedLockManager, flush } from '../support/lock-manager.ts';
import { form, mustCommit, reviewFixture, reviewHarness } from '../support/review.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
configure({ asyncUtilTimeout: 15_000 });
const TIMEOUT_MS = 120_000;

describe('stale review context across two tabs', () => {
  it(
    'a lagging read-only view cannot submit, and the handover reloads before the form is enabled',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const pairKey = fx.pairKeys[0] as PairKey;
      const locks = createSimulatedLockManager();
      const tabA = createWriterCoordinator({ locks });
      const dataRefresh = createDataRefresh();
      const readRevision = async (): Promise<number> =>
        (await getMetaRecord(db, 'storeRevision'))?.value ?? -1;
      const sync = createStoreSync({
        channel: null,
        readRevision,
        isWriter: () => false,
        onChanged: () => undefined,
      });
      const tabB = createWriterCoordinator({
        locks,
        // The same reload as the application: read the real revision, then reload the views.
        reloadData: async () => {
          await sync.reload();
          dataRefresh.apply();
        },
      });
      await act(async () => {
        await tabA.start();
        await tabB.start();
      });
      expect(tabB.role()).toBe('read-only');

      const submitFromB: SubmitDisposition = (submission) =>
        reviewHarness(db, { writer: tabB }).service.submitDisposition(submission);
      window.location.hash = `#${comparisonPath(fx.runId, pairKey)}`;
      render(
        <HashRouter>
          <App
            writer={tabB}
            handover={tabB}
            dataRefresh={dataRefresh}
            candidateReader={createCandidateReader({
              openDatabase: () => Promise.resolve(db),
              hasher: createRecordingHasher(),
            })}
            comparisonReader={createComparisonReader({ openDatabase: () => Promise.resolve(db) })}
            submitDisposition={submitFromB}
          />
        </HashRouter>,
      );
      await within(screen.getByRole('main')).findByText(copy.comparisonHistoryEmpty);
      for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();

      // Tab A, the writer, commits a decision for this very pair.
      const committed = mustCommit(
        await reviewHarness(db, { writer: tabA, idStart: 0x600000 }).service.submitDisposition({
          target: { runId: fx.runId, pairKey },
          form: form({ disposition: 'Not a duplicate' }),
        }),
      );
      expect(await db.count('decisionEntries')).toBe(1);

      // Tab B's view still shows the old state, but B cannot save from it.
      expect(within(screen.getByRole('main')).getByText(copy.comparisonHistoryEmpty)).toBeVisible();
      const refused = await submitFromB({
        target: { runId: fx.runId, pairKey },
        form: form({ disposition: 'Potential duplicate' }),
      });
      expect(refused.kind).not.toBe('committed');
      expect(await db.count('decisionEntries')).toBe(1);
      expect((await getMetaRecord(db, 'storeRevision'))?.value).toBe(committed.revision);

      // Handover: B is offered the lock. The form stays disabled until the data is reloaded.
      await act(async () => {
        tabA.stop();
        await flush();
      });
      expect(screen.getByText(copy.handoverOfferText)).toBeInTheDocument();
      for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: copy.handoverAccept }));
      await waitFor(() => expect(tabB.role()).toBe('writer'));
      await waitFor(() =>
        expect(
          within(screen.getByRole('main')).queryByText(copy.comparisonHistoryEmpty),
        ).toBeNull(),
      );
      await waitFor(() => expect(screen.getAllByRole('radio')[0]).toBeEnabled());
      tabB.stop();
    },
    TIMEOUT_MS,
  );

  it(
    'a submission started from a view that lagged is refused as a Stale_Write and keeps the entries',
    async () => {
      // The Stale_Write refusal itself is proven in review-service.test.ts; here the same
      // refusal is shown with the entered values returned unchanged for the form to keep.
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const pairKey = fx.pairKeys[0] as PairKey;
      const entered = form({
        disposition: 'Potential duplicate',
        rationale: 'Synthetic draft kept in the form.',
      });
      let release: () => void = () => undefined;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reachedPreparation: () => void = () => undefined;
      const reached = new Promise<void>((resolve) => {
        reachedPreparation = resolve;
      });
      const slow = reviewHarness(db, {
        wrap: (runWrite) => (kind, prepare) =>
          runWrite(kind, async (ctx) => {
            const prepared = await prepare(ctx);
            reachedPreparation();
            await hold;
            return prepared;
          }),
      });
      const pending = slow.service.submitDisposition({
        target: { runId: fx.runId, pairKey },
        form: entered,
      });
      await reached;
      mustCommit(
        await reviewHarness(db, { idStart: 0x700000 }).service.submitDisposition({
          target: { runId: fx.runId, pairKey: fx.pairKeys[1] as PairKey },
          form: form(),
        }),
      );
      release();
      const outcome = await pending;
      expect(outcome.kind).toBe('not-saved');
      if (outcome.kind === 'not-saved') {
        expect(outcome.write.kind).toBe('stale');
        expect(outcome.form).toEqual(entered);
      }
      expect(await db.count('decisionEntries')).toBe(1);
    },
    TIMEOUT_MS,
  );
});
