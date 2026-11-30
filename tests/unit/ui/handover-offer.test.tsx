// Component tests for the handover offer and the reload after changes in another tab (task
// 18.1; design 8.1, 12.3; ADS-20.3, ADS-20.6, ADS-20.10). The real WriterCoordinator runs
// against the simulated lock manager; tabs of one profile share that manager.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import { AppShell } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { createDataRefresh } from '../../../src/ui/data-refresh.ts';
import { createSimulatedLockManager, flush } from '../../support/lock-manager.ts';

const started: WriterCoordinator[] = [];
afterEach(() => {
  for (const c of started.splice(0)) c.stop();
  window.location.hash = '';
});

function Mounts({ children }: { children?: React.ReactNode }) {
  return <div data-testid="page">{children}</div>;
}

async function offeredTab(reloadData: () => Promise<void>) {
  const locks = createSimulatedLockManager();
  const first = createWriterCoordinator({ locks });
  const second = createWriterCoordinator({ locks, reloadData });
  started.push(first, second);
  await first.start();
  await second.start();
  const dataRefresh = createDataRefresh();
  render(
    <HashRouter>
      <AppShell writer={second} handover={second} dataRefresh={dataRefresh}>
        <Mounts>
          <textarea aria-label="rationale" />
        </Mounts>
      </AppShell>
    </HashRouter>,
  );
  await act(async () => {
    first.stop();
    await flush();
  });
  return { first, second, dataRefresh };
}

describe('handover offer', () => {
  it('shows the exact offer text with two keyboard-operable buttons, only after the lock arrives', async () => {
    const { second } = await offeredTab(() => Promise.resolve());
    expect(screen.getByText(copy.handoverOfferText)).toBeInTheDocument();
    expect(copy.handoverOfferText).toBe(
      'Editing is now available in this tab. Reload data and enable editing?',
    );
    expect(screen.getByRole('region', { name: copy.handoverLabel })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.handoverAccept })).toBeEnabled();
    expect(screen.getByRole('button', { name: copy.handoverDecline })).toBeEnabled();
    expect(second.role()).toBe('read-only');
    expect(screen.getByText(new RegExp(copy.readOnlyStatus))).toBeInTheDocument();
  });

  it('accepting reloads first, then enables editing, announces it, and removes the offer', async () => {
    const reload = vi.fn(() => Promise.resolve());
    const { second } = await offeredTab(reload);
    fireEvent.click(screen.getByRole('button', { name: copy.handoverAccept }));
    await waitFor(() => expect(second.role()).toBe('writer'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(copy.handoverOfferText)).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(copy.handoverAccepted),
    );
  });

  it('a failed reload shows a message, keeps the tab read-only, and keeps the offer', async () => {
    const { second } = await offeredTab(() => Promise.reject(new Error('unreadable')));
    fireEvent.click(screen.getByRole('button', { name: copy.handoverAccept }));
    await waitFor(() => expect(screen.getByText(copy.handoverReloadFailed)).toBeInTheDocument());
    expect(second.role()).toBe('read-only');
    expect(screen.getByRole('button', { name: copy.handoverAccept })).toBeEnabled();
  });

  it('declining releases the lock, keeps the tab read-only, and announces it', async () => {
    const { second } = await offeredTab(() => Promise.resolve());
    fireEvent.click(screen.getByRole('button', { name: copy.handoverDecline }));
    expect(screen.queryByText(copy.handoverOfferText)).toBeNull();
    expect(second.role()).toBe('read-only');
    expect(screen.getByRole('status')).toHaveTextContent(copy.handoverDeclined);
  });

  it('unsaved typed text needs a second confirmation before the reload removes it', async () => {
    const reload = vi.fn(() => Promise.resolve());
    const { second } = await offeredTab(reload);
    fireEvent.change(screen.getByLabelText('rationale'), { target: { value: 'my draft' } });
    fireEvent.click(screen.getByRole('button', { name: copy.handoverAccept }));
    expect(screen.getByText(copy.handoverUnsavedWarning)).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(second.role()).toBe('read-only');
    fireEvent.click(screen.getByRole('button', { name: copy.handoverAccept }));
    await waitFor(() => expect(second.role()).toBe('writer'));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('changes made in another tab', () => {
  it('reloads the views at once when nothing unsaved would be lost', async () => {
    const { dataRefresh } = await offeredTab(() => Promise.resolve());
    const before = screen.getByTestId('page');
    act(() => dataRefresh.markChanged());
    await waitFor(() => expect(screen.getByTestId('page')).not.toBe(before));
    expect(screen.getByRole('status')).toHaveTextContent(copy.remoteChangeReloaded);
  });

  it('keeps unsaved typed text, says so, and reloads only when the user asks', async () => {
    const { dataRefresh } = await offeredTab(() => Promise.resolve());
    const before = screen.getByTestId('page');
    fireEvent.change(screen.getByLabelText('rationale'), { target: { value: 'my draft' } });
    act(() => dataRefresh.markChanged());
    await waitFor(() =>
      expect(screen.getByRole('region', { name: copy.remoteChangeLabel })).toBeInTheDocument(),
    );
    expect(screen.getByTestId('page')).toBe(before);
    expect(screen.getByLabelText('rationale')).toHaveValue('my draft');
    fireEvent.click(screen.getByRole('button', { name: copy.remoteChangeReload }));
    await waitFor(() => expect(screen.getByTestId('page')).not.toBe(before));
  });

  it('shows screening progress text from another tab in the status region', async () => {
    const { dataRefresh } = await offeredTab(() => Promise.resolve());
    act(() =>
      dataRefresh.setScreening('Screening is running in another tab: compared 3 of 9 pairs.'),
    );
    expect(screen.getByRole('status')).toHaveTextContent('compared 3 of 9 pairs');
    act(() => dataRefresh.setScreening(null));
    expect(screen.getByRole('status')).not.toHaveTextContent('compared 3 of 9 pairs');
  });
});
