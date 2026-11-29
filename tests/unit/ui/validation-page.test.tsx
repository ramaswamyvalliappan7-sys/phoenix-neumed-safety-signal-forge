// Component tests for the Validation page (task 13.2; design 4, 12.4, 12.6; INT-6.1,
// INT-6.4, INT-6.13, INT-6.14, INT-7.2, INT-9.3, INT-9.5 to INT-9.7). The service and reader
// are stubs here, so that every outcome and timing can be controlled; the real service is
// exercised in tests/integration/validation-service.test.ts and the sample-set test.
// The rule catalogue is checked against src/config/validation-config.json read from disk.
// Every value is synthetic.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { Severity, ValidationRun } from '../../../src/core/types.ts';
import type { ValidationOutcome } from '../../../src/services/validation-service.ts';
import type {
  ValidationOverview,
  ValidationRunReader,
} from '../../../src/services/validation-run-reader.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { ValidationPage } from '../../../src/ui/ValidationPage.tsx';
import type { ValidateAllCases } from '../../../src/ui/ValidationPage.tsx';
import { AnnouncerProvider } from '../../../src/ui/announcer.ts';
import { scanText } from '../../support/forbidden-wording.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { valId } from '../../support/storage.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CONFIG = JSON.parse(
  readFileSync(path.join(root, 'src/config/validation-config.json'), 'utf8'),
) as { rules: { id: string; description: string; severity: Severity }[] };
const IMPORT_ONLY = ['IMPORT-DUP-REFERENCE', 'PRIVACY-WEAK-REDACTED', 'NORMALIZATION-FAILED'];
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const TODAY = '2026-11-20';

function run(n: number, referenceDate: string, recordCount: number): ValidationRun {
  return {
    validationRunId: valId(n),
    createdAt: `2026-11-0${n}T10:00:00.000Z`,
    referenceDate,
    severityConfigurationId: 'sev_0123456789abcdef',
    severityConfiguration: { 'BLANK-DOSE': 'Warning' },
    recordIds: Array.from(
      { length: recordCount },
      (_, i) => `rec_00000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, '0')}` as const,
    ),
  };
}

const OVERVIEW: ValidationOverview = {
  caseCount: 18,
  runs: [
    {
      run: run(1, '2026-11-02', 16),
      findingCount: 92,
      findingsBySeverity: { Error: 4, Warning: 30, Information: 58 },
    },
    {
      run: run(2, '2026-11-02', 2),
      findingCount: 9,
      findingsBySeverity: { Error: 0, Warning: 3, Information: 6 },
    },
  ],
};

function stubReader(overview: ValidationOverview = OVERVIEW) {
  const readOverview = vi.fn(() => Promise.resolve(overview));
  return { reader: { readOverview } satisfies ValidationRunReader, readOverview };
}

function committed(referenceDate = TODAY): ValidationOutcome {
  return {
    kind: 'committed',
    revision: 5,
    notified: true,
    run: run(3, referenceDate, 18),
    caseCount: 18,
    findingCount: 101,
    findingsBySeverity: { Error: 4, Warning: 33, Information: 64 },
  };
}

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

