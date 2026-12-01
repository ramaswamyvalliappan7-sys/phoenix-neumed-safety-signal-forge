// Task 21.1: the Local backup control (BackupPanel) and its placement. The BackupService is a stub
// here so that every outcome and timing can be controlled; the real service is covered by
// tests/integration/backup-service.test.ts. All values are invented.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_DISCLAIMER, BACKUP_NOTICE } from '../../../src/core/backup/index.ts';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { BackupOutcome, BackupService } from '../../../src/services/backup-service.ts';
import { App } from '../../../src/ui/App.tsx';
import { BackupPanel, backupOutcomeText } from '../../../src/ui/BackupPanel.tsx';
import { AnnouncerProvider } from '../../../src/ui/announcer.ts';
import { copy } from '../../../src/ui/copy.ts';
import { scanText } from '../../support/forbidden-wording.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { recId } from '../../support/candidate.ts';

afterEach(() => {
  window.location.hash = '';
});

const COUNTS = {
  batch: 1,
  case: 2,
  importReport: 1,
  validationRun: 1,
  finding: 3,
  screeningConfig: 1,
  screeningRun: 1,
  candidatePair: 1,
  reviewerComment: 0,
  decisionEntry: 0,
};
const STARTED: BackupOutcome = {
  kind: 'download-started',
  fileName: 'pnssf_backup_20261102T140509123Z.json',
  byteLength: 1000,
  counts: COUNTS,
  itemCount: 11,
  storeRevision: 4,
};

function stub(outcome: BackupOutcome | (() => Promise<BackupOutcome>)) {
  const createBackup = vi.fn<() => Promise<BackupOutcome>>(() =>
    typeof outcome === 'function' ? outcome() : Promise.resolve(outcome),
  );
  return { service: { createBackup } as BackupService, createBackup };
}

function renderPanel(backup: BackupService | null) {
  const announced: string[] = [];
  const view = render(
    <AnnouncerProvider value={(text) => announced.push(text)}>
      <BackupPanel backup={backup} />
    </AnnouncerProvider>,
  );
  return { ...view, announced };
}

describe('BackupPanel statement and controls', () => {
  it('shows the complete notice and disclaimer before the button, and starts nothing by itself', () => {
    const { service, createBackup } = stub(STARTED);
    renderPanel(service);
    const button = screen.getByRole('button', { name: copy.backupButton });
    for (const text of [BACKUP_NOTICE, BACKUP_DISCLAIMER]) {
      const element = screen.getByText(text);
      expect(
        element.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
        text,
      ).toBeTruthy();
    }
    expect(BACKUP_NOTICE).toBe('Synthetic demonstration data only. Not a regulatory record.');
    expect(createBackup).not.toHaveBeenCalled();
  });

  it('states that the checksum detects accidental damage only, and claims no authenticity', () => {
    expect(copy.backupStatementChecksum).toContain('accidental damage');
    expect(copy.backupStatementChecksum).toContain('does not show that a file is unaltered');
    for (const key of ['backupStatementChecksum', 'backupScope', 'backupAvailability'] as const) {
      expect(copy[key].toLowerCase()).not.toMatch(/authentic|tamper|signed|guarantee/);
    }
  });

  it('uses wording that passes the forbidden-wording scan', () => {
    for (const [key, text] of Object.entries(copy)) {
      if (!key.startsWith('backup')) continue;
      expect(scanText(key, text), key).toEqual([]);
    }
  });

  it('starts one backup, shows and announces the outcome, and says only that a download was requested', async () => {
    const { service, createBackup } = stub(STARTED);
    const { announced } = renderPanel(service);
    fireEvent.click(screen.getByRole('button', { name: copy.backupButton }));
    await waitFor(() => expect(document.querySelector('[data-backup-outcome]')).not.toBeNull());
    expect(createBackup).toHaveBeenCalledTimes(1);
    const outcome = document.querySelector('[data-backup-outcome]') as HTMLElement;
    expect(outcome.dataset['backupOutcome']).toBe('success');
    expect(outcome).toHaveTextContent('the browser was asked to download');
    expect(outcome).toHaveTextContent('pnssf_backup_20261102T140509123Z.json');
    expect(outcome).toHaveTextContent('cannot confirm that it was saved');
    expect(announced.at(-1)).toBe(backupOutcomeText(STARTED).text);
    expect(document.activeElement).toBe(outcome);
  });

  it('ignores a second activation while a backup is under way', async () => {
    let release: (outcome: BackupOutcome) => void = () => undefined;
    const { service, createBackup } = stub(
      () => new Promise<BackupOutcome>((resolve) => (release = resolve)),
    );
    renderPanel(service);
    const button = screen.getByRole('button', { name: copy.backupButton });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(createBackup).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => {
      release(STARTED);
      await flush();
    });
    await waitFor(() => expect(button).toBeEnabled());
  });

  it('is disabled with a text reason when no service is available', () => {
    renderPanel(null);
    const button = screen.getByRole('button', { name: copy.backupButton });
    expect(button).toBeDisabled();
    expect(screen.getByText(copy.backupUnavailable)).toBeInTheDocument();
  });

  it('shows an unexpected exception without its message', async () => {
    const createBackup = vi.fn(() => Promise.reject(new Error('stored-text-leak')));
    const { announced } = renderPanel({ createBackup } as BackupService);
    fireEvent.click(screen.getByRole('button', { name: copy.backupButton }));
    await waitFor(() => expect(announced.at(-1)).toBe(copy.backupFailedUnexpected));
    expect(document.body).not.toHaveTextContent('stored-text-leak');
  });
});

