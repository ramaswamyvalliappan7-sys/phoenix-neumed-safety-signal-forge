// Task 22.2: the Restore panel (RestorePanel). The RestoreService is a stub so that every result and
// timing can be controlled; the real service is covered by tests/integration/restore-service.test.ts.
// All values are invented.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_ITEM_TYPES } from '../../../src/core/backup/index.ts';
import type { ItemType, ReadOnlyReason } from '../../../src/core/types.ts';
import type {
  RestoreOutcome,
  RestorePreviewResult,
  RestoreService,
} from '../../../src/services/restore-service.ts';
import { AnnouncerProvider } from '../../../src/ui/announcer.ts';
import { copy } from '../../../src/ui/copy.ts';
import { RestorePanel, restoreOutcomeText } from '../../../src/ui/RestorePanel.tsx';
import type { WriterStatusSource } from '../../../src/ui/StatusBar.tsx';
import { scanText } from '../../support/forbidden-wording.ts';

afterEach(() => {
  window.location.hash = '';
});

function counts(value: number): Record<ItemType, number> {
  return Object.fromEntries(BACKUP_ITEM_TYPES.map((t) => [t, value])) as Record<ItemType, number>;
}
function writerSource(
  phase: 'writer' | 'read-only' | 'requesting',
  reason: ReadOnlyReason | null = null,
): WriterStatusSource {
  return {
    phase: () => phase,
    readOnlyReason: () => reason,
    onRoleChange: () => () => undefined,
  } as unknown as WriterStatusSource;
}
function ready(extra: Partial<Extract<RestorePreviewResult, { kind: 'ready' }>['preview']> = {}) {
  return {
    kind: 'ready' as const,
    previewId: 'preview_1',
    nothingToAdd: false,
    preview: {
      newItems: counts(2),
      identicalItems: counts(1),
      conflicts: [],
      restoredConfigsForReferenceOnly: [],
      willOfferFullScreening: false,
      ...extra,
    },
  };
}
const COMMITTED: RestoreOutcome = {
  kind: 'committed',
  revision: 8,
  added: counts(2),
  identical: counts(1),
  configurationsForReferenceOnly: [],
  offerFullScreening: true,
  notified: true,
};
function stub(
  preview: RestorePreviewResult | (() => Promise<RestorePreviewResult>),
  confirm: RestoreOutcome | (() => Promise<RestoreOutcome>) = COMMITTED,
) {
  const previewFn = vi.fn((input: unknown) => {
    void input;
    return typeof preview === 'function' ? preview() : Promise.resolve(preview);
  });
  const confirmFn = vi.fn((request: unknown) => {
    void request;
    return typeof confirm === 'function' ? confirm() : Promise.resolve(confirm);
  });
  return {
    service: { preview: previewFn, confirm: confirmFn } as unknown as RestoreService,
    previewFn,
    confirmFn,
  };
}
function renderPanel(
  restore: RestoreService | null,
  writer: WriterStatusSource = writerSource('writer'),
  onRestored?: () => void,
) {
  const announced: string[] = [];
  const view = render(
    <HashRouter>
      <AnnouncerProvider value={(text) => announced.push(text)}>
        <RestorePanel restore={restore} writer={writer} {...(onRestored ? { onRestored } : {})} />
      </AnnouncerProvider>
    </HashRouter>,
  );
  return { ...view, announced };
}
function choose(name = 'backup.json') {
  fireEvent.change(screen.getByLabelText(copy.restoreFileLabel), {
    target: { files: [new File(['{}'], name, { type: 'application/json' })] },
  });
}
async function check() {
  choose();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: copy.restoreCheckButton }));
  });
}

