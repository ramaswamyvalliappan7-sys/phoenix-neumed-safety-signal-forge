// Task 20.1: the export controls (ExportPanel) and their placement on the pages. The ExportService
// is a stub here so that every outcome and timing can be controlled; the real service is covered by
// tests/integration/export-service.test.ts. All values are invented.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type {
  ExportOutcome,
  ExportRequest,
  ExportService,
} from '../../../src/services/export-service.ts';
import { App } from '../../../src/ui/App.tsx';
import { ExportPanel, exportOutcomeText } from '../../../src/ui/ExportPanel.tsx';
import { AnnouncerProvider } from '../../../src/ui/announcer.ts';
import { copy } from '../../../src/ui/copy.ts';
import { scanText } from '../../support/forbidden-wording.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { recId } from '../../support/candidate.ts';

afterEach(() => {
  window.location.hash = '';
});

const STARTED: ExportOutcome = {
  kind: 'download-started',
  type: 'decision-history',
  fileName: 'pnssf_decisions_20261102T140509Z.csv',
  rowCount: 3,
  redactedValueCount: 0,
  storeRevision: 4,
};

function stub(outcome: ExportOutcome | (() => Promise<ExportOutcome>)) {
  const exportCsv = vi.fn<(request: ExportRequest) => Promise<ExportOutcome>>(() =>
    typeof outcome === 'function' ? outcome() : Promise.resolve(outcome),
  );
  return { service: { exportCsv } as ExportService, exportCsv };
}

function renderPanel(
  exporter: ExportService | null,
  type: 'decision-history' | 'reviewer-comments' | 'candidate-list' | 'validation-report',
) {
  const announced: string[] = [];
  const view = render(
    <AnnouncerProvider value={(text) => announced.push(text)}>
      <ExportPanel exporter={exporter} type={type} />
    </AnnouncerProvider>,
  );
  return { ...view, announced };
}

describe('ExportPanel statement and controls', () => {
  it('shows the complete export statement before the export button', () => {
    renderPanel(stub(STARTED).service, 'decision-history');
    const button = screen.getByRole('button', { name: copy.exportButtonDecisions });
    for (const text of [
      copy.exportStatementMandatory,
      copy.exportStatementScreening,
      copy.exportStatementViewingOnly,
      copy.exportStatementScores,
    ]) {
      const element = screen.getByText(text);
      expect(
        element.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
        text,
      ).toBeTruthy();
    }
    expect(copy.exportStatementMandatory).toContain('synthetic demonstration data only');
    expect(copy.exportStatementMandatory).toContain('not encrypted');
    expect(copy.exportStatementMandatory).toContain('not a regulatory-compliant audit trail');
    expect(copy.exportStatementMandatory).toContain('real patient information');
    expect(copy.exportStatementScreening).toContain('does not guarantee privacy or anonymity');
    expect(copy.exportStatementScores).toContain('not a probability');
  });

  it('uses wording that passes the forbidden-wording scan', () => {
    for (const [key, text] of Object.entries(copy)) {
      if (!key.startsWith('export')) continue;
      expect(scanText(key, text), key).toEqual([]);
    }
  });

  it('starts one export, shows and announces the outcome, and says only that a download was requested', async () => {
    const { service, exportCsv } = stub(STARTED);
    const { announced } = renderPanel(service, 'decision-history');
    fireEvent.click(screen.getByRole('button', { name: copy.exportButtonDecisions }));
    await waitFor(() => expect(document.querySelector('[data-export-outcome]')).not.toBeNull());
    expect(exportCsv).toHaveBeenCalledExactlyOnceWith({ type: 'decision-history' });
    const outcome = document.querySelector('[data-export-outcome]') as HTMLElement;
    expect(outcome.dataset['exportOutcome']).toBe('success');
    expect(outcome).toHaveTextContent('the browser was asked to download');
    expect(outcome).toHaveTextContent('pnssf_decisions_20261102T140509Z.csv');
    expect(outcome).toHaveTextContent('cannot confirm that it was saved');
    expect(announced.at(-1)).toBe(exportOutcomeText(STARTED).text);
    expect(document.activeElement).toBe(outcome);
  });

  it('ignores a second activation while an export is under way', async () => {
    let release: (outcome: ExportOutcome) => void = () => undefined;
    const { service, exportCsv } = stub(
      () => new Promise<ExportOutcome>((resolve) => (release = resolve)),
    );
    renderPanel(service, 'candidate-list');
    const button = screen.getByRole('button', { name: copy.exportButtonCandidates });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(exportCsv).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => {
      release(STARTED);
      await flush();
    });
    expect(button).toBeEnabled();
  });

  it('is unavailable, with a text reason, when no service exists', () => {
    renderPanel(null, 'validation-report');
    expect(screen.getByRole('button', { name: copy.exportButtonValidation })).toBeDisabled();
    expect(screen.getByText(copy.exportUnavailable)).toBeInTheDocument();
  });

  it('shows a generic problem, never the error, when the service throws', async () => {
    const { service } = stub(() => Promise.reject(new Error('reviewer.demo@example.invalid')));
    const { announced } = renderPanel(service, 'decision-history');
    fireEvent.click(screen.getByRole('button', { name: copy.exportButtonDecisions }));
    await waitFor(() => expect(screen.getByText(copy.exportFailedUnexpected)).toBeInTheDocument());
    expect(document.body.textContent).not.toContain('reviewer.demo');
    expect(announced.at(-1)).toBe(copy.exportFailedUnexpected);
  });
});

