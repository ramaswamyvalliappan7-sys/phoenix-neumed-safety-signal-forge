// Task 23.1: the Local data page. Services are stubs; the panels themselves are covered by the
// backup, restore, and export panel tests. All values are invented.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_ITEM_TYPES } from '../../../src/core/backup/index.ts';
import type { ReadOnlyReason } from '../../../src/core/types.ts';
import type { BackupService } from '../../../src/services/backup-service.ts';
import type { ExportService } from '../../../src/services/export-service.ts';
import { createPersistenceMonitor } from '../../../src/services/platform/storage-persistence.ts';
import type { RestoreService } from '../../../src/services/restore-service.ts';
import { App, PRIMARY_NAVIGATION } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import type { WriterStatusSource } from '../../../src/ui/StatusBar.tsx';
afterEach(() => {
  window.location.hash = '';
});
function writerSource(
  phase: 'writer' | 'read-only',
  reason: ReadOnlyReason | null = null,
): WriterStatusSource {
  return {
    phase: () => phase,
    readOnlyReason: () => reason,
    onRoleChange: () => () => undefined,
  } as unknown as WriterStatusSource;
}
const counts = Object.fromEntries(BACKUP_ITEM_TYPES.map((t) => [t, 1]));
const restoreStub = {
  preview: vi.fn(() =>
    Promise.resolve({
      kind: 'ready' as const,
      previewId: 'preview_1',
      nothingToAdd: false,
      preview: {
        storedItems: counts,
        newItems: counts,
        identicalItems: counts,
        conflicts: [],
        restoredConfigsForReferenceOnly: [],
        willOfferFullScreening: false,
      },
    }),
  ),
  confirm: vi.fn(),
} as unknown as RestoreService;
const backupStub = { createBackup: vi.fn() } as unknown as BackupService;
const exportStub = { exportCsv: vi.fn() } as unknown as ExportService;
function renderPage(
  options: {
    persistence?: ReturnType<typeof createPersistenceMonitor> | null;
    writer?: WriterStatusSource;
    services?: boolean;
  } = {},
) {
  window.location.hash = '#/local-data';
  const services = options.services !== false;
  return render(
    <HashRouter>
      <App
        writer={options.writer ?? writerSource('writer')}
        persistence={options.persistence ?? null}
        {...(services
          ? { backupService: backupStub, restoreService: restoreStub, exporter: exportStub }
          : {})}
      />
    </HashRouter>,
  );
}
function main() {
  return screen.getByRole('main');
}
describe('Local data page statements', () => {
  it('is in the primary navigation and has a level-1 heading', () => {
    expect(PRIMARY_NAVIGATION.map((i) => i.path)).toContain('/local-data');
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: copy.navLocalData })).toBeVisible();
  });
  it('states where data is stored, that it is not synchronised or uploaded, and offline limits', () => {
    renderPage();
    for (const text of [
      copy.localDataLocationStored,
      copy.localDataLocationNoSync,
      copy.localDataLocationNoUpload,
      copy.localDataLocationOffline,
    ]) {
      expect(within(main()).getByText(text)).toBeVisible();
    }
    expect(main()).toHaveTextContent("this browser's site storage");
    expect(main()).toHaveTextContent('not automatically synchronised between browsers');
    expect(main()).toHaveTextContent('does not upload');
  });
  it('explains data loss causes and the backup recommendation', () => {
    renderPage();
    for (const text of [
      copy.localDataLossCleared,
      copy.localDataLossCauses,
      copy.localDataLossBackup,
    ]) {
      expect(within(main()).getByText(text)).toBeVisible();
    }
    expect(main()).toHaveTextContent('profile');
    expect(main()).toHaveTextContent('eviction');
  });
  it('states the regulatory limitations', () => {
    renderPage();
    expect(main()).toHaveTextContent(
      'not clinically validated and not regulatory-approved records',
    );
    expect(main()).toHaveTextContent('not a regulatory-compliant audit trail');
    expect(main()).toHaveTextContent('not a production pharmacovigilance safety database');
  });
  it('warns that site-data removal is permanent, includes Decision_History, and says back up first', () => {
    renderPage();
    const section = screen.getByRole('region', { name: copy.localDataRemovalHeading });
    expect(section).toHaveTextContent('permanently deletes every item');
    expect(section).toHaveTextContent('complete Decision_History');
    expect(section).toHaveTextContent('cannot be undone');
    expect(section).toHaveTextContent('Create a backup first.');
  });
  it('names no browser-specific menu steps and offers no delete-all control', () => {
    renderPage();
    expect(main()).not.toHaveTextContent(/chrome|edge|firefox|safari|privacy and security/i);
    for (const button of within(main()).queryAllByRole('button')) {
      expect(button.textContent ?? '').not.toMatch(/delete|remove|clear|erase|wipe/i);
    }
    expect(screen.queryByRole('button', { name: /delete all/i })).toBeNull();
  });
});
describe('Local data page persistence status', () => {
  async function monitorFor(storage: Parameters<typeof createPersistenceMonitor>[0]) {
    const monitor = createPersistenceMonitor(storage);
    monitor.observe();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    return monitor;
  }
  it.each([
    ['granted', { persisted: () => Promise.resolve(true) }, copy.localDataPersistenceGranted],
    [
      'not granted',
      { persisted: () => Promise.resolve(false) },
      copy.localDataPersistenceNotGranted,
    ],
    ['unsupported', {}, copy.localDataPersistenceUnsupported],
  ])('shows %s', async (_name, storage, expected) => {
    const monitor = await monitorFor(storage);
    renderPage({ persistence: monitor });
    const section = main().querySelector('[data-local-data-persistence]') as HTMLElement;
    expect(section).toHaveTextContent(expected);
    expect(section).toHaveTextContent(copy.localDataPersistenceNote);
    expect(section.querySelector('[aria-live="polite"]')).not.toBeNull();
  });
  it('shows unsupported when the browser has no storage manager', () => {
    renderPage({ persistence: createPersistenceMonitor(null) });
    expect(main()).toHaveTextContent(copy.localDataPersistenceUnsupported);
  });
  it('shows an unknown status without a monitor', () => {
    renderPage({ persistence: null });
    expect(main()).toHaveTextContent(copy.localDataPersistenceUnknown);
  });
  it('never claims that persistence guarantees survival', async () => {
    const monitor = await monitorFor({ persisted: () => Promise.resolve(true) });
    renderPage({ persistence: monitor });
    const section = main().querySelector('[data-local-data-persistence]') as HTMLElement;
    expect(section.textContent).not.toMatch(/guaranteed to|will be kept|safe from/i);
    expect(section).toHaveTextContent('does not guarantee');
  });
});
describe('Local data page controls', () => {
  it('hosts backup, restore, and all four CSV export controls, once each', () => {
    renderPage();
    const m = main();
    expect(within(m).getAllByRole('button', { name: copy.backupButton })).toHaveLength(1);
    expect(within(m).getByRole('button', { name: copy.restoreCheckButton })).toBeVisible();
    for (const name of [
      copy.exportButtonValidation,
      copy.exportButtonCandidates,
      copy.exportButtonDecisions,
      copy.exportButtonComments,
    ]) {
      expect(within(m).getAllByRole('button', { name })).toHaveLength(1);
    }
    expect(m.querySelectorAll('[data-backup-panel]')).toHaveLength(1);
  });
  it('no longer hosts backup or restore on the Batches page', () => {
    window.location.hash = '#/batches';
    render(
      <HashRouter>
        <App
          writer={writerSource('writer')}
          backupService={backupStub}
          restoreService={restoreStub}
        />
      </HashRouter>,
    );
    expect(document.querySelector('[data-backup-panel]')).toBeNull();
    expect(screen.queryByRole('button', { name: copy.restoreCheckButton })).toBeNull();
  });
  it('keeps backup and export enabled and disables restore confirmation with a visible reason in a Read_Only_Tab', async () => {
    renderPage({ writer: writerSource('read-only', 'lock-held-elsewhere') });
    expect(screen.getByRole('button', { name: copy.backupButton })).toBeEnabled();
    expect(screen.getByRole('button', { name: copy.exportButtonDecisions })).toBeEnabled();
    fireEvent.click(screen.getByRole('radio', { name: copy.restoreModeAddLabel }));
    fireEvent.change(screen.getByLabelText(copy.restoreFileLabel), {
      target: { files: [new File(['{}'], 'backup.json', { type: 'application/json' })] },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: copy.restoreCheckButton }));
    });
    const confirm = await screen.findByRole('button', { name: copy.restoreConfirmButton });
    expect(confirm).toBeDisabled();
    await waitFor(() => expect(main()).toHaveTextContent(copy.restoreWriterUnavailable));
  });
  it('shows no panels when no services are given, but still shows the statements', () => {
    renderPage({ services: false });
    expect(screen.queryByRole('button', { name: copy.backupButton })).toBeNull();
    expect(within(main()).getByText(copy.localDataLocationStored)).toBeVisible();
  });
  it('uses labelled sections and renders no markup from text', () => {
    renderPage();
    for (const section of main().querySelectorAll('section')) {
      expect(section.getAttribute('aria-labelledby')).toBeTruthy();
    }
    expect(main().querySelector('script')).toBeNull();
    expect(main().querySelectorAll('h2').length).toBeGreaterThanOrEqual(6);
  });
});