describe('RestorePanel', () => {
  it('states the rules and starts nothing by itself', () => {
    const { service, previewFn, confirmFn } = stub(ready());
    renderPanel(service);
    for (const text of [
      copy.restoreStatementAddOnly,
      copy.restoreStatementRefusal,
      copy.restoreStatementScreening,
      copy.restoreStatementConfiguration,
      copy.restoreStatementOffline,
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(previewFn).not.toHaveBeenCalled();
    expect(confirmFn).not.toHaveBeenCalled();
  });
  it('asks for a file first', async () => {
    const { service, previewFn } = stub(ready());
    const { announced } = renderPanel(service);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: copy.restoreCheckButton }));
    });
    expect(screen.getByText(copy.restoreNoFile)).toBeTruthy();
    expect(announced).toContain(copy.restoreNoFile);
    expect(previewFn).not.toHaveBeenCalled();
  });
  it('shows the preview counts for all ten item types, and confirms only on the button', async () => {
    const { service, previewFn, confirmFn } = stub(
      ready({
        willOfferFullScreening: true,
        restoredConfigsForReferenceOnly: ['cfg_0123456789abcdef'],
      }),
    );
    renderPanel(service);
    await check();
    expect(previewFn).toHaveBeenCalledTimes(1);
    const table = screen.getByRole('table');
    expect(table.querySelectorAll('tbody tr')).toHaveLength(10);
    expect(screen.getByText(copy.restoreNotCompared)).toBeTruthy();
    expect(screen.getByText(/cfg_0123456789abcdef/)).toBeTruthy();
    expect(screen.getByText(copy.restorePreviewLead)).toBeTruthy();
    expect(confirmFn).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: copy.restoreConfirmButton }));
    });
    expect(confirmFn).toHaveBeenCalledWith({ previewId: 'preview_1', confirmed: true });
  });
  it('announces the committed outcome, offers a full screening link, and starts no screening', async () => {
    const onRestored = vi.fn();
    const { service } = stub(ready());
    const { announced } = renderPanel(service, writerSource('writer'), onRestored);
    await check();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: copy.restoreConfirmButton }));
    });
    const text = restoreOutcomeText(COMMITTED).text;
    await waitFor(() => expect(announced).toContain(text));
    expect(onRestored).toHaveBeenCalledTimes(1);
    const link = screen.getByRole('link', { name: copy.restoreOfferLink });
    expect(link.getAttribute('href')).toBe('#/duplicate-candidates');
    expect(screen.getAllByText(copy.restoreNotCompared).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: copy.restoreConfirmButton })).toBeNull();
  });
  it('disables Confirm restore in a read-only tab with a visible text reason', async () => {
    const { service, confirmFn } = stub(ready());
    renderPanel(service, writerSource('read-only', 'lock-held-elsewhere'));
    await check();
    const button = screen.getByRole('button', { name: copy.restoreConfirmButton });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(new RegExp(copy.restoreWriterUnavailable.slice(0, 40)))).toBeTruthy();
    fireEvent.click(button);
    expect(confirmFn).not.toHaveBeenCalled();
  });
  it('explains while the tab is still checking for exclusive access', async () => {
    const { service } = stub(ready());
    renderPanel(service, writerSource('requesting'));
    await check();
    expect(screen.getByText(copy.restoreWriterPending)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: copy.restoreConfirmButton }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
  it('shows refusal problems as text, never as markup (P34), and announces the refusal', async () => {
    const hostile = '<img src=x onerror="alert(1)"> <b>bold</b>';
    const { service } = stub({
      kind: 'refused',
      refusal: {
        ok: false,
        stage: 'schema',
        problems: [hostile, 'Second problem.'],
        details: [],
        truncated: true,
      },
    });
    const { announced, container } = renderPanel(service);
    await check();
    expect(screen.getByText(hostile)).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText(copy.restoreRefusedMore)).toBeTruthy();
    expect(announced).toContain(copy.restoreRefusedHeading);
    expect(screen.queryByRole('button', { name: copy.restoreConfirmButton })).toBeNull();
  });
  it('ignores a superseded preview result and shows nothing for it', async () => {
    const { service } = stub({ kind: 'superseded' });
    renderPanel(service);
    await check();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: copy.restoreConfirmButton })).toBeNull();
  });
  it('shows fixed wording for an unexpected check or confirm failure, without exception text (P33)', async () => {
    const boom = stub(() => Promise.reject(new Error('secret-value-123')));
    const first = renderPanel(boom.service);
    await check();
    expect(screen.getByText(copy.restoreFailedUnexpected)).toBeTruthy();
    expect(first.container.textContent).not.toContain('secret-value-123');
    expect(first.announced).toContain(copy.restoreFailedUnexpected);
    first.unmount();
    const confirmBoom = stub(ready(), () => Promise.reject(new Error('secret-value-456')));
    const second = renderPanel(confirmBoom.service);
    await check();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: copy.restoreConfirmButton }));
    });
    expect(second.container.textContent).not.toContain('secret-value-456');
    expect(second.announced).toContain(copy.restoreFailedUnexpected);
    expect(screen.queryByRole('button', { name: copy.restoreConfirmButton })).toBeNull();
  });
  it('ends the preview after an uncertain failure, a stale result, or a refusal', async () => {
    for (const outcome of [
      { kind: 'stale' },
      { kind: 'refused', reason: 'superseded' },
      { kind: 'failed', cause: 'unknown', message: copy.restoreFailedUnexpected, uncertain: true },
    ] as RestoreOutcome[]) {
      const { service } = stub(ready(), outcome);
      const view = renderPanel(service);
      await check();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: copy.restoreConfirmButton }));
      });
      expect(screen.queryByRole('button', { name: copy.restoreConfirmButton })).toBeNull();
      view.unmount();
    }
  });
  it('keeps the preview after a refusal because this tab is not the writer', async () => {
    const { service } = stub(ready(), { kind: 'not-writer', reason: 'lock-held-elsewhere' });
    renderPanel(service);
    await check();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: copy.restoreConfirmButton }));
    });
    expect(screen.getByRole('button', { name: copy.restoreConfirmButton })).toBeTruthy();
  });
  it('shows the unavailable text when there is no service', () => {
    renderPanel(null);
    expect(screen.getByText(copy.restoreUnavailable)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: copy.restoreCheckButton }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
  it('words every outcome without forbidden wording and without claiming rollback when uncertain', () => {
    const outcomes: RestoreOutcome[] = [
      COMMITTED,
      { kind: 'already-present', identical: counts(1) },
      { kind: 'stale' },
      { kind: 'not-confirmed' },
      { kind: 'not-writer', reason: 'no-web-locks' },
      { kind: 'refused', reason: 'plan-invalid' },
      { kind: 'refused', reason: 'configuration-invalid' },
      { kind: 'refused', reason: 'busy' },
      { kind: 'refused', reason: 'unknown-preview' },
      { kind: 'failed', cause: 'unknown', message: copy.restoreFailedUnexpected, uncertain: true },
    ];
    for (const outcome of outcomes) {
      const { text } = restoreOutcomeText(outcome);
      expect(text.length).toBeGreaterThan(10);
      expect(scanText('restore-outcome', text)).toEqual([]);
    }
    expect(copy.restoreFailedUnexpected).toContain('not known whether anything was stored');
  });
});
