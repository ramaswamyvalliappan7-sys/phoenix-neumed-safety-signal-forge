// Component tests for the Import page and the Import_Report view (task 11.2; design 3, 12.4,
// 12.6, Error Handling; INT-1.2, INT-1.5, INT-2.9, INT-6.13, INT-8.4, INT-8.7, INT-9.6,
// INT-9.7). Stub ImportServices check the page's own behaviour; the real ImportService with
// fake-indexeddb checks the end-to-end page workflow with invented data only.
import 'fake-indexeddb/auto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import { DEFAULT_INTAKE_LIMITS } from '../../../src/core/intake/columns.ts';
import { structuralRejectionText } from '../../../src/core/intake/import-diagnostics.ts';
import type { Finding, ImportReport } from '../../../src/core/types.ts';
import {
  createBrowserServices,
  type ScreenAfterImport,
} from '../../../src/services/browser-import-service.ts';
import type { ImportOutcome, ImportService } from '../../../src/services/import-service.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App, PRIMARY_NAVIGATION } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { SAMPLE_FILES, SAMPLE_README, todayUtcDate } from '../../../src/ui/ImportPage.tsx';
import { REQUIRED_HEADERS, SYNTHETIC_ROW, caseFileText } from '../../support/case-file.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
} from '../../support/fakes.ts';
import { REFERENCE_DATE, gate } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { createStubWorker, type StubWorker } from '../../support/screening.ts';
import { countAll, withFreshIndexedDb } from '../../support/storage.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const NOTICE = 'Only synthetic data may be imported. Screening does not guarantee privacy.';
const DISCLAIMER =
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.';
const STRONG_NARRATIVE = 'contact demo.person@example.invalid';

afterEach(() => {
  window.location.hash = '';
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------

/** A coordinator that this test confirmed as the Writer_Tab (lock granted). */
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

/** A coordinator whose lock request is still unanswered. */
async function pendingWriter(): Promise<WriterCoordinator> {
  const writer = createWriterCoordinator({ locks: createManualLockManager() });
  await act(async () => {
    void writer.start();
    await flush();
  });
  return writer;
}

/** A coordinator that was told another tab holds the lock. */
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

function stubService(implementation?: ImportService['importCaseFile']) {
  const importCaseFile = vi.fn<ImportService['importCaseFile']>(
    implementation ?? (() => Promise.resolve(committed(sampleReport()))),
  );
  return { service: { importCaseFile } satisfies ImportService, importCaseFile };
}

function renderImport(
  writer: WriterCoordinator,
  importService: ImportService | null,
  screenAfterImport: ScreenAfterImport | null = null,
) {
  window.location.hash = '#/import';
  return render(
    <HashRouter>
      <App writer={writer} importService={importService} screenAfterImport={screenAfterImport} />
    </HashRouter>,
  );
}

function csv(name: string, text: string): File {
  return new File([text], name, { type: 'text/csv' });
}

function chooseFile(file: File) {
  fireEvent.change(screen.getByLabelText(copy.importFileLabel), { target: { files: [file] } });
}

function dateInput(): HTMLInputElement {
  return screen.getByRole('textbox', { name: copy.importReferenceDateLabel });
}

function setDate(value: string) {
  fireEvent.change(dateInput(), { target: { value } });
}

function importButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: copy.importButton });
}

async function clickImport() {
  await act(async () => {
    fireEvent.click(importButton());
    await flush();
  });
}

function statusRegion() {
  return screen.getByRole('status', { name: copy.statusBarLabel });
}

/** The focusable outcome message that contains `text`. */
function outcomeBox(text: string): HTMLElement {
  const box = within(screen.getByRole('main')).getByText(text).closest('[tabindex="-1"]');
  if (!(box instanceof HTMLElement)) throw new Error('no outcome message');
  return box;
}

