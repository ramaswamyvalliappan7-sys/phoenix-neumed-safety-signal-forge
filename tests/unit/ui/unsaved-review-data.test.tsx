// Task 18.1 correction: unsaved review data is never discarded silently (ADS-20.3, ADS-20.6,
// ADS-20.10). The tests drive the real Comparison_View and its real disposition form over
// fake-indexeddb, then simulate a change seen in another tab. All data is invented.
import 'fake-indexeddb/auto';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import type { PairKey } from '../../../src/core/types.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { SubmitDisposition } from '../../../src/services/browser-import-service.ts';
import { createCandidateReader } from '../../../src/services/candidate-reader.ts';
import { createComparisonReader } from '../../../src/services/comparison-reader.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App, AppShell } from '../../../src/ui/App.tsx';
import { comparisonPath } from '../../../src/ui/ComparisonPage.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { createDataRefresh } from '../../../src/ui/data-refresh.ts';
import { hasUnsavedWork, useUnsavedWork } from '../../../src/ui/unsaved-work.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import {
  createManualLockManager,
  createSimulatedLockManager,
  flush,
} from '../../support/lock-manager.ts';
import { reviewFixture, reviewHarness } from '../../support/review.ts';
import { withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
configure({ asyncUtilTimeout: 15_000 });
const TIMEOUT_MS = 120_000;
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };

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

async function renderPair(db: PnssfDatabase, dataRefresh = createDataRefresh()) {
  const fx = await reviewFixture(db);
  const writer = await confirmedWriter();
  const { service } = reviewHarness(db, { writer });
  const submit: SubmitDisposition = (submission) => service.submitDisposition(submission);
  window.location.hash = `#${comparisonPath(fx.runId, fx.pairKeys[0] as PairKey)}`;
  const view = render(
    <HashRouter>
      <App
        writer={writer}
        candidateReader={createCandidateReader({
          openDatabase: () => Promise.resolve(db),
          hasher: createRecordingHasher(),
        })}
        comparisonReader={createComparisonReader({ openDatabase: () => Promise.resolve(db) })}
        submitDisposition={submit}
        dataRefresh={dataRefresh}
      />
    </HashRouter>,
  );
  await within(screen.getByRole('main')).findByRole('table', {
    name: copy.comparisonSignalsCaption,
  });
  await waitFor(() => expect(screen.getAllByRole('radio')[0]).toBeEnabled());
  return { view, dataRefresh };
}

function keptNotice() {
  return screen.getByRole('region', { name: copy.remoteChangeLabel });
}

describe('a pending remote refresh never discards unsaved review entries', () => {
  it(
    'a selected disposition with an empty rationale is kept',
    async () => {
      const db = await fresh.open();
      const { dataRefresh } = await renderPair(db);
      const radio = screen.getAllByRole('radio')[0] as HTMLInputElement;
      fireEvent.click(radio);
      expect(radio).toBeChecked();
      expect(screen.getByLabelText(copy.reviewFieldRationale)).toHaveValue('');
      act(() => dataRefresh.markChanged());
      await waitFor(() => expect(keptNotice()).toBeInTheDocument());
      expect(document.body.contains(radio)).toBe(true);
      expect(radio).toBeChecked();
      // Only the user's explicit choice reloads, and then the entries are gone.
      fireEvent.click(within(keptNotice()).getByRole('button', { name: copy.remoteChangeReload }));
      await waitFor(() => expect(document.body.contains(radio)).toBe(false));
      await waitFor(() => {
        for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();
      });
    },
    TIMEOUT_MS,
  );

  it(
    'a modified reviewer identity alone is kept',
    async () => {
      const db = await fresh.open();
      const { dataRefresh } = await renderPair(db);
      const identity = screen.getByLabelText(copy.reviewFieldReviewerIdentity);
      fireEvent.change(identity, { target: { value: 'Reviewer B (demo)' } });
      act(() => dataRefresh.markChanged());
      await waitFor(() => expect(keptNotice()).toBeInTheDocument());
      expect(document.body.contains(identity)).toBe(true);
      expect(identity).toHaveValue('Reviewer B (demo)');
      expect(screen.getAllByRole('radio').every((r) => !(r as HTMLInputElement).checked)).toBe(
        true,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'a rationale alone is kept',
    async () => {
      const db = await fresh.open();
      const { dataRefresh } = await renderPair(db);
      const rationale = screen.getByLabelText(copy.reviewFieldRationale);
      fireEvent.change(rationale, { target: { value: 'Synthetic draft rationale.' } });
      act(() => dataRefresh.markChanged());
      await waitFor(() => expect(keptNotice()).toBeInTheDocument());
      expect(document.body.contains(rationale)).toBe(true);
      expect(rationale).toHaveValue('Synthetic draft rationale.');
    },
    TIMEOUT_MS,
  );

  it(
    'a clean form is reloaded at once and the change is announced',
    async () => {
      const db = await fresh.open();
      const { dataRefresh } = await renderPair(db);
      const radio = screen.getAllByRole('radio')[0] as HTMLInputElement;
      expect(hasUnsavedWork()).toBe(false);
      act(() => dataRefresh.markChanged());
      await waitFor(() => expect(document.body.contains(radio)).toBe(false));
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent(copy.remoteChangeReloaded),
      );
      expect(screen.queryByRole('region', { name: copy.remoteChangeLabel })).toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    'the form stops counting as unsaved work when it is removed',
    async () => {
      const db = await fresh.open();
      const { view } = await renderPair(db);
      fireEvent.click(screen.getAllByRole('radio')[0] as HTMLInputElement);
      await waitFor(() => expect(hasUnsavedWork()).toBe(true));
      view.unmount();
      expect(hasUnsavedWork()).toBe(false);
    },
    TIMEOUT_MS,
  );
});

describe('a handover never discards unsaved entries silently', () => {
  function DirtyForm() {
    useUnsavedWork(true);
    return <p>An unsaved selection</p>;
  }

  it('asks for a second confirmation before the reload, and reloads only after it', async () => {
    const locks = createSimulatedLockManager();
    const first = createWriterCoordinator({ locks });
    const reload = vi.fn(() => Promise.resolve());
    const second = createWriterCoordinator({ locks, reloadData: reload });
    await first.start();
    await second.start();
    render(
      <HashRouter>
        <AppShell writer={second} handover={second} dataRefresh={createDataRefresh()}>
          <DirtyForm />
        </AppShell>
      </HashRouter>,
    );
    await act(async () => {
      first.stop();
      await flush();
    });
    fireEvent.click(screen.getByRole('button', { name: copy.handoverAccept }));
    expect(screen.getByText(copy.handoverUnsavedWarning)).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(second.role()).toBe('read-only');
    fireEvent.click(screen.getByRole('button', { name: copy.handoverAccept }));
    await waitFor(() => expect(second.role()).toBe('writer'));
    expect(reload).toHaveBeenCalledTimes(1);
    second.stop();
  });
});
