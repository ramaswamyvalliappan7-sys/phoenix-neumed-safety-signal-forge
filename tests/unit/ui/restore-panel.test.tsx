// Task 22.2: the Restore panel (RestorePanel). The RestoreService is a stub so that every result and
// timing can be controlled; the real service is covered by tests/integration/restore-service.test.ts.
// All values are invented.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_ITEM_TYPES } from '../../../src/core/backup/index.ts';
import type { ItemType, ReadOnlyReason } from '../../../src/core/types.ts';
import type {
  ReplacementPreviewResult,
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
      storedItems: counts(3),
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
function chooseMode(label: string = copy.restoreModeAddLabel) {
  fireEvent.click(screen.getByRole('radio', { name: label }));
}
async function check() {
  chooseMode();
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
    chooseMode();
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

// Restore modes (owner-authorised recovery workflow; docs/restore-replace.md).
function replaceStub(confirm: RestoreOutcome | (() => Promise<RestoreOutcome>) = REPLACED) {
  const previewFn = vi.fn((input: unknown) => {
    void input;
    return Promise.resolve(ready());
  });
  const previewReplacementFn = vi.fn((input: unknown) => {
    void input;
    return Promise.resolve(REPLACE_READY);
  });
  const confirmFn = vi.fn((request: unknown) => {
    void request;
    return Promise.resolve(COMMITTED);
  });
  const confirmReplacementFn = vi.fn((request: unknown) => {
    void request;
    return typeof confirm === 'function' ? confirm() : Promise.resolve(confirm);
  });
  const discardFn = vi.fn((previewId: string) => {
    void previewId;
  });
  return {
    service: {
      preview: previewFn,
      confirm: confirmFn,
      previewReplacement: previewReplacementFn,
      confirmReplacement: confirmReplacementFn,
      discard: discardFn,
    } as unknown as RestoreService,
    previewFn,
    previewReplacementFn,
    confirmFn,
    confirmReplacementFn,
    discardFn,
  };
}
function itemCounts(c: number, b: number, rest: number): Record<ItemType, number> {
  return { ...counts(rest), case: c, batch: b };
}
const REPLACE_READY: ReplacementPreviewResult = {
  kind: 'ready',
  previewId: 'preview_7',
  preview: {
    current: itemCounts(20, 3, 4),
    proposed: itemCounts(18, 2, 5),
    restoredConfigsForReferenceOnly: [],
  },
};
const REPLACED: RestoreOutcome = {
  kind: 'replaced',
  revision: 12,
  removed: itemCounts(20, 3, 4),
  stored: itemCounts(18, 2, 5),
  configurationsForReferenceOnly: [],
  notified: true,
};
async function checkReplace() {
  chooseMode(copy.restoreModeReplaceLabel);
  choose();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: copy.restoreCheckButton }));
  });
}
function replaceButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: copy.replaceConfirmButton }) as HTMLButtonElement;
}
function typeWord(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: copy.replaceTypeLabel }), {
    target: { value: text },
  });
}