describe('human comments opt-in', () => {
  it('starts unchecked, disables the export, and sends no comment request until ticked', async () => {
    const { service, exportCsv } = stub({ ...STARTED, type: 'reviewer-comments' });
    renderPanel(service, 'reviewer-comments');
    const box = screen.getByRole('checkbox', { name: copy.exportIncludeComments });
    const button = screen.getByRole('button', { name: copy.exportButtonComments });
    expect(box).not.toBeChecked();
    expect(button).toBeDisabled();
    expect(screen.getByText(copy.exportCommentsNeeded)).toBeInTheDocument();
    fireEvent.click(button);
    expect(exportCsv).not.toHaveBeenCalled();
    fireEvent.click(box);
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(exportCsv).toHaveBeenCalledTimes(1));
    expect(exportCsv).toHaveBeenCalledWith({
      type: 'reviewer-comments',
      includeHumanComments: true,
    });
    fireEvent.click(box);
    expect(button).toBeDisabled();
  });

  it('does not remember the choice', () => {
    const first = renderPanel(stub(STARTED).service, 'reviewer-comments');
    fireEvent.click(screen.getByRole('checkbox', { name: copy.exportIncludeComments }));
    first.unmount();
    renderPanel(stub(STARTED).service, 'reviewer-comments');
    expect(screen.getByRole('checkbox', { name: copy.exportIncludeComments })).not.toBeChecked();
  });

  it('offers the checkbox only for the comments export', () => {
    renderPanel(stub(STARTED).service, 'candidate-list');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('outcome texts', () => {
  it('name only the column, a safe identifier, a category or reason, and counts', () => {
    const cases: [ExportOutcome, string[]][] = [
      [
        { kind: 'refused-privacy', field: 'rationale', rowId: recId(1), category: 'email-like' },
        ['rationale', recId(1), 'email-like'],
      ],
      [
        { kind: 'refused-identifier', field: 'screening_run_id', rowId: recId(1) },
        ['screening_run_id', recId(1), 'expected format'],
      ],
      [{ kind: 'refused-identifier', field: 'notice', rowId: null }, ['notice']],
      [
        { kind: 'refused-numeric', column: 'similarity_score', rowId: recId(1) },
        ['similarity_score', recId(1)],
      ],
      [{ kind: 'refused-comments-not-enabled' }, ['Include human comments']],
      [{ kind: 'failed', reason: 'read-failed' }, ['could not be read']],
      [{ kind: 'failed', reason: 'projection-failed' }, ['could not be assembled']],
      [{ kind: 'failed', reason: 'provenance-missing' }, ['setting']],
      [{ kind: 'failed', reason: 'download-failed' }, ['could not start the download']],
    ];
    for (const [outcome, pieces] of cases) {
      const { tone, text } = exportOutcomeText(outcome);
      expect(tone).toBe('problem');
      for (const piece of pieces) {
        expect(text).toContain(piece);
      }
      expect(scanText('outcome', text)).toEqual([]);
    }
    const redacted = exportOutcomeText({ ...STARTED, redactedValueCount: 2 });
    expect(redacted.tone).toBe('success');
    expect(redacted.text).toContain('2 text values were replaced with [REDACTED]');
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

describe('placement on the pages', () => {
  const PLACES: [
    string,
    'validation-report' | 'candidate-list' | 'decision-history' | 'reviewer-comments',
  ][] = [
    ['#/validation', 'validation-report'],
    ['#/duplicate-candidates', 'candidate-list'],
    ['#/decision-history', 'decision-history'],
    ['#/cases', 'reviewer-comments'],
  ];

  it('offers the right export on each page, also in a Read_Only_Tab', async () => {
    const writer = await readOnlyWriter();
    for (const [hash, type] of PLACES) {
      window.location.hash = hash;
      const { service } = stub(STARTED);
      const view = render(
        <HashRouter>
          <App writer={writer} exporter={service} />
        </HashRouter>,
      );
      const main = screen.getByRole('main');
      const panel = main.querySelector(`[data-export-panel="${type}"]`);
      expect(panel, hash).not.toBeNull();
      expect(main.querySelectorAll('[data-export-panel]')).toHaveLength(1);
      const button = within(panel as HTMLElement).getByRole('button');
      if (type !== 'reviewer-comments') expect(button).toBeEnabled();
      view.unmount();
    }
  });

  it('shows no export control when no exporter is given', async () => {
    const writer = await readOnlyWriter();
    for (const [hash] of PLACES) {
      window.location.hash = hash;
      const view = render(
        <HashRouter>
          <App writer={writer} />
        </HashRouter>,
      );
      expect(document.querySelector('[data-export-panel]'), hash).toBeNull();
      view.unmount();
    }
  });

  it('announces the outcome in the status region from a page', async () => {
    const writer = await readOnlyWriter();
    window.location.hash = '#/decision-history';
    render(
      <HashRouter>
        <App writer={writer} exporter={stub(STARTED).service} />
      </HashRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: copy.exportButtonDecisions }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('the browser was asked to download'),
    );
  });
});