function region(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

function finding(overrides: Partial<Finding>): Finding {
  return {
    findingId: 'fnd_00000000-0000-4000-8000-000000000010',
    validationRunId: null,
    recordId: 'rec_00000000-0000-4000-8000-000000000003',
    rowNumber: 2,
    caseReference: 'SYN-0001',
    ruleId: 'MIP-PATIENT-AGE',
    severity: 'Error',
    field: 'patient_age',
    message: 'The field is blank.',
    source: 'Rule output',
    ...overrides,
  };
}

function sampleReport(overrides: Partial<ImportReport> = {}): ImportReport {
  const rowFindings = overrides.rowFindings ?? [
    finding({}),
    finding({
      findingId: 'fnd_00000000-0000-4000-8000-000000000011',
      ruleId: 'IMPORT-DUP-REFERENCE',
      severity: 'Warning',
      field: 'case_reference',
      message: 'This Case_Reference appears in more than one row.',
    }),
    finding({
      findingId: 'fnd_00000000-0000-4000-8000-000000000012',
      recordId: null,
      rowNumber: 4,
      caseReference: null,
      ruleId: 'ROW-UNPARSEABLE',
      severity: 'Error',
      field: 'row',
      message: 'The row could not be read.',
    }),
  ];
  return {
    reportId: 'rep_00000000-0000-4000-8000-000000000001',
    createdAt: '2026-11-02T14:05:09.123Z',
    fileName: 'synthetic-cases.csv',
    batchId: 'bat_00000000-0000-4000-8000-000000000002',
    referenceDate: '2026-11-02',
    severityConfigurationId: 'sev_0123456789abcdef',
    severityConfiguration: {
      'MIP-PATIENT-AGE': 'Error',
      'IMPORT-DUP-REFERENCE': 'Warning',
      'DATE-PARTIAL': 'Information',
    },
    structuralRejections: [],
    counts: {
      rowsRead: 3,
      casesStored: 2,
      casesRejected: 0,
      rowsUnparseable: 1,
      findingsBySeverity: { Error: 2, Warning: 1, Information: 0 },
    },
    rowFindings,
    notice: copy.importReportNotice,
    ...overrides,
  };
}

function committed(
  report: ImportReport,
  writeKind: 'import' | 'import-report' = 'import',
): ImportOutcome {
  return {
    kind: 'committed',
    revision: 1,
    notified: true,
    writeKind,
    report,
    batchId: report.batchId,
    recordIds: [],
    validationRunId: null,
  };
}

function savedText(report: ImportReport): string {
  const c = report.counts;
  return `Import saved. Rows read: ${c.rowsRead}. Cases stored: ${c.casesStored}. Cases rejected: ${c.casesRejected}. Rows that could not be read: ${c.rowsUnparseable}. Findings: Error ${c.findingsBySeverity.Error}, Warning ${c.findingsBySeverity.Warning}, Information ${c.findingsBySeverity.Information}.`;
}

// ---------------------------------------------------------------------------------------
// 1, 2, 16. Notice, form controls, accessible names, preserved application shell
// ---------------------------------------------------------------------------------------

describe('Import page: notice, controls, and application shell', () => {
  it('shows the exact synthetic-data import notice', async () => {
    renderImport(await confirmedWriter(), stubService().service);
    expect(copy.noticeImportPage).toBe(NOTICE);
    expect(within(screen.getByRole('main')).getByText(NOTICE)).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'Import' })).toBeInTheDocument();
  });

  it('has a labelled CSV file picker, Reference_Date field, and Import button', async () => {
    renderImport(await confirmedWriter(), stubService().service);
    const form = screen.getByRole('form', { name: copy.importFormLabel });
    const picker = within(form).getByLabelText(copy.importFileLabel);
    expect(picker).toHaveAttribute('type', 'file');
    expect(picker).toHaveAttribute('accept', '.csv,text/csv');
    expect(picker).not.toHaveAttribute('multiple');
    expect(picker).toHaveAccessibleDescription(
      'One UTF-8 CSV file whose name ends in .csv, with a comma delimiter, double-quote quoting, and a header row with the documented column names. At most 2 MB and at most 500 data rows.',
    );
    expect(DEFAULT_INTAKE_LIMITS.maxBytes).toBe(2 * 1024 * 1024);
    expect(dateInput()).toHaveAccessibleDescription(copy.importReferenceDateHint);
    expect(importButton()).toHaveAttribute('type', 'submit');
    expect(importButton()).toBeEnabled();
  });

  it('keeps the banner, navigation, and status bar on the Import page', async () => {
    renderImport(await confirmedWriter(), stubService().service);
    expect(screen.getByRole('region', { name: copy.bannerLabel })).toHaveTextContent(DISCLAIMER);
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(PRIMARY_NAVIGATION.map((item) => item.label));
    expect(within(nav).getByRole('link', { name: 'Import' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(statusRegion()).toHaveTextContent(copy.writerStatus);
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('keeps the banner and the import notice after a failed submission', async () => {
    renderImport(await confirmedWriter(), stubService().service);
    await clickImport();
    expect(outcomeBox(copy.importNoFileChosen)).toHaveFocus();
    expect(screen.getByRole('region', { name: copy.bannerLabel })).toHaveTextContent(DISCLAIMER);
    expect(within(screen.getByRole('main')).getByText(NOTICE)).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------
// 3. Reference_Date default and validation
// ---------------------------------------------------------------------------------------

describe('Import page: Reference_Date', () => {
  it("defaults to today's date in UTC", async () => {
    const writer = await confirmedWriter();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T09:00:00.000Z'));
    renderImport(writer, stubService().service);
    expect(dateInput()).toHaveValue('2026-11-02');
  });

  it('uses the UTC date, not the local date, near midnight', () => {
    // 23:30 at UTC-08:00 on 2 November is already 3 November in UTC.
    expect(todayUtcDate(Date.parse('2026-11-02T23:30:00-08:00'))).toBe('2026-11-03');
    expect(todayUtcDate(Date.parse('2026-11-03T00:30:00+05:00'))).toBe('2026-11-02');
  });

  it.each(['2026-02-30', '02/11/2026', '2026-11', '', ' 2026-11-02', '2026-13-01'])(
    'refuses "%s" with a focused message and does not call the service',
    async (value) => {
      const { service, importCaseFile } = stubService();
      renderImport(await confirmedWriter(), service);
      chooseFile(csv('synthetic-cases.csv', 'x'));
      setDate(value);
      await clickImport();
      expect(importCaseFile).not.toHaveBeenCalled();
      const box = outcomeBox(copy.importReferenceDateInvalid);
      expect(box).toHaveFocus();
      expect(dateInput()).toHaveAttribute('aria-invalid', 'true');
      expect(dateInput()).toHaveAccessibleDescription(
        `${copy.importReferenceDateHint} ${copy.importErrorHeading} ${copy.importReferenceDateInvalid}`,
      );
      expect(statusRegion()).toHaveTextContent(copy.importReferenceDateInvalid);
    },
  );

  it('accepts a real calendar date such as a leap day', async () => {
    const { service, importCaseFile } = stubService();
    renderImport(await confirmedWriter(), service);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate('2028-02-29');
    await clickImport();
    expect(importCaseFile).toHaveBeenCalledTimes(1);
    expect(importCaseFile.mock.calls[0]?.[0].referenceDate).toBe('2028-02-29');
  });
});

// ---------------------------------------------------------------------------------------
// 4, 5. Service invocation and duplicate submissions
// ---------------------------------------------------------------------------------------

describe('Import page: ImportService invocation', () => {
  it('passes the chosen file and the stated Reference_Date to the ImportService once', async () => {
    const { service, importCaseFile } = stubService();
    renderImport(await confirmedWriter(), service);
    const file = csv('synthetic-cases.csv', 'case_reference\n');
    chooseFile(file);
    setDate(REFERENCE_DATE);
    await clickImport();
    expect(importCaseFile).toHaveBeenCalledTimes(1);
    const request = importCaseFile.mock.calls[0]?.[0];
    expect(request).toEqual({ file, referenceDate: '2026-11-02' });
    expect(request?.file).toBe(file);
  });

  it('requires a chosen file and moves focus to the message', async () => {
    const { service, importCaseFile } = stubService();
    renderImport(await confirmedWriter(), service);
    await clickImport();
    expect(importCaseFile).not.toHaveBeenCalled();
    expect(outcomeBox(copy.importNoFileChosen)).toHaveFocus();
    expect(screen.getByLabelText(copy.importFileLabel)).toHaveAttribute('aria-invalid', 'true');
  });

  it('ignores further submissions while an import is in progress', async () => {
    const release = gate();
    const { service, importCaseFile } = stubService(async () => {
      await release.wait;
      return committed(sampleReport());
    });
    renderImport(await confirmedWriter(), service);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate(REFERENCE_DATE);
    const form = screen.getByRole('form', { name: copy.importFormLabel });
    await act(async () => {
      fireEvent.click(importButton());
      fireEvent.click(importButton());
      fireEvent.submit(form);
      await flush();
    });
    expect(importCaseFile).toHaveBeenCalledTimes(1);
    expect(importButton()).toBeDisabled();
    expect(within(screen.getByRole('main')).getByText(copy.importProcessing)).toBeVisible();
    await act(async () => {
      fireEvent.submit(form);
      await flush();
    });
    expect(importCaseFile).toHaveBeenCalledTimes(1);

    await act(async () => {
      release.open();
      await flush();
    });
    expect(importButton()).toBeEnabled();
    expect(within(screen.getByRole('main')).queryByText(copy.importProcessing)).toBeNull();
    expect(importCaseFile).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------
// 6. Writer authorization
// ---------------------------------------------------------------------------------------

describe('Import page: writer authorization', () => {
  it('keeps Import unavailable while the Writer_Lock is not yet confirmed', async () => {
    const { service, importCaseFile } = stubService();
    renderImport(await pendingWriter(), service);
    expect(importButton()).toBeDisabled();
    expect(importButton()).toHaveAccessibleDescription(copy.importWriterPending);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    await act(async () => {
      fireEvent.submit(screen.getByRole('form', { name: copy.importFormLabel }));
      await flush();
    });
    expect(importCaseFile).not.toHaveBeenCalled();
  });

  it('keeps Import unavailable in a Read_Only_Tab and states the reason', async () => {
    const { service, importCaseFile } = stubService();
    renderImport(await readOnlyWriter(), service);
    expect(importButton()).toBeDisabled();
    const text = `${copy.importWriterUnavailable} ${copy.readOnlyReasonLabel} ${copy.readOnlyReasonLockHeldElsewhere}`;
    expect(screen.getByText(text)).toBeVisible();
    expect(importButton()).toHaveAccessibleDescription(text);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    await act(async () => {
      fireEvent.submit(screen.getByRole('form', { name: copy.importFormLabel }));
      await flush();
    });
    expect(importCaseFile).not.toHaveBeenCalled();
  });

  it('a tab that was never started is not treated as a writer', () => {
    const writer = createWriterCoordinator({ locks: createManualLockManager() });
    renderImport(writer, stubService().service);
    expect(importButton()).toBeDisabled();
    expect(screen.getByText(copy.importWriterPending)).toBeVisible();
  });

  it('becomes available when the lock is granted and unavailable when it ends', async () => {
    const locks = createManualLockManager();
    const writer = createWriterCoordinator({ locks });
    renderImport(writer, stubService().service);
    await act(async () => {
      void writer.start();
      await flush();
      locks.answer(WRITER_LOCK);
      await flush();
    });
    expect(importButton()).toBeEnabled();
    await act(async () => {
      locks.finish(false);
      await flush();
    });
    expect(importButton()).toBeDisabled();
    expect(
      screen.getByText(
        `${copy.importWriterUnavailable} ${copy.readOnlyReasonLabel} ${copy.readOnlyReasonLockRequestFailed}`,
      ),
    ).toBeVisible();
  });

  it('without an ImportService, Import is unavailable with an explanation', async () => {
    renderImport(await confirmedWriter(), null);
    expect(importButton()).toBeDisabled();
    expect(screen.getByText(copy.importServiceUnavailable)).toBeVisible();
  });

  it('reports a write refused for lack of writer access as not saved', async () => {
    const { service } = stubService(() =>
      Promise.resolve({
        kind: 'not-saved',
        writeKind: 'import',
        write: { kind: 'not-writer', reason: 'lock-request-failed' },
        unsavedReport: null,
      }),
    );
    renderImport(await confirmedWriter(), service);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate(REFERENCE_DATE);
    await clickImport();
    expect(outcomeBox(copy.importNotSavedNotWriter)).toHaveFocus();
    expect(screen.queryByRole('region', { name: copy.reportHeading })).toBeNull();
    expect(statusRegion()).not.toHaveTextContent('Import saved');
  });
});

// ---------------------------------------------------------------------------------------
// 7, 9, 10, 11. Committed import, separate sections, counts, severities, announcement
// ---------------------------------------------------------------------------------------

describe('Import page: Import_Report of a committed import', () => {
  async function importStub(report: ImportReport) {
    const { service } = stubService(() => Promise.resolve(committed(report)));
    renderImport(await confirmedWriter(), service);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate(REFERENCE_DATE);
    await clickImport();
  }

  it('shows the details, counts, and result of the returned report', async () => {
    const report = sampleReport();
    await importStub(report);
    const view = region(copy.reportHeading);
    expect(within(view).getByText(copy.reportResultSaved)).toBeVisible();
    const details = within(view).getByLabelText(copy.reportDetailsLabel);
    expect(details).toHaveTextContent(`${copy.reportFileName}synthetic-cases.csv`);
    expect(details).toHaveTextContent(`${copy.reportReferenceDate}2026-11-02`);
    expect(details).toHaveTextContent(`${copy.reportId}${report.reportId}`);
    expect(details).toHaveTextContent(`${copy.reportBatchId}${String(report.batchId)}`);
    expect(details).toHaveTextContent(`${copy.reportCreatedAt}2026-11-02T14:05:09.123Z`);
    const counts = region(copy.reportCountsHeading);
    expect(counts).toHaveTextContent(`${copy.reportRowsRead}3`);
    expect(counts).toHaveTextContent(`${copy.reportCasesStored}2`);
    expect(counts).toHaveTextContent(`${copy.reportCasesRejected}0`);
    expect(counts).toHaveTextContent(`${copy.reportRowsUnparseable}1`);
    expect(counts).toHaveTextContent('Error2Warning1Information0');
    expect(within(view).getByRole('region', { name: copy.reportNoticeHeading })).toHaveTextContent(
      copy.importReportNotice,
    );
    // No screening service was given, so no screening status is shown.
    expect(screen.queryByRole('region', { name: copy.screeningAfterImportHeading })).toBeNull();
  });

  it('moves focus to the outcome and announces it politely only after the commit', async () => {
    const release = gate();
    const report = sampleReport();
    const { service } = stubService(async () => {
      await release.wait;
      return committed(report);
    });
    renderImport(await confirmedWriter(), service);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate(REFERENCE_DATE);
    await clickImport();
    expect(statusRegion()).toHaveAttribute('aria-live', 'polite');
    expect(statusRegion()).toHaveTextContent(copy.importProcessing);
    expect(statusRegion()).not.toHaveTextContent('Import saved');
    expect(screen.queryByRole('region', { name: copy.reportHeading })).toBeNull();
    await act(async () => {
      release.open();
      await flush();
    });
    const text = savedText(report);
    expect(within(statusRegion()).getByText(text)).toBeInTheDocument();
    expect(statusRegion()).not.toHaveTextContent(copy.importProcessing);
    expect(outcomeBox(text)).toHaveFocus();
    expect(outcomeBox(text)).not.toHaveTextContent(copy.importErrorHeading);
  });

  it('keeps file-level rejection and row and case findings in separate sections', async () => {
    await importStub(sampleReport());
    const fileLevel = region(copy.reportFileLevelHeading);
    const rows = region(copy.reportRowFindingsHeading);
    expect(fileLevel).not.toContainElement(rows);
    expect(rows).not.toContainElement(fileLevel);
    expect(fileLevel).toHaveTextContent(copy.reportFileLevelNone);
    expect(within(fileLevel).queryByRole('table')).toBeNull();
    expect(within(rows).getAllByRole('table')).toHaveLength(2);
    expect(rows).toHaveTextContent(
      'A Finding of any severity, including Error, does not stop a case from being stored. Only rows with rule PRIVACY-STRONG-REJECTED (privacy screening) or ROW-UNPARSEABLE (row could not be read) were not stored.',
    );
  });

  it('groups Findings by severity with row, field, rule ID, record, and message', async () => {
    await importStub(sampleReport());
    const errors = within(region(copy.reportRowFindingsHeading)).getByRole('table', {
      name: 'Error Findings (rule output) Rule output',
    });
    const header = within(errors)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(header).toEqual([
      'Row',
      'Case reference',
      'Record ID',
      'Field',
      'Rule ID',
      'Severity',
      'Message',
    ]);
    const cells = within(errors)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole('cell')
          .map((cell) => cell.textContent),
      );
    expect(cells).toEqual([
      [
        '2',
        'SYN-0001',
        'rec_00000000-0000-4000-8000-000000000003',
        'patient_age',
        'MIP-PATIENT-AGE',
        'Error',
        'The field is blank.',
      ],
      [
        '4',
        copy.reportNotRecorded,
        copy.reportRowNotStored,
        'row',
        'ROW-UNPARSEABLE',
        'Error',
        'The row could not be read.',
      ],
    ]);
    const warnings = within(region(copy.reportRowFindingsHeading)).getByRole('table', {
      name: 'Warning Findings (rule output) Rule output',
    });
    expect(within(warnings).getAllByRole('row')).toHaveLength(2);
    expect(
      within(region(copy.reportRowFindingsHeading)).queryByRole('table', {
        name: /Information Findings/,
      }),
    ).toBeNull();
    // Each table scrolls inside its own labelled, focusable container (INT-9.4).
    const scroller = screen.getByRole('region', { name: 'Error Findings (rule output)' });
    expect(scroller).toHaveAttribute('tabindex', '0');
    expect(scroller).toContainElement(errors);
  });

  it('shows the Severity_Configuration identifier and every configured rule', async () => {
    await importStub(sampleReport());
    const section = region(copy.reportSeverityConfigHeading);
    expect(section).toHaveTextContent(`${copy.reportSeverityConfigId}: sev_0123456789abcdef`);
    expect(section).toHaveTextContent(copy.reportSeverityConfigIntro);
    expect(within(section).getByText('Show the severity of each rule (3 rules)')).toBeVisible();
    const rows = [...section.querySelectorAll('tbody tr')].map((row) => row.textContent);
    expect(rows).toEqual([
      'DATE-PARTIALInformation',
      'IMPORT-DUP-REFERENCEWarning',
      'MIP-PATIENT-AGEError',
    ]);
  });

  it('shows "No Findings were recorded" when the report lists none', async () => {
    await importStub(
      sampleReport({
        rowFindings: [],
        counts: {
          rowsRead: 1,
          casesStored: 1,
          casesRejected: 0,
          rowsUnparseable: 0,
          findingsBySeverity: { Error: 0, Warning: 0, Information: 0 },
        },
      }),
    );
    expect(region(copy.reportRowFindingsHeading)).toHaveTextContent(copy.reportRowFindingsNone);
  });
});

// ---------------------------------------------------------------------------------------
// 12. Failed submissions: text error and focus, nothing raw shown
// ---------------------------------------------------------------------------------------

describe('Import page: failed submissions', () => {
  async function submitWith(implementation: ImportService['importCaseFile']) {
    const { service } = stubService(implementation);
    const view = renderImport(await confirmedWriter(), service);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate(REFERENCE_DATE);
    await clickImport();
    return view;
  }

  it('a Stale_Write shows the privacy-neutral runWrite message with focus', async () => {
    await submitWith(() =>
      Promise.resolve({
        kind: 'not-saved',
        writeKind: 'import',
        write: {
          kind: 'stale',
          expectedRevision: 1,
          foundRevision: 2,
          message: copy.writeStaleNotice,
          failureRecorded: true,
        },
        unsavedReport: sampleReport(),
      }),
    );
    const box = outcomeBox(copy.writeStaleNotice);
    expect(box).toHaveFocus();
    expect(box).toHaveTextContent(copy.importErrorHeading);
    expect(statusRegion()).toHaveTextContent(copy.writeStaleNotice);
    // A report that was NOT stored is not shown as if it were the Import_Report.
    expect(screen.queryByRole('region', { name: copy.reportHeading })).toBeNull();
  });

  it('a service refusal shows its message with focus', async () => {
    await submitWith(() =>
      Promise.resolve({
        kind: 'refused',
        reason: 'invalid-configuration',
        message: copy.importConfigurationInvalid,
      }),
    );
    expect(outcomeBox(copy.importConfigurationInvalid)).toHaveFocus();
  });

  it('an unexpected exception shows a generic message, never the exception text', async () => {
    const planted = 'PLANTED SYN-4471 narrative text at readRow (import.tsx:12:3)';
    const view = await submitWith(() => Promise.reject(new Error(planted)));
    const box = outcomeBox(copy.importUnexpectedFailure);
    expect(box).toHaveFocus();
    expect(statusRegion()).toHaveTextContent(copy.importUnexpectedFailure);
    const text = view.container.textContent ?? '';
    expect(text).not.toContain('PLANTED');
    expect(text).not.toContain('4471');
    expect(text).not.toMatch(/\bat \w+ \(|Error:|\.tsx:\d+/);
    expect(importButton()).toBeEnabled();
  });

  it('a second failure moves focus to the new message again', async () => {
    const { service } = stubService(() => Promise.reject(new Error('synthetic failure')));
    renderImport(await confirmedWriter(), service);
    await clickImport();
    expect(outcomeBox(copy.importNoFileChosen)).toHaveFocus();
    chooseFile(csv('synthetic-cases.csv', 'x'));
    importButton().focus();
    await clickImport();
    expect(outcomeBox(copy.importUnexpectedFailure)).toHaveFocus();
    expect(within(screen.getByRole('main')).queryByText(copy.importNoFileChosen)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------
// 14. Source-derived values are rendered as text
// ---------------------------------------------------------------------------------------

describe('Import page: imported values are rendered as text', () => {
  it('never interprets file names, references, fields, or messages as markup', async () => {
    const markup = '<img src=x onerror="window.__pnssfInjected=1">';
    const report = sampleReport({
      fileName: `${markup}.csv`,
      rowFindings: [
        finding({ caseReference: '<b>SYN-0001</b>', message: `<script>${markup}</script>` }),
        finding({
          findingId: 'fnd_00000000-0000-4000-8000-000000000020',
          field: '<em>patient_age</em>',
          severity: 'Information',
        }),
      ],
    });
    const { service } = stubService(() => Promise.resolve(committed(report)));
    const view = renderImport(await confirmedWriter(), service);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate(REFERENCE_DATE);
    await clickImport();
    const main = view.container.querySelector('main');
    expect(main?.querySelector('img, b, em, script')).toBeNull();
    expect(main).toHaveTextContent(`${markup}.csv`);
    expect(main).toHaveTextContent('<b>SYN-0001</b>');
    expect(main).toHaveTextContent(`<script>${markup}</script>`);
    expect(main).toHaveTextContent('<em>patient_age</em>');
    expect((window as unknown as Record<string, unknown>)['__pnssfInjected']).toBeUndefined();
  });

  it('the Import page source uses no raw HTML injection', () => {
    const source = readFileSync(path.join(root, 'src/ui/ImportPage.tsx'), 'utf8');
    expect(source).not.toContain('dangerouslySetInnerHTML');
    expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});

// ---------------------------------------------------------------------------------------
// 15. Sample files
// ---------------------------------------------------------------------------------------

describe('Import page: synthetic sample files', () => {
  it('links the two sample files in the documented order and the README', async () => {
    renderImport(await confirmedWriter(), stubService().service);
    const section = region(copy.samplesHeading);
    expect(section).toHaveTextContent(copy.samplesIntro);
    expect(copy.samplesIntro).toContain('in this order');
    expect(copy.samplesIntro).toContain('Reference_Date 2026-11-02');
    expect(copy.samplesIntro).toContain('Nothing is imported automatically');
    const list = within(section).getByRole('list');
    expect(list.tagName).toBe('OL');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    const expected: [string, string][] = [
      ['duplicate-sample-set-1-first-import.csv', 'Import first. 16 invented records.'],
      [
        'duplicate-sample-set-2-second-import.csv',
        'Import second, after the first file. 2 invented records.',
      ],
    ];
    expected.forEach(([name, description], index) => {
      const item = items[index];
      if (item === undefined) throw new Error('missing item');
      const link = within(item).getByRole('link', { name });
      expect(link).toHaveAttribute('href', `./samples/${name}`);
      expect(link).toHaveAttribute('download', name);
      expect(item).toHaveTextContent(description);
    });
    const readme = within(section).getByRole('link', { name: 'README.md' });
    expect(readme).toHaveAttribute('href', './samples/README.md');
  });

  it('every linked file exists in public/samples', () => {
    for (const name of [...SAMPLE_FILES.map((s) => s.name), SAMPLE_README]) {
      expect(existsSync(path.join(root, 'public/samples', name))).toBe(true);
    }
    const readme = readFileSync(path.join(root, 'public/samples/README.md'), 'utf8');
    expect(readme).toContain('**Reference_Date: 2026-11-02**');
    expect(readme.indexOf('duplicate-sample-set-1-first-import.csv')).toBeLessThan(
      readme.indexOf('duplicate-sample-set-2-second-import.csv'),
    );
  });

  it('imports nothing on its own: no service call without a submission', async () => {
    const { service, importCaseFile } = stubService();
    renderImport(await confirmedWriter(), service);
    await act(async () => {
      await flush();
    });
    expect(importCaseFile).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: copy.reportHeading })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------
// 8, 10, 13. Real ImportService and fake-indexeddb, synthetic files only
// ---------------------------------------------------------------------------------------

describe('Import page with the real ImportService (fake-indexeddb)', () => {
  const fresh = withFreshIndexedDb();

  async function realSetup(worker: StubWorker = createStubWorker()) {
    const writer = await confirmedWriter();
    const opened: PnssfDatabase[] = [];
    const services = createBrowserServices({
      writer,
      clock: createFixedStepClock(),
      ids: createSequentialIdGenerator(),
      hasher: createRecordingHasher(),
      startWorker: worker.start,
      openDatabase: async () => {
        const db = await fresh.open();
        opened.push(db);
        return db;
      },
    });
    const view = renderImport(writer, services.importService, services.screenAfterImport);
    setDate(REFERENCE_DATE);
    const db = async (): Promise<PnssfDatabase> => {
      const first = opened[0];
      if (first === undefined) throw new Error('the database was not opened');
      return first;
    };
    return { db, opened, worker, view, writer, services };
  }

  async function importAndWait(file: File, done: string | RegExp) {
    chooseFile(file);
    fireEvent.click(importButton());
    await waitFor(() => expect(statusRegion()).toHaveTextContent(done), { timeout: 10000 });
    await waitFor(() => expect(importButton()).toBeEnabled(), { timeout: 10000 });
  }

  function sample(name: string): File {
    return csv(name, readFileSync(path.join(root, 'public/samples', name), 'utf8'));
  }

  function screeningSection(): HTMLElement {
    return region(copy.screeningAfterImportHeading);
  }

  /** Candidate pairs (kind 'candidate') of each committed run, in run order. */
  async function runsAndPairs(db: PnssfDatabase) {
    const runs = (await db.getAll('screeningRuns')).sort((a, b) =>
      a.startedAt.localeCompare(b.startedAt),
    );
    const pairs = await db.getAll('candidatePairs');
    return runs.map((run) => ({
      run,
      listed: pairs.filter(
        (pair) => pair.runId === run.screeningRunId && pair.kind === 'candidate',
      ),
    }));
  }

  it('imports the two sample files in order and screens each import once', async () => {
    const { db, worker } = await realSetup();
    await importAndWait(
      sample('duplicate-sample-set-1-first-import.csv'),
      /Duplicate screening finished/,
    );
    const first =
      'Import saved. Rows read: 16. Cases stored: 16. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 4, Warning 6, Information 92.';
    expect(outcomeBox(first)).toBeVisible();
    expect(screeningSection()).toHaveTextContent(
      'Pairs compared: 120. Pairs listed for human review: 7.',
    );
    const details = screen.getByLabelText(copy.reportDetailsLabel);
    expect(details).toHaveTextContent('duplicate-sample-set-1-first-import.csv');
    expect(details).toHaveTextContent('2026-11-02');
    expect(region(copy.reportCountsHeading)).toHaveTextContent('Error4Warning6Information92');
    const rows = region(copy.reportRowFindingsHeading);
    const bodyRows = (name: string) =>
      within(rows).getByRole('table', { name }).querySelectorAll('tbody tr').length;
    expect(bodyRows('Error Findings (rule output) Rule output')).toBe(4);
    expect(bodyRows('Warning Findings (rule output) Rule output')).toBe(6);
    expect(bodyRows('Information Findings (rule output) Rule output')).toBe(92);
    // Validation Errors do not stop storage: every row with an Error was stored.
    const errorTable = within(rows).getByRole('table', {
      name: 'Error Findings (rule output) Rule output',
    });
    expect(errorTable).not.toHaveTextContent(copy.reportRowNotStored);
    const section = region(copy.reportSeverityConfigHeading);
    expect(section).toHaveTextContent('sev_649c7173964361d6');
    expect(region(copy.reportFileLevelHeading)).toHaveTextContent(copy.reportFileLevelNone);
    // Screening results and import Findings stay in separate sections.
    expect(region(copy.reportHeading)).not.toContainElement(screeningSection());
    expect(region(copy.reportHeading)).not.toHaveTextContent('Pairs compared');
    expect(screeningSection()).not.toHaveTextContent('Error');
    let counts = await countAll(await db());
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([1, 16, 1]);
    let runs = await runsAndPairs(await db());
    expect(runs).toHaveLength(1);
    expect(runs[0]?.run.pairsCompared).toBe(120);
    expect(runs[0]?.listed.map((pair) => pair.relationship)).toEqual(
      Array.from({ length: 7 }, () => 'Same_Batch'),
    );
    expect(screeningSection()).toHaveTextContent(String(runs[0]?.run.screeningRunId));
    // Screening wrote no Finding: the findings store holds the import's Findings only.
    const findingsAfterFirst = counts.findings;

    await importAndWait(sample('duplicate-sample-set-2-second-import.csv'), /Pairs compared: 33\./);
    const second =
      'Import saved. Rows read: 2. Cases stored: 2. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 0, Warning 0, Information 11.';
    expect(outcomeBox(second)).toBeVisible();
    expect(screeningSection()).toHaveTextContent(
      'Pairs compared: 33. Pairs listed for human review: 2.',
    );
    expect(screen.getByLabelText(copy.reportDetailsLabel)).toHaveTextContent(
      'duplicate-sample-set-2-second-import.csv',
    );
    counts = await countAll(await db());
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([2, 18, 2]);
    runs = await runsAndPairs(await db());
    expect(runs).toHaveLength(2);
    expect(runs[1]?.run.pairsCompared).toBe(33);
    expect(runs[1]?.run.scopeKind).toBe('batch');
    expect(runs[1]?.listed.map((pair) => pair.relationship)).toEqual([
      'Cross_Import',
      'Cross_Import',
    ]);
    expect(worker.startedCount()).toBe(2);
    expect(counts.findings).toBeGreaterThan(findingsAfterFirst);
  }, 60000);

  it('re-rendering and navigation start no further automatic run', async () => {
    const { db, worker, view, writer, services } = await realSetup();
    await importAndWait(
      sample('duplicate-sample-set-1-first-import.csv'),
      /Duplicate screening finished/,
    );
    expect(worker.startedCount()).toBe(1);
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    for (const label of ['Cases', 'Import', 'Duplicate candidates', 'Import']) {
      fireEvent.click(within(nav).getByRole('link', { name: label }));
      await act(async () => {
        await flush();
      });
    }
    view.rerender(
      <HashRouter>
        <App
          writer={writer}
          importService={services.importService}
          screenAfterImport={services.screenAfterImport}
        />
      </HashRouter>,
    );
    await act(async () => {
      await flush();
    });
    expect(worker.startedCount()).toBe(1);
    expect((await countAll(await db())).screeningRuns).toBe(1);
  }, 60000);

  it('a failed screening run leaves the committed import unchanged', async () => {
    const { db, worker } = await realSetup(createStubWorker({ errorAfter: 0 }));
    await importAndWait(
      sample('duplicate-sample-set-1-first-import.csv'),
      /not retried automatically/,
    );
    expect(worker.startedCount()).toBe(1);
    const text = `${copy.screeningIncomplete} The import above is saved and unchanged. Screening is not retried automatically.`;
    expect(screeningSection()).toHaveTextContent(text);
    expect(statusRegion()).toHaveTextContent(text);
    expect(screeningSection()).not.toHaveTextContent('finished');
    // The import result and its report are still shown as saved.
    expect(
      outcomeBox(
        'Import saved. Rows read: 16. Cases stored: 16. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 4, Warning 6, Information 92.',
      ),
    ).toBeVisible();
    expect(within(region(copy.reportHeading)).getByText(copy.reportResultSaved)).toBeVisible();
    const counts = await countAll(await db());
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([1, 16, 1]);
    expect([counts.screeningRuns, counts.candidatePairs]).toEqual([0, 0]);
    const marker = (await (await db()).getAll('operations')).find(
      (operation) => operation.kind === 'screening-run',
    );
    expect(marker?.status).toBe('failed');
  }, 60000);
  it('shows a structural rejection under "File-level rejection" only', async () => {
    const { db, worker } = await realSetup();
    await importAndWait(csv('notes.txt', 'case_reference\r\nSYN-0001\r\n'), /file-level rejection/);
    expect(outcomeBox(copy.importOutcomeFileRejected)).toHaveFocus();
    expect(statusRegion()).toHaveTextContent(copy.importOutcomeFileRejected);
    expect(statusRegion()).not.toHaveTextContent('Import saved');
    const view = region(copy.reportHeading);
    expect(within(view).getByText(copy.reportResultFileRejected)).toBeVisible();
    const fileLevel = region(copy.reportFileLevelHeading);
    const reasons = within(fileLevel)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(reasons).toEqual([
      structuralRejectionText('not-csv', DEFAULT_INTAKE_LIMITS),
      structuralRejectionText('missing-required-header', DEFAULT_INTAKE_LIMITS),
    ]);
    const rows = region(copy.reportRowFindingsHeading);
    expect(rows).toHaveTextContent(copy.reportRowFindingsFileRejected);
    expect(within(rows).queryByRole('table')).toBeNull();
    expect(screen.getByLabelText(copy.reportDetailsLabel)).toHaveTextContent(copy.reportNoBatch);
    expect(region(copy.reportCountsHeading)).toHaveTextContent(
      `${copy.reportRowsRead}0${copy.reportCasesStored}0`,
    );
    expect(screen.queryByRole('region', { name: copy.screeningAfterImportHeading })).toBeNull();
    expect(worker.startedCount()).toBe(0);
    const counts = await countAll(await db());
    expect([counts.batches, counts.cases, counts.findings, counts.importReports]).toEqual([
      0, 0, 0, 1,
    ]);
    expect([counts.screeningRuns, counts.operations]).toEqual([0, 1]);
  }, 30000);

  it('shows a privacy-rejected row with field, row, category, and mask only', async () => {
    const { db } = await realSetup();
    const text = caseFileText(REQUIRED_HEADERS, [
      SYNTHETIC_ROW,
      { ...SYNTHETIC_ROW, case_reference: 'SYN-0099', narrative: STRONG_NARRATIVE },
    ]);
    const view = await (async () => {
      await importAndWait(csv('synthetic-cases.csv', text), /Duplicate screening finished/);
      return document.body;
    })();
    expect(screen.getByRole('main')).toHaveTextContent(
      'Rows read: 2. Cases stored: 1. Cases rejected: 1.',
    );
    expect(region(copy.reportCountsHeading)).toHaveTextContent(`${copy.reportCasesRejected}1`);
    const rows = region(copy.reportRowFindingsHeading);
    const rejected = within(rows)
      .getAllByRole('row')
      .find((row) => row.textContent.includes('PRIVACY-STRONG-REJECTED'));
    if (rejected === undefined) throw new Error('no privacy rejection row');
    const cells = within(rejected)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells.slice(0, 6)).toEqual([
      '3',
      copy.reportNotRecorded,
      copy.reportRowNotStored,
      'narrative',
      'PRIVACY-STRONG-REJECTED',
      'Error',
    ]);
    expect(cells[6]).toContain('\u2022\u2022\u2022\u2022');
    const shown = view.textContent;
    expect(shown).not.toContain('demo.person@example.invalid');
    expect(shown).not.toContain('example.invalid');
    expect(shown).not.toContain('SYN-0099');
    const counts = await countAll(await db());
    expect([counts.batches, counts.cases]).toEqual([1, 1]);
  }, 30000);

  it('a file with every row rejected stores no case and says so with focus', async () => {
    const { db, worker } = await realSetup();
    const text = caseFileText(REQUIRED_HEADERS, [
      { ...SYNTHETIC_ROW, narrative: STRONG_NARRATIVE },
    ]);
    await importAndWait(csv('synthetic-cases.csv', text), /No case was stored/);
    const message =
      'No case was stored because the file contained no row that could be stored. Only the Import_Report of this attempt was saved. Rows read: 1. Cases rejected: 1. Rows that could not be read: 0.';
    expect(outcomeBox(message)).toHaveFocus();
    expect(within(region(copy.reportHeading)).getByText(copy.reportResultNoCase)).toBeVisible();
    expect(region(copy.reportFileLevelHeading)).toHaveTextContent(copy.reportFileLevelNone);
    const counts = await countAll(await db());
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([0, 0, 1]);
    expect(counts.screeningRuns).toBe(0);
    expect(worker.startedCount()).toBe(0);
    expect(screen.queryByRole('region', { name: copy.screeningAfterImportHeading })).toBeNull();
  }, 30000);
});

// ---------------------------------------------------------------------------------------
// Automatic screening after a committed import (design 3 step 6, 5.11; ADS-2.1)
// ---------------------------------------------------------------------------------------

describe('Import page: automatic screening trigger', () => {
  function committedRun(candidateCount: number, pairsCompared: number) {
    return {
      kind: 'committed' as const,
      run: {
        screeningRunId: 'run_00000000-0000-4000-8000-000000000099' as const,
        scopeKind: 'full' as const,
        recordIdsScreened: [],
        pairsCompared,
        expectedPairs: pairsCompared,
        candidateCount,
        startedAt: '2026-11-02T14:05:10.123Z',
        finishedAt: '2026-11-02T14:05:11.123Z',
        configurationVersion: 'cfg_0123456789abcdef' as const,
        screenerVersion: 'screener-1',
        normalizationVersion: 'norm-1',
      },
      candidateCount,
      snapshotCount: 0,
      configurationStored: true,
      revision: 2,
      notified: true,
    };
  }

  function eligible(): ImportOutcome {
    return {
      ...committed(sampleReport()),
      recordIds: ['rec_00000000-0000-4000-8000-000000000003'],
    } as ImportOutcome;
  }

  async function submit(
    importOutcome: ImportOutcome | Error,
    screenFn: ScreenAfterImport,
  ): Promise<void> {
    const { service } = stubService(() =>
      importOutcome instanceof Error
        ? Promise.reject(importOutcome)
        : Promise.resolve(importOutcome),
    );
    renderImport(await confirmedWriter(), service, screenFn);
    chooseFile(csv('synthetic-cases.csv', 'x'));
    setDate(REFERENCE_DATE);
    await clickImport();
  }

  it('calls screenAfterImport once with the committed outcome, then reports it', async () => {
    const release = gate();
    const outcome = eligible();
    const screenAfterImport = vi.fn<ScreenAfterImport>(async (_o, options) => {
      options?.onStatus?.({
        kind: 'progress',
        runId: 'run_00000000-0000-4000-8000-000000000099',
        evaluated: 2000,
        expected: 4000,
        text: 'Compared 2,000 of 4,000 pairs',
      });
      await release.wait;
      return committedRun(3, 4000);
    });
    await submit(outcome, screenAfterImport);
    expect(screenAfterImport).toHaveBeenCalledTimes(1);
    expect(screenAfterImport.mock.calls[0]?.[0]).toBe(outcome);
    const section = region(copy.screeningAfterImportHeading);
    expect(section).toHaveTextContent('Compared 2,000 of 4,000 pairs');
    expect(section).not.toHaveTextContent('finished');
    // No review link while the run is still in progress (UX refinement F3).
    expect(within(section).queryByRole('link', { name: copy.importReviewCandidates })).toBeNull();
    expect(importButton()).toBeDisabled();
    expect(within(screen.getByRole('main')).getByText(copy.importWaitScreening)).toBeVisible();
    // The import result is reported on its own, before screening ends.
    expect(outcomeBox(savedText(sampleReport()))).toHaveFocus();
    expect(statusRegion()).toHaveTextContent(savedText(sampleReport()));

    await act(async () => {
      release.open();
      await flush();
    });
    const done =
      'Duplicate screening finished and its result was saved. Pairs compared: 4000. Pairs listed for human review: 3. Screening_Run ID: run_00000000-0000-4000-8000-000000000099.';
    expect(region(copy.screeningAfterImportHeading)).toHaveTextContent(done);
    // After the committed run, the next workflow step is one link away.
    expect(
      within(region(copy.screeningAfterImportHeading)).getByRole('link', {
        name: copy.importReviewCandidates,
      }),
    ).toHaveAttribute('href', '#/duplicate-candidates');
    expect(statusRegion()).toHaveTextContent(done);
    expect(importButton()).toBeEnabled();
    expect(outcomeBox(savedText(sampleReport()))).toBeVisible();
    expect(screenAfterImport).toHaveBeenCalledTimes(1);
  });

  const ineligible: [string, ImportOutcome | Error][] = [
    [
      'a file-level rejection',
      committed(
        sampleReport({
          batchId: null,
          structuralRejections: [{ reason: 'not-csv', message: 'Not a CSV file.' }],
        }),
        'import-report',
      ),
    ],
    [
      'a report-only import with no stored case',
      committed(sampleReport({ batchId: null }), 'import-report'),
    ],
    [
      'a write that was not saved',
      {
        kind: 'not-saved',
        writeKind: 'import',
        write: {
          kind: 'aborted',
          cause: 'quota',
          message: copy.writeQuotaNotice,
          failureRecorded: true,
        },
        unsavedReport: sampleReport(),
      },
    ],
    [
      'a refused import',
      {
        kind: 'refused',
        reason: 'invalid-reference-date',
        message: copy.importReferenceDateInvalid,
      },
    ],
    ['an unexpected failure', new Error('synthetic failure')],
  ];

  it.each(ineligible)('never starts screening after %s', async (_label, outcome) => {
    const screenAfterImport = vi.fn<ScreenAfterImport>();
    await submit(outcome, screenAfterImport);
    expect(screenAfterImport).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: copy.screeningAfterImportHeading })).toBeNull();
  });

  it('a refused screening run is shown as not completed, never as finished', async () => {
    const screenAfterImport = vi.fn<ScreenAfterImport>(() =>
      Promise.resolve({
        kind: 'refused' as const,
        reason: 'not-writer' as const,
        readOnlyReason: 'lock-request-failed' as const,
        message: copy.readOnlyExplanation,
      }),
    );
    await submit(eligible(), screenAfterImport);
    const section = region(copy.screeningAfterImportHeading);
    expect(section).toHaveTextContent(
      `${copy.readOnlyExplanation} The import above is saved and unchanged. Screening is not retried automatically.`,
    );
    expect(section).not.toHaveTextContent('finished');
    expect(outcomeBox(savedText(sampleReport()))).toBeVisible();
  });

  it('Cancel screening aborts the automatic run; the result says nothing was saved (task 14.1)', async () => {
    let seen: AbortSignal | undefined;
    const screenAfterImport = vi.fn<ScreenAfterImport>(async (_o, options) => {
      seen = options?.signal;
      options?.onStatus?.({
        kind: 'progress',
        runId: 'run_00000000-0000-4000-8000-000000000099',
        evaluated: 2000,
        expected: 4000,
        text: 'Compared 2,000 of 4,000 pairs',
      });
      await new Promise<void>((resolve) => {
        options?.signal?.addEventListener('abort', () => {
          resolve();
        });
      });
      return {
        kind: 'cancelled' as const,
        message: copy.screeningCancelled,
        write: {
          kind: 'cancelled' as const,
          message: copy.writeCancelledNotice,
          failureRecorded: true,
        },
      };
    });
    await submit(eligible(), screenAfterImport);
    const section = region(copy.screeningAfterImportHeading);
    const cancel = within(section).getByRole('button', { name: copy.screeningCancel });
    expect(seen?.aborted).toBe(false);
    await act(async () => {
      fireEvent.click(cancel);
      await flush();
    });
    expect(seen?.aborted).toBe(true);
    const text = `${copy.screeningCancelled} The import above is saved and unchanged. ${copy.screeningNoAutomaticRetry}`;
    await waitFor(() => expect(region(copy.screeningAfterImportHeading)).toHaveTextContent(text));
    expect(statusRegion()).toHaveTextContent(text);
    expect(
      within(region(copy.screeningAfterImportHeading)).queryByRole('button', {
        name: copy.screeningCancel,
      }),
    ).toBeNull();
    expect(screenAfterImport).toHaveBeenCalledTimes(1);
    expect(outcomeBox(savedText(sampleReport()))).toBeVisible();
  });
  it('an exception from screening shows a generic message and keeps the import result', async () => {
    const screenAfterImport = vi.fn<ScreenAfterImport>(() =>
      Promise.reject(new Error('PLANTED SYN-4471 worker text')),
    );
    await submit(eligible(), screenAfterImport);
    expect(region(copy.screeningAfterImportHeading)).toHaveTextContent(
      copy.screeningAfterImportUnexpected,
    );
    expect(document.body.textContent).not.toContain('PLANTED');
    expect(within(region(copy.reportHeading)).getByText(copy.reportResultSaved)).toBeVisible();
  });
});

describe('Import page: repeated-content warning (real ImportService, fake-indexeddb)', () => {
  const fresh = withFreshIndexedDb();
  const FIRST = 'duplicate-sample-set-1-first-import.csv';

  async function setup() {
    const writer = await confirmedWriter();
    const worker = createStubWorker();
    let opened: PnssfDatabase | null = null;
    const services = createBrowserServices({
      writer,
      clock: createFixedStepClock(),
      ids: createSequentialIdGenerator(),
      hasher: createRecordingHasher(),
      startWorker: worker.start,
      openDatabase: async () => {
        opened = await fresh.open();
        return opened;
      },
    });
    renderImport(writer, services.importService, services.screenAfterImport);
    setDate(REFERENCE_DATE);
    const db = (): PnssfDatabase => {
      if (opened === null) throw new Error('the database was not opened');
      return opened;
    };
    return { db, worker };
  }

  function sampleFile(name: string): File {
    return csv(name, readFileSync(path.join(root, 'public/samples', name), 'utf8'));
  }

  async function importFirstThenRepeat() {
    const env = await setup();
    chooseFile(sampleFile(FIRST));
    fireEvent.click(importButton());
    await waitFor(() => expect(statusRegion()).toHaveTextContent(/Duplicate screening finished/), {
      timeout: 10000,
    });
    await waitFor(() => expect(importButton()).toBeEnabled(), { timeout: 10000 });
    chooseFile(sampleFile(FIRST));
    fireEvent.click(importButton());
    await waitFor(() => expect(statusRegion()).toHaveTextContent(copy.importRepeatAnnouncement), {
      timeout: 10000,
    });
    return env;
  }

  function warning(): HTMLElement {
    return region(copy.importRepeatHeading);
  }

  it('shows the warning before saving, moves focus to it, and lists the earlier batch', async () => {
    const { db, worker } = await importFirstThenRepeat();
    const box = warning();
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveTextContent(
      'Nothing has been saved yet. The 16 cases this file would store have identical content to the cases already stored by an earlier import. Earlier import batches with identical case content: 1.',
    );
    expect(box).toHaveTextContent(copy.importRepeatMeaning);
    const table = within(box).getByRole('table', { name: copy.importRepeatTableCaption });
    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(FIRST);
    expect(rows[0]).toHaveTextContent('16');
    // Nothing was saved and no second screening run was started.
    const counts = await countAll(db());
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([1, 16, 1]);
    expect(worker.startedCount()).toBe(1);
    expect(screen.queryByText(copy.screeningAfterImportStarted)).toBeNull();
  });

  it('"Cancel import" removes the warning and saves nothing', async () => {
    const { db } = await importFirstThenRepeat();
    fireEvent.click(within(warning()).getByRole('button', { name: copy.importRepeatCancel }));
    expect(screen.queryByRole('region', { name: copy.importRepeatHeading })).toBeNull();
    const box = outcomeBox(copy.importRepeatCancelled);
    await waitFor(() => expect(box).toHaveFocus());
    expect(statusRegion()).toHaveTextContent(copy.importRepeatCancelled);
    const counts = await countAll(db());
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([1, 16, 1]);
  });

  it('"Import again as a new batch" stores a separate batch and screens it once', async () => {
    const { db, worker } = await importFirstThenRepeat();
    fireEvent.click(within(warning()).getByRole('button', { name: copy.importRepeatConfirm }));
    await waitFor(() => expect(statusRegion()).toHaveTextContent(/Duplicate screening finished/), {
      timeout: 10000,
    });
    expect(screen.queryByRole('region', { name: copy.importRepeatHeading })).toBeNull();
    const counts = await countAll(db());
    expect([counts.batches, counts.cases, counts.importReports]).toEqual([2, 32, 2]);
    expect(worker.startedCount()).toBe(2);
  });

  it('choosing another file removes the warning without saving', async () => {
    const { db } = await importFirstThenRepeat();
    chooseFile(sampleFile('duplicate-sample-set-2-second-import.csv'));
    expect(screen.queryByRole('region', { name: copy.importRepeatHeading })).toBeNull();
    const counts = await countAll(db());
    expect([counts.batches, counts.cases]).toEqual([1, 16]);
  });
});