describe('RestorePanel: restore modes', () => {
  it('preselects no mode, shows both consequences side by side, and checks nothing without a mode', async () => {
    const s = replaceStub();
    const { announced } = renderPanel(s.service);
    const add = screen.getByRole('radio', { name: copy.restoreModeAddLabel }) as HTMLInputElement;
    const replace = screen.getByRole('radio', {
      name: copy.restoreModeReplaceLabel,
    }) as HTMLInputElement;
    expect(add.checked).toBe(false);
    expect(replace.checked).toBe(false);
    expect(screen.getByRole('group', { name: copy.restoreModeLegend })).toBeTruthy();
    for (const text of [
      copy.restoreModeAddKeeps,
      copy.restoreModeAddAdds,
      copy.restoreModeAddLimit,
      copy.restoreModeReplaceRemoves,
      copy.restoreModeReplaceStores,
      copy.restoreModeReplaceAtomic,
      copy.restoreModeReplaceConfirm,
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    // The consequences are the accessible description of each radio button.
    expect(add.getAttribute('aria-describedby')).toBeTruthy();
    expect(
      document.getElementById(add.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toContain(copy.restoreModeAddLimit);
    choose();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: copy.restoreCheckButton }));
    });
    expect(screen.getByText(copy.restoreModeNone)).toBeTruthy();
    expect(announced).toContain(copy.restoreModeNone);
    expect(s.previewFn).not.toHaveBeenCalled();
    expect(s.previewReplacementFn).not.toHaveBeenCalled();
  });
  it('additive mode shows stored-now and added counts and says it cannot remove accidental imports', async () => {
    const s = replaceStub();
    renderPanel(s.service);
    await check();
    expect(s.previewFn).toHaveBeenCalledTimes(1);
    expect(s.previewReplacementFn).not.toHaveBeenCalled();
    expect(screen.getByRole('columnheader', { name: copy.restoreColumnStored })).toBeTruthy();
    expect(
      screen.getByText(
        'Stored now: 3 cases in 3 import batches. This restore adds 2 cases and 2 import batches. Afterwards: 5 cases in 5 import batches.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(copy.restoreAddCannotRemove)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.replaceConfirmButton })).toBeNull();
  });
  it('replacement mode shows current and proposed counts and needs the exact word REPLACE', async () => {
    const onRestored = vi.fn();
    const s = replaceStub();
    const { announced } = renderPanel(s.service, writerSource('writer'), onRestored);
    await checkReplace();
    expect(s.previewReplacementFn).toHaveBeenCalledTimes(1);
    expect(s.previewFn).not.toHaveBeenCalled();
    expect(screen.getByText('Stored now: 20 cases in 3 import batches.')).toBeTruthy();
    expect(screen.getByText('After replacement: 18 cases in 2 import batches.')).toBeTruthy();
    const table = screen.getByRole('table', { name: copy.replaceTableCaption });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(10);
    for (const text of [
      copy.replaceWarningAll,
      copy.replaceWarningHistory,
      copy.replaceWarningUndo,
      copy.replaceWarningSource,
      copy.replaceWarningScope,
      copy.replaceWarningAudit,
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(replaceButton().disabled).toBe(true);
    for (const wrong of ['replace', 'REPLAC', ' REPLACE', 'REPLACE ', 'Replace']) {
      typeWord(wrong);
      expect(replaceButton().disabled, wrong).toBe(true);
      fireEvent.click(replaceButton());
    }
    expect(s.confirmReplacementFn).not.toHaveBeenCalled();
    typeWord('REPLACE');
    expect(replaceButton().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(replaceButton());
    });
    expect(s.confirmReplacementFn).toHaveBeenCalledWith({
      previewId: 'preview_7',
      typed: 'REPLACE',
    });
    expect(s.confirmFn).not.toHaveBeenCalled();
    const text = restoreOutcomeText(REPLACED).text;
    expect(text).toContain('20 cases in 3 import batches');
    expect(text).toContain('18 cases in 2 import batches');
    await waitFor(() => expect(announced).toContain(text));
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: copy.replaceConfirmButton })).toBeNull();
  });
  it('cancel discards the replacement preview and confirms nothing', async () => {
    const s = replaceStub();
    const { announced } = renderPanel(s.service);
    await checkReplace();
    typeWord('REPLACE');
    fireEvent.click(screen.getByRole('button', { name: copy.restoreCancelButton }));
    expect(s.discardFn).toHaveBeenCalledWith('preview_7');
    expect(s.confirmReplacementFn).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: copy.replaceConfirmButton })).toBeNull();
    expect(screen.getByText(copy.restoreCancelled)).toBeTruthy();
    expect(announced).toContain(copy.restoreCancelled);
  });
  it('switching the mode discards a pending preview', async () => {
    const s = replaceStub();
    renderPanel(s.service);
    await checkReplace();
    chooseMode(copy.restoreModeAddLabel);
    expect(s.discardFn).toHaveBeenCalledWith('preview_7');
    expect(screen.queryByRole('button', { name: copy.replaceConfirmButton })).toBeNull();
    expect(s.confirmReplacementFn).not.toHaveBeenCalled();
  });
  it('keeps the replacement disabled in a read-only tab even with REPLACE typed', async () => {
    const s = replaceStub();
    renderPanel(s.service, writerSource('read-only', 'lock-held-elsewhere'));
    await checkReplace();
    typeWord('REPLACE');
    expect(replaceButton().disabled).toBe(true);
    fireEvent.click(replaceButton());
    expect(s.confirmReplacementFn).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(new RegExp(copy.restoreWriterUnavailable.slice(0, 40))).length,
    ).toBeGreaterThan(0);
  });
  it('shows a refused replacement check as problems and offers no replacement button', async () => {
    const s = replaceStub();
    (
      s.previewReplacementFn as unknown as { mockImplementation: (f: () => unknown) => void }
    ).mockImplementation(() =>
      Promise.resolve({
        kind: 'refused',
        refusal: {
          ok: false,
          stage: 'privacy',
          problems: ['Field rationale matches the email privacy pattern (strong match).'],
          details: [],
          truncated: false,
        },
      }),
    );
    renderPanel(s.service);
    await checkReplace();
    expect(screen.getByText(copy.restoreRefusedHeading)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.replaceConfirmButton })).toBeNull();
  });
  it('words the replaced and wrong-mode outcomes without forbidden wording', () => {
    for (const outcome of [
      REPLACED,
      { kind: 'refused', reason: 'wrong-mode' },
    ] as RestoreOutcome[]) {
      const { text } = restoreOutcomeText(outcome);
      expect(text.length).toBeGreaterThan(10);
      expect(scanText('restore-outcome', text)).toEqual([]);
    }
  });
});
