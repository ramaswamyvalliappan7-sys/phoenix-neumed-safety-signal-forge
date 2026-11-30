// Task 18.2 component tests: the interrupted-operation notice (design 8.3; ADS-20.12,
// ADS-20.13), its acknowledgement, the version-change notice, and the kept form text (ADS-15.11,
// ADS-20.10). The real WriterCoordinator and write gate run against the simulated lock manager.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  createWriteGate,
  type WriteGate,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { InterruptedOperation } from '../../../src/services/interrupted-operations.ts';
import { AppShell } from '../../../src/ui/App.tsx';
import { InterruptedOperationsNotice } from '../../../src/ui/InterruptedOperationsNotice.tsx';
import { copy } from '../../../src/ui/copy.ts';
import {
  createInterruptedOperationsStore,
  formatUtcStart,
  interruptedOperationText,
  type InterruptedOperationsStore,
} from '../../../src/ui/interrupted-operations.ts';
import { createSimulatedLockManager, flush } from '../../support/lock-manager.ts';

const made: WriterCoordinator[] = [];
afterEach(() => {
  for (const c of made.splice(0)) c.stop();
});

const LATE: InterruptedOperation = {
  operationId: 'op_late',
  kind: 'import',
  startedAt: '2026-11-02T14:05:00.000Z',
};
const EARLY: InterruptedOperation = {
  operationId: 'op_early',
  kind: 'screening-run',
  startedAt: '2026-11-01T09:00:00.000Z',
};

/** A tab whose coordinator is confirmed as the Writer_Tab over the given lock manager. */
async function confirmedGate(
  locks = createSimulatedLockManager(),
): Promise<{ coordinator: WriterCoordinator; gate: WriteGate }> {
  const coordinator = createWriterCoordinator({ locks, reloadData: () => Promise.resolve() });
  made.push(coordinator);
  const gate = createWriteGate(coordinator);
  await gate.start();
  await flush();
  return { coordinator, gate };
}

describe('formatting of the interrupted-operation notice (ADS-20.13)', () => {
  it('renders the start time in UTC with day, month, and year', () => {
    expect(formatUtcStart('2026-11-02T14:05:00.000Z')).toBe('14:05 UTC on 2 Nov 2026');
    expect(formatUtcStart('2026-01-09T00:07:00.000Z')).toBe('00:07 UTC on 9 Jan 2026');
  });

  it('falls back to a plain phrase for an invalid time', () => {
    expect(formatUtcStart('not a time')).toBe(copy.interruptedTimeUnknown);
  });

  it('states the operation type, the start time, and that no data was stored', () => {
    expect(interruptedOperationText(LATE)).toBe(
      'An import started at 14:05 UTC on 2 Nov 2026 was not saved. None of its data was stored.',
    );
    expect(interruptedOperationText(EARLY)).toBe(
      'A screening run started at 09:00 UTC on 1 Nov 2026 was not saved. None of its data was stored.',
    );
  });
});