function renderApp(
  writer: WriterCoordinator,
  validateAllCases: ValidateAllCases | null,
  reader: ValidationRunReader | null,
) {
  window.location.hash = '#/validation';
  return render(
    <HashRouter>
      <App writer={writer} validateAllCases={validateAllCases} validationRunReader={reader} />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}
function status(): HTMLElement {
  return screen.getByRole('status');
}
function dateInput(): HTMLInputElement {
  return within(main()).getByRole('textbox', { name: copy.importReferenceDateLabel });
}
function runButton(): HTMLElement {
  return within(main()).getByRole('button', { name: 'Run validation on all cases' });
}

afterEach(() => {
  window.location.hash = '';
});

describe('Validation page: navigation, labels, and the rule catalogue (INT-7.2)', () => {
  it('is reachable from the navigation, with its heading and the required action label', async () => {
    window.location.hash = '';
    const { reader } = stubReader();
    render(
      <HashRouter>
        <App
          writer={await confirmedWriter()}
          validateAllCases={vi.fn()}
          validationRunReader={reader}
        />
      </HashRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: copy.navValidation }));
    expect(window.location.hash).toBe('#/validation');
    expect(screen.getByRole('heading', { level: 1, name: 'Validation' })).toBeInTheDocument();
    expect(runButton()).toHaveAttribute('type', 'submit');
    expect(
      within(main()).getByRole('form', { name: copy.validationFormLabel }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.',
      ),
    ).toBeInTheDocument();
  });

  it('lists every configured rule with its description and configured severity, as text', async () => {
    const { reader } = stubReader();
    renderApp(await confirmedWriter(), vi.fn(), reader);
    expect(
      within(main()).getByText('Unvalidated demonstration defaults for scientific-lead review.'),
    ).toBeInTheDocument();
    const table = within(main()).getByRole('table', { name: copy.validationCatalogueCaption });
    const bodyRows = [...table.querySelectorAll('tbody tr')];
    expect(CONFIG.rules).toHaveLength(27);
    expect(bodyRows).toHaveLength(CONFIG.rules.length);
    CONFIG.rules.forEach((rule, index) => {
      const cells = [...(bodyRows[index]?.querySelectorAll('th, td') ?? [])].map(
        (cell) => cell.textContent,
      );
      expect(cells).toEqual([
        rule.id,
        rule.description,
        rule.severity,
        IMPORT_ONLY.includes(rule.id)
          ? copy.validationCatalogueAppliedImport
          : copy.validationCatalogueAppliedEachRun,
      ]);
    });
    // Severity is shown as a word with a shape icon, not by colour alone.
    const errorCell = within(table).getAllByText('Error')[0];
    expect(errorCell?.querySelector('svg[data-icon="octagon"]')).not.toBeNull();
    // The catalogue and the run list are labelled as rule output.
    expect(
      within(within(main()).getByRole('region', { name: /Validation rule catalogue/ })).getByText(
        copy.labelRuleOutput,
      ),
    ).toBeInTheDocument();
    expect(main()).toHaveTextContent(copy.validationMipNote);
  });

  it('shows every problem and no catalogue or action for an unusable configuration', async () => {
    const { reader } = stubReader();
    const validate = vi.fn();
    window.location.hash = '#/validation';
    render(
      <HashRouter>
        <AnnouncerProvider value={() => undefined}>
          <ValidationPage
            writer={await confirmedWriter()}
            validateAllCases={validate}
            reader={reader}
            configFile={{ schemaVersion: 1 }}
          />
        </AnnouncerProvider>
      </HashRouter>,
    );
    const alert = screen
      .getAllByRole('alert')
      .find((item) => item.textContent?.includes(copy.validationCatalogueUnavailable));
    expect(alert).toBeDefined();
    expect(alert?.querySelectorAll('li').length).toBeGreaterThan(1);
    expect(screen.queryByRole('table', { name: copy.validationCatalogueCaption })).toBeNull();
    expect(screen.getByRole('button', { name: 'Run validation on all cases' })).toBeDisabled();
    expect(screen.getByText(copy.validationServiceUnavailable)).toBeInTheDocument();
  });

  it('lists the stored validation runs with Reference_Date and Severity_Configuration', async () => {
    const { reader } = stubReader();
    renderApp(await confirmedWriter(), vi.fn(), reader);
    const table = await within(main()).findByRole('table', { name: copy.validationRunsCaption });
    const cells = [...table.querySelectorAll('tbody tr')].map((row) =>
      [...row.querySelectorAll('th, td')].slice(0, 5).map((cell) => cell.textContent),
    );
    expect(cells).toEqual([
      [valId(1), '2026-11-01T10:00:00.000Z', '2026-11-02', 'sev_0123456789abcdef', '16'],
      [valId(2), '2026-11-02T10:00:00.000Z', '2026-11-02', 'sev_0123456789abcdef', '2'],
    ]);
    expect(within(main()).getByText('Ready to validate. Stored cases: 18.')).toBeInTheDocument();
  });

  it('page copy has no forbidden wording', () => {
    const keys = Object.keys(copy).filter((key) => /^(validation|batches)/.test(key));
    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) {
      expect(scanText(key, copy[key as keyof typeof copy])).toEqual([]);
    }
  });
});