describe('backupOutcomeText', () => {
  it('describes every refusal and failure with only safe names, identifiers, and fixed wording', () => {
    const rec = recId(1);
    const outcomes: BackupOutcome[] = [
      {
        kind: 'refused-privacy',
        field: 'sourceData.cases[].source.narrative.text',
        itemId: rec,
        category: 'email-like',
        strength: 'strong',
      },
      {
        kind: 'refused-privacy',
        field: 'ruleOutput.findings[].message',
        itemId: null,
        category: 'personal-name-like',
        strength: 'weak',
      },
      {
        kind: 'refused-identifier',
        field: 'sourceData.cases[].recordId',
        itemId: null,
        reason: 'format',
      },
      {
        kind: 'refused-identifier',
        field: 'ruleOutput.findings[].recordId',
        itemId: rec,
        reason: 'missing',
      },
      {
        kind: 'refused-identifier',
        field: 'sourceData.batches[].importReportId',
        itemId: null,
        reason: 'relationship',
      },
      {
        kind: 'refused-identifier',
        field: 'reviewDispositions.decisionEntries[].recordedAt',
        itemId: rec,
        reason: 'malformed',
      },
      { kind: 'refused-size', byteLength: 20_000_001, limitBytes: 20_000_000 },
      ...(
        [
          'invalid-app-version',
          'read-failed',
          'invalid-timestamp',
          'not-representable',
          'checksum-failed',
          'integrity-check-failed',
          'download-failed',
        ] as const
      ).map((reason) => ({ kind: 'failed', reason }) as const),
    ];
    for (const outcome of outcomes) {
      const { tone, text } = backupOutcomeText(outcome);
      expect(tone).toBe('problem');
      // The download failure uses the same wording as the accepted export message.
      expect(/no file created|saved nothing/.test(text)).toBe(true);
      expect(text).not.toMatch(/\{\w+\}/);
      expect(scanText('outcome', text)).toEqual([]);
    }
    expect(backupOutcomeText(outcomes[0] as BackupOutcome).text).toContain('email-like');
    expect(backupOutcomeText(outcomes[0] as BackupOutcome).text).toContain('strong match');
    expect(backupOutcomeText(outcomes[0] as BackupOutcome).text).toContain(rec);
    expect(backupOutcomeText(outcomes[6] as BackupOutcome).text).toContain(
      '20,000,000'.replace(/,/g, ''),
    );
  });
});

async function readOnlyWriter(): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(null);
    await flush();
  });
  return writer;
}

describe('placement on the Local data page', () => {
  it('offers the backup control in a Read_Only_Tab', async () => {
    const writer = await readOnlyWriter();
    window.location.hash = '#/local-data';
    render(
      <HashRouter>
        <App writer={writer} backupService={stub(STARTED).service} />
      </HashRouter>,
    );
    const main = screen.getByRole('main');
    const panel = main.querySelector('[data-backup-panel]');
    expect(panel).not.toBeNull();
    expect(
      within(panel as HTMLElement).getByRole('button', { name: copy.backupButton }),
    ).toBeEnabled();
  });

  it('shows no backup control when no service is given, and none on other pages', async () => {
    const writer = await readOnlyWriter();
    window.location.hash = '#/local-data';
    const first = render(
      <HashRouter>
        <App writer={writer} />
      </HashRouter>,
    );
    expect(document.querySelector('[data-backup-panel]')).toBeNull();
    first.unmount();
    window.location.hash = '#/decision-history';
    render(
      <HashRouter>
        <App writer={writer} backupService={stub(STARTED).service} />
      </HashRouter>,
    );
    expect(document.querySelector('[data-backup-panel]')).toBeNull();
  });

  it('announces the outcome in the status region from the page', async () => {
    const writer = await readOnlyWriter();
    window.location.hash = '#/local-data';
    render(
      <HashRouter>
        <App writer={writer} backupService={stub(STARTED).service} />
      </HashRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: copy.backupButton }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('the browser was asked to download'),
    );
  });
});