describe('interrupted-operation store (task 18.2)', () => {
  it('reads nothing and shows nothing while this tab is not the confirmed Writer_Tab', async () => {
    const locks = createSimulatedLockManager();
    const holder = createWriterCoordinator({ locks });
    made.push(holder);
    await holder.start();
    const { gate } = await confirmedGate(locks);
    const read = vi.fn(() => Promise.resolve([LATE]));
    const store = createInterruptedOperationsStore({
      writer: gate,
      read,
      acknowledge: vi.fn(() => Promise.resolve({ kind: 'acknowledged' as const })),
    });
    render(<InterruptedOperationsNotice store={store} />);
    expect(read).not.toHaveBeenCalled();
    expect(screen.queryByRole('region')).toBeNull();
    expect(gate.role()).toBe('read-only');
  });

  it('reads once after the writer is confirmed and shows the genuine interruptions', async () => {
    const { gate } = await confirmedGate();
    const read = vi.fn(() => Promise.resolve([EARLY, LATE]));
    const store = createInterruptedOperationsStore({
      writer: gate,
      read,
      acknowledge: vi.fn(() => Promise.resolve({ kind: 'acknowledged' as const })),
    });
    render(<InterruptedOperationsNotice store={store} />);
    expect(await screen.findByText(interruptedOperationText(LATE))).toBeInTheDocument();
    expect(screen.getByText(interruptedOperationText(EARLY))).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: copy.interruptedAcknowledge })).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('acknowledges one notice: only that item leaves the list and a status is announced', async () => {
    const { gate } = await confirmedGate();
    const acknowledge = vi.fn(() => Promise.resolve({ kind: 'acknowledged' as const }));
    const store = createInterruptedOperationsStore({
      writer: gate,
      read: () => Promise.resolve([EARLY, LATE]),
      acknowledge,
    });
    render(<InterruptedOperationsNotice store={store} />);
    await screen.findByText(interruptedOperationText(LATE));
    fireEvent.click(
      screen.getAllByRole('button', { name: copy.interruptedAcknowledge })[1] as HTMLElement,
    );
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(copy.interruptedAcknowledged),
    );
    expect(acknowledge).toHaveBeenCalledWith('op_late');
    expect(screen.queryByText(interruptedOperationText(LATE))).toBeNull();
    expect(screen.getByText(interruptedOperationText(EARLY))).toBeInTheDocument();
  });

  it('keeps the notice and says so when acknowledgement is refused', async () => {
    const { gate } = await confirmedGate();
    const store = createInterruptedOperationsStore({
      writer: gate,
      read: () => Promise.resolve([LATE]),
      acknowledge: () => Promise.resolve({ kind: 'refused' as const }),
    });
    render(<InterruptedOperationsNotice store={store} />);
    await screen.findByText(interruptedOperationText(LATE));
    fireEvent.click(screen.getByRole('button', { name: copy.interruptedAcknowledge }));
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.interruptedAcknowledgeFailed);
    expect(screen.getByText(interruptedOperationText(LATE))).toBeInTheDocument();
  });

  it('shows a read failure in plain language and changes nothing', async () => {
    const { gate } = await confirmedGate();
    const store = createInterruptedOperationsStore({
      writer: gate,
      read: () => Promise.reject(new Error('unreadable')),
      acknowledge: vi.fn(),
    });
    render(<InterruptedOperationsNotice store={store} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.interruptedReadFailed);
  });

  it('clears the notice when the writer role ends, and discards a read that finishes too late', async () => {
    const { coordinator, gate } = await confirmedGate();
    let finish: (items: InterruptedOperation[]) => void = () => undefined;
    const read = vi.fn(
      () =>
        new Promise<InterruptedOperation[]>((resolve) => {
          finish = resolve;
        }),
    );
    const store = createInterruptedOperationsStore({ writer: gate, read, acknowledge: vi.fn() });
    expect(read).toHaveBeenCalledTimes(1);
    act(() => coordinator.stop());
    await act(async () => {
      finish([LATE]);
      await flush();
    });
    expect(store.snapshot().items).toEqual([]);
  });
});

describe('notices in the application shell (task 18.2)', () => {
  it('shows the required version-change message, keeps unsaved form text, and does not remount the page', async () => {
    const { gate } = await confirmedGate();
    const store: InterruptedOperationsStore = createInterruptedOperationsStore({
      writer: gate,
      read: () => Promise.resolve([]),
      acknowledge: vi.fn(),
    });
    render(
      <HashRouter>
        <AppShell writer={gate} interruptedOperations={store}>
          <textarea aria-label="rationale" />
        </AppShell>
      </HashRouter>,
    );
    const field = screen.getByLabelText('rationale') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'my unsaved rationale' } });
    expect(screen.queryByText(copy.versionChangeNotice)).toBeNull();

    act(() => gate.revokeForNewerVersion());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A newer version of the application was opened in another tab. Reload this tab.',
    );
    expect(copy.versionChangeNotice).toBe(
      'A newer version of the application was opened in another tab. Reload this tab.',
    );
    expect(screen.getByLabelText('rationale')).toBe(field);
    expect(field.value).toBe('my unsaved rationale');
    expect(screen.getByRole('status')).toHaveTextContent(copy.readOnlyReasonNewerVersion);
  });
});