describe('Validation page: Reference_Date (INT-6.1, INT-9.7)', () => {
  it("offers today's UTC date visibly in the field (design 4, S18)", async () => {
    const { reader } = stubReader();
    window.location.hash = '#/validation';
    render(
      <HashRouter>
        <AnnouncerProvider value={() => undefined}>
          <ValidationPage
            writer={await confirmedWriter()}
            validateAllCases={vi.fn()}
            reader={reader}
            todayUtc={() => TODAY}
          />
        </AnnouncerProvider>
      </HashRouter>,
    );
    expect(screen.getByRole('textbox', { name: copy.importReferenceDateLabel })).toHaveValue(TODAY);
  });

  it.each(['', '   ', '2026-02-30', '2026-13-01', '02/11/2026', '2026-11', 'tomorrow'])(
    'refuses %j without calling the service, keeps the entry, focuses and announces the error',
    async (entered) => {
      const { reader } = stubReader();
      const validate = vi.fn<ValidateAllCases>();
      renderApp(await confirmedWriter(), validate, reader);
      fireEvent.change(dateInput(), { target: { value: entered } });
      fireEvent.click(runButton());
      const message = within(main()).getByText(copy.validationReferenceDateInvalid);
      expect(validate).not.toHaveBeenCalled();
      expect(dateInput()).toHaveValue(entered);
      expect(dateInput()).toHaveAttribute('aria-invalid', 'true');
      const box = message.closest('[tabindex="-1"]');
      expect(box).toHaveFocus();
      expect(dateInput().getAttribute('aria-describedby')).toContain(box?.id ?? 'none');
      expect(within(main()).getByText(copy.validationErrorHeading)).toBeInTheDocument();
      expect(status()).toHaveTextContent(copy.validationReferenceDateInvalid);
    },
  );

  it('passes a valid entered date to the service exactly as typed', async () => {
    const { reader } = stubReader();
    const validate = vi.fn<ValidateAllCases>(() => Promise.resolve(committed('2026-11-02')));
    renderApp(await confirmedWriter(), validate, reader);
    fireEvent.change(dateInput(), { target: { value: '2026-11-02' } });
    fireEvent.click(runButton());
    await within(main()).findByText(/Validation run saved\./);
    expect(validate).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledWith({ referenceDate: '2026-11-02' });
    expect(dateInput()).toHaveValue('2026-11-02');
  });
});

