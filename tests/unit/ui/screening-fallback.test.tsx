// Task 18.1 (final): without BroadcastChannel a read-only tab shows "Screening may be running in
// another tab" for a run it can only infer from a started marker, and never claims that the run
// is definitely running (design 5.11; ADS-20.15). The page reads a real stored marker through the
// real CandidateReader, and the App receives the real writer state. All data is invented.
import 'fake-indexeddb/auto';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import { createCandidateReader } from '../../../src/services/candidate-reader.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { recId } from '../../support/candidate.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { demoCase, seedCases } from '../../support/screening.ts';
import { commit, marker, withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const FALLBACK = 'Screening may be running in another tab';

/** A tab whose lock request was answered: confirmed writer, or read-only when `answer` is null. */
async function tabWith(answer: typeof WRITER_LOCK | null): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(answer);
    await flush();
  });
  return writer;
}

async function storeCasesAndStartedAttempt(db: PnssfDatabase): Promise<void> {
  await seedCases(db, [demoCase(recId(1), 'SYN-0001'), demoCase(recId(2), 'SYN-0002')]);
  await commit(db, ['operations'], async (tx) => {
    await tx
      .objectStore('operations')
      .add(marker('op_started', { kind: 'screening-run', startedAt: '2026-11-05T08:00:00.000Z' }));
  });
}

async function renderCandidates(
  db: PnssfDatabase,
  writer: WriterCoordinator,
  broadcastChannelAvailable: boolean,
) {
  window.location.hash = '#/duplicate-candidates';
  render(
    <HashRouter>
      <App
        writer={writer}
        candidateReader={createCandidateReader({
          openDatabase: () => Promise.resolve(db),
          hasher: createRecordingHasher(),
        })}
        broadcastChannelAvailable={broadcastChannelAvailable}
      />
    </HashRouter>,
  );
  return within(screen.getByRole('main'));
}

describe('screening fallback without BroadcastChannel (task 18.1)', () => {
  it('a read-only tab without BroadcastChannel says the run may be running elsewhere, not that it is running', async () => {
    const db = await fresh.open();
    await storeCasesAndStartedAttempt(db);
    const main = await renderCandidates(db, await tabWith(null), false);
    const badge = await main.findByText(FALLBACK);
    expect(badge).toHaveAttribute('data-screening-fallback');
    expect(main.queryByText(copy.screeningBadgeInProgress)).toBeNull();
    const banner = document.querySelector('[data-screening-banner="in-progress"]');
    expect(banner).toHaveTextContent(copy.screeningBannerInProgressNoChannel);
    expect(banner?.textContent).not.toContain(copy.screeningBannerInProgressElsewhere);
    expect(document.body.textContent).not.toMatch(/Screening is in progress/);
  });

  it('with BroadcastChannel available the existing progress wording stays unchanged', async () => {
    const db = await fresh.open();
    await storeCasesAndStartedAttempt(db);
    const main = await renderCandidates(db, await tabWith(null), true);
    expect(await main.findByText(copy.screeningBadgeInProgress)).toBeInTheDocument();
    expect(main.queryByText(FALLBACK)).toBeNull();
    expect(document.querySelector('[data-screening-fallback]')).toBeNull();
    expect(document.querySelector('[data-screening-banner="in-progress"]')).toHaveTextContent(
      copy.screeningBannerInProgressElsewhere,
    );
  });

  it('shows nothing when no run was ever started, even without BroadcastChannel', async () => {
    const db = await fresh.open();
    await seedCases(db, [demoCase(recId(1), 'SYN-0001'), demoCase(recId(2), 'SYN-0002')]);
    const main = await renderCandidates(db, await tabWith(null), false);
    expect(await main.findByText(copy.screeningBadgeNotYet)).toBeInTheDocument();
    expect(main.queryByText(FALLBACK)).toBeNull();
    expect(document.querySelector('[data-screening-fallback]')).toBeNull();
  });

  it('a confirmed writer is never shown the fallback', async () => {
    const db = await fresh.open();
    await storeCasesAndStartedAttempt(db);
    const main = await renderCandidates(db, await tabWith(WRITER_LOCK), false);
    await waitFor(() => expect(document.querySelector('[data-screening-state]')).not.toBeNull());
    expect(main.queryByText(FALLBACK)).toBeNull();
    expect(document.querySelector('[data-screening-fallback]')).toBeNull();
  });
});