describe('Validation page: outcomes and announcements (INT-9.6)', () => {
  it('announces the start, then success only after the service confirms the commit', async () => {
    const { reader, readOverview } = stubReader();
    let resolve: (value: ValidationOutcome) => void = () => undefined;
    const validate = vi.fn<ValidateAllCases>(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    renderApp(await confirmedWriter(), validate, reader);
    await within(main()).findByText('Ready to validate. Stored cases: 18.');
    fireEvent.change(dateInput(), { target: { value: '2026-11-02' } });
    fireEvent.click(runButton());
    expect(status()).toHaveTextContent(copy.validationRunning);
    expect(runButton()).toBeDisabled();
    expect(main()).not.toHaveTextContent('Validation run saved.');
    // A second activation while running starts nothing.
    fireEvent.click(runButton());
    expect(validate).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve(committed('2026-11-02'));
      await flush();
    });
    const text =
      'Validation run saved. Cases checked: 18. Findings: Error 4, Warning 33, Information 64. ' +
      `Validation run ID: ${valId(3)}. Reference date (Reference_Date): 2026-11-02. ` +
      'Earlier validation runs are kept unchanged. The Cases page now shows the Findings of this run.';
    const message = within(main()).getByText(text);
    expect(message.closest('[tabindex="-1"]')).toHaveFocus();
    expect(status()).toHaveTextContent(text);
    // The stored runs are read again after the commit.
    await waitFor(() => expect(readOverview).toHaveBeenCalledTimes(2));
    expect(runButton()).not.toBeDisabled();
  });

  it.each([
    [{ kind: 'refused', reason: 'no-cases' } as const, copy.validationNoCases],
    [
      { kind: 'refused', reason: 'invalid-configuration' } as const,
      copy.validationConfigurationInvalid,
    ],
    [
      {
        kind: 'not-saved',
        write: {
          kind: 'not-writer',
          reason: 'lock-held-elsewhere',
          message: 'x',
          failureRecorded: true,
        },
      } as unknown as ValidationOutcome,
      copy.validationNotSavedNotWriter,
    ],
    [
      {
        kind: 'not-saved',
        write: { kind: 'stale', message: copy.writeStaleNotice },
      } as unknown as ValidationOutcome,
      `${copy.writeStaleNotice} Earlier validation runs are unchanged.`,
    ],
    [
      {
        kind: 'not-saved',
        write: { kind: 'aborted', cause: 'quota', message: copy.writeQuotaNotice },
      } as unknown as ValidationOutcome,
      `${copy.writeQuotaNotice} Earlier validation runs are unchanged.`,
    ],
  ])('shows, focuses, and announces a run that was not saved (%#)', async (outcome, text) => {
    const { reader, readOverview } = stubReader();
    renderApp(await confirmedWriter(), () => Promise.resolve(outcome as ValidationOutcome), reader);
    fireEvent.click(runButton());
    const message = await within(main()).findByText(text);
    expect(message.closest('[tabindex="-1"]')).toHaveFocus();
    expect(status()).toHaveTextContent(text);
    expect(main()).not.toHaveTextContent('Validation run saved.');
    expect(within(main()).getByText(copy.validationErrorHeading)).toBeInTheDocument();
    expect(readOverview).toHaveBeenCalledTimes(1);
  });

  it('an unexpected exception shows a neutral message without its details', async () => {
    const { reader } = stubReader();
    const validate = vi.fn<ValidateAllCases>(() =>
      Promise.reject(new Error('narrative of SYN-0001 leaked')),
    );
    renderApp(await confirmedWriter(), validate, reader);
    fireEvent.click(runButton());
    expect(await within(main()).findByText(copy.validationUnexpectedFailure)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('leaked');
  });
});

describe('Validation page: writer gating (design 8.1)', () => {
  it('in a Read_Only_Tab the action is unavailable with the reason, and reading still works', async () => {
    const { reader } = stubReader();
    const validate = vi.fn<ValidateAllCases>();
    renderApp(await readOnlyWriter(), validate, reader);
    expect(runButton()).toBeDisabled();
    expect(main()).toHaveTextContent(copy.validationWriterUnavailable);
    expect(main()).toHaveTextContent(copy.readOnlyReasonLockHeldElsewhere);
    expect(runButton().getAttribute('aria-describedby')).not.toBeNull();
    fireEvent.submit(within(main()).getByRole('form', { name: copy.validationFormLabel }));
    expect(validate).not.toHaveBeenCalled();
    expect(
      await within(main()).findByRole('table', { name: copy.validationRunsCaption }),
    ).toBeInTheDocument();
    expect(
      within(main()).getByRole('table', { name: copy.validationCatalogueCaption }),
    ).toBeInTheDocument();
    expect(main()).not.toHaveTextContent('Ready to validate');
  });

  it('while the writer check is pending, the action is unavailable', async () => {
    const { reader } = stubReader();
    const writer = createWriterCoordinator({ locks: createManualLockManager() });
    await act(async () => {
      void writer.start();
      await flush();
    });
    renderApp(writer, vi.fn(), reader);
    expect(runButton()).toBeDisabled();
    expect(main()).toHaveTextContent(copy.validationWriterPending);
  });

  it('without the service or the reader, says what is unavailable', async () => {
    renderApp(await confirmedWriter(), null, null);
    expect(runButton()).toBeDisabled();
    expect(main()).toHaveTextContent(copy.validationServiceUnavailable);
    expect(within(main()).getByRole('alert')).toHaveTextContent(copy.validationRunsUnavailable);
  });

  it('with no stored case, says so before a run', async () => {
    const { reader } = stubReader({ caseCount: 0, runs: [] });
    renderApp(await confirmedWriter(), vi.fn(), reader);
    expect(await within(main()).findByText(copy.validationReadyNoCases)).toBeInTheDocument();
    expect(within(main()).getByText(copy.validationRunsEmpty)).toBeInTheDocument();
  });
});
