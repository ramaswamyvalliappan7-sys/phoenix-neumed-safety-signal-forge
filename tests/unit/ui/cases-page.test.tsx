// Component tests for the Case list and Case detail views (task 11.3; design 4, 12.2, 12.4,
// 12.6; INT-1.6, INT-3.4, INT-4.1, INT-4.8, INT-5.1 to INT-5.4, INT-5.10, INT-7.1, INT-9.3;
// ADS-1.4, ADS-1.5). Most tests use the real CaseReader over fake-indexeddb with invented
// records built by the real screener, mapper, and intake normalizer; stub readers check the
// loading and read-failure states. Every value is synthetic.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import type {
  BatchId,
  Finding,
  IsoUtc,
  RecordId,
  StoredCase,
  ValidationRun,
} from '../../../src/core/types.ts';
import { createCaseReader, type CaseReader } from '../../../src/services/case-reader.ts';
import type { PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import type { WriterStatusSource } from '../../../src/ui/StatusBar.tsx';
import { scanText } from '../../support/forbidden-wording.ts';
import { dumpStores, storeRevision } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import {
  batchId,
  commit,
  finding,
  validationRun,
  valId,
  withFreshIndexedDb,
} from '../../support/storage.ts';
import { storedCase } from '../../support/stored-case.ts';

const fresh = withFreshIndexedDb();

const DISCLAIMER =
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.';
const AI_TEXT = 'AI suggestion: Not available in this version';
const FINAL_TEXT = 'Final medical assessment (human medical review): Not available in this version';
const T1: IsoUtc = '2026-11-02T14:05:09.123Z';
const T2: IsoUtc = '2026-11-03T08:00:00.000Z';
const BATCH_A: BatchId = batchId(0xa1);
const BATCH_B: BatchId = batchId(0xb2);

function rec(n: number): RecordId {
  return `rec_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** An invented case built from the baseline row with its own identity and provenance. */
function stored(
  recordId: RecordId,
  reference: string,
  overrides: Readonly<Record<string, string>> = {},
  batch: BatchId | null = BATCH_A,
  importedAt: IsoUtc | null = T1,
): StoredCase {
  const base: StoredCase = { ...storedCase({ ...overrides, case_reference: reference }), recordId };
  delete base.batchId;
  delete base.importedAt;
  if (batch !== null) base.batchId = batch;
  if (importedAt !== null) base.importedAt = importedAt;
  return base;
}

function ruleFinding(
  id: string,
  recordId: RecordId,
  run: ValidationRun['validationRunId'] | null,
  ruleId: string,
  severity: Finding['severity'],
  field: string,
  message: string,
): Finding {
  return { ...finding(id, recordId, run, ruleId), severity, field, message };
}

async function seed(
  db: PnssfDatabase,
  items: { cases?: StoredCase[]; runs?: ValidationRun[]; findings?: Finding[] },
): Promise<void> {
  await commit(db, ['cases', 'validationRuns', 'findings'], async (tx) => {
    for (const c of items.cases ?? []) await tx.objectStore('cases').add(c);
    for (const r of items.runs ?? []) await tx.objectStore('validationRuns').add(r);
    for (const f of items.findings ?? []) await tx.objectStore('findings').add(f);
  });
}

function realReader(): CaseReader {
  return createCaseReader({ openDatabase: () => fresh.open() });
}

function idleWriter(): WriterStatusSource {
  return createWriterCoordinator({ locks: createManualLockManager() });
}

/** A coordinator that was told another tab holds the lock (Read_Only_Tab). */
async function readOnlyWriter(): Promise<WriterStatusSource> {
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

function renderAt(
  hash: string,
  reader: CaseReader | null,
  writer: WriterStatusSource = idleWriter(),
) {
  window.location.hash = hash;
  return render(
    <HashRouter>
      <App writer={writer} caseReader={reader} />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

async function caseTable(): Promise<HTMLElement> {
  return within(main()).findByRole('table', { name: copy.casesTableCaption });
}

/** Body rows of a table (rows after the header row). */
function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole('row').slice(1);
}

function cellTexts(row: HTMLElement): string[] {
  return [...row.children].map((cell) => cell.textContent ?? '');
}

async function openDetail(recordId: RecordId, reader: CaseReader, writer?: WriterStatusSource) {
  const view = renderAt(`#/cases/${recordId}`, reader, writer);
  await waitFor(() =>
    expect(within(main()).getByLabelText(copy.caseIdentificationLabel)).toBeInTheDocument(),
  );
  return view;
}

function sourceTable(): HTMLElement {
  return within(main()).getByRole('table', { name: copy.caseSourceCaption });
}

/** The source and normalized cells of one documented field in the Source data table. */
function sourceRow(field: string): { source: HTMLElement; normalized: HTMLElement } {
  const header = within(sourceTable()).getByRole('rowheader', { name: field });
  const row = header.closest('tr');
  const cells = row === null ? [] : [...row.querySelectorAll('td')];
  const [source, normalized] = cells;
  if (source === undefined || normalized === undefined) throw new Error(`no row ${field}`);
  return { source, normalized };
}

function findingsTable(): HTMLElement {
  return within(main()).getByRole('table', { name: /Findings of this record/ });
}

afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------
// Case list
// ---------------------------------------------------------------------------------------

describe('Case list', () => {
  it('invites an import with a link to the Import page when no case is stored', async () => {
    renderAt('#/cases', realReader());
    expect(screen.getByRole('heading', { level: 1, name: 'Cases' })).toBeInTheDocument();
    expect(await within(main()).findByText(copy.casesEmpty)).toBeVisible();
    expect(copy.casesEmpty).toBe(
      'No cases are stored in this browser yet. Import a synthetic Case_File to add cases.',
    );
    const link = within(main()).getByRole('link', { name: copy.casesEmptyLink });
    expect(link).toHaveAttribute('href', '#/import');
    expect(within(main()).queryByRole('table')).toBeNull();
    fireEvent.click(link);
    expect(screen.getByRole('heading', { level: 1, name: 'Import' })).toBeInTheDocument();
  });

  it('shows one stored case with Record_ID, Case_Reference, counts, import date, and Batch_ID', async () => {
    const db = await fresh.open();
    const run = validationRun(valId(1), T1, [rec(1)]);
    await seed(db, {
      cases: [stored(rec(1), 'DEMO-0001')],
      runs: [run],
      findings: [
        ruleFinding(
          'fnd_1',
          rec(1),
          run.validationRunId,
          'DATE-FORMAT',
          'Error',
          'receipt_date',
          'm1',
        ),
        ruleFinding(
          'fnd_2',
          rec(1),
          run.validationRunId,
          'BLANK-DOSE',
          'Warning',
          'suspect_1_dose',
          'm2',
        ),
        ruleFinding(
          'fnd_3',
          rec(1),
          null,
          'IMPORT-DUP-REFERENCE',
          'Warning',
          'case_reference',
          'm3',
        ),
        ruleFinding(
          'fnd_4',
          rec(1),
          run.validationRunId,
          'DATE-PARTIAL',
          'Information',
          'lab_1_date',
          'm4',
        ),
      ],
    });
    renderAt('#/cases', realReader());
    const table = await caseTable();
    expect(within(main()).getByText('Stored records: 1.')).toBeInTheDocument();
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(headers).toEqual([
      'Record_ID',
      'Case_Reference',
      'Findings by severity (rule output)',
      'Import date (UTC)',
      'Batch_ID',
    ]);
    const [row] = bodyRows(table);
    if (row === undefined) throw new Error('no row');
    expect(cellTexts(row)).toEqual([
      rec(1),
      'DEMO-0001',
      'Error1Warning2Information1',
      '2026-11-02',
      BATCH_A,
    ]);
    expect(within(row).getByText('2026-11-02')).toHaveAttribute('datetime', T1);
    // The table scrolls inside its own named, focusable container on narrow screens.
    const container = within(main()).getByRole('region', { name: copy.casesTableCaption });
    expect(container).toHaveAttribute('tabindex', '0');
    expect(container.className).toContain('overflow-x-auto');
  });

  it('shows every severity with its word and its own icon shape, not by colour alone', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001')] });
    renderAt('#/cases', realReader());
    const [row] = bodyRows(await caseTable());
    if (row === undefined) throw new Error('no row');
    const items = within(row).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(['Error0', 'Warning0', 'Information0']);
    const icons = items.map((item) => item.querySelector('svg'));
    expect(icons.map((icon) => icon?.getAttribute('data-icon'))).toEqual([
      'octagon',
      'triangle',
      'circle-i',
    ]);
    for (const icon of icons) expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('lists every record separately, including records that share a Case_Reference', async () => {
    const db = await fresh.open();
    await seed(db, {
      cases: [
        stored(rec(3), 'DEMO-0001', { narrative: 'Synthetic narrative three.' }, BATCH_B, T2),
        stored(rec(1), 'DEMO-0001', { narrative: 'Synthetic narrative one.' }),
        stored(rec(2), 'DEMO-0002'),
      ],
    });
    renderAt('#/cases', realReader());
    const rows = bodyRows(await caseTable());
    expect(rows).toHaveLength(3);
    expect(within(main()).getByText('Stored records: 3.')).toBeInTheDocument();
    // Default order: import time, then row number, then Record_ID.
    expect(rows.map((row) => cellTexts(row)[0])).toEqual([rec(1), rec(2), rec(3)]);
    expect(rows.map((row) => cellTexts(row)[1])).toEqual(['DEMO-0001', 'DEMO-0002', 'DEMO-0001']);
    expect(rows.map((row) => cellTexts(row)[4])).toEqual([BATCH_A, BATCH_A, BATCH_B]);
    const hrefs = rows.map((row) => within(row).getByRole('link').getAttribute('href'));
    expect(hrefs).toEqual([`#/cases/${rec(1)}`, `#/cases/${rec(2)}`, `#/cases/${rec(3)}`]);
  });

  it('shows "Batch unknown" and an unrecorded import time for a record stored without them', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(5), 'DEMO-0005', {}, null, null)] });
    renderAt('#/cases', realReader());
    const [row] = bodyRows(await caseTable());
    if (row === undefined) throw new Error('no row');
    expect(cellTexts(row)[3]).toBe('Not recorded');
    expect(cellTexts(row)[4]).toBe('Batch unknown');
  });

  it('counts only import-time Findings and those of the latest validation run of the record', async () => {
    const db = await fresh.open();
    const older = validationRun(valId(1), T1, [rec(1)]);
    const newer = validationRun(valId(2), T2, [rec(1)]);
    await seed(db, {
      cases: [stored(rec(1), 'DEMO-0001')],
      runs: [older, newer],
      findings: [
        ruleFinding(
          'fnd_old',
          rec(1),
          older.validationRunId,
          'RULE-OLD',
          'Error',
          'outcome',
          'old',
        ),
        ruleFinding(
          'fnd_new',
          rec(1),
          newer.validationRunId,
          'RULE-NEW',
          'Warning',
          'outcome',
          'new',
        ),
        ruleFinding('fnd_imp', rec(1), null, 'RULE-IMPORT', 'Information', 'narrative', 'import'),
        ruleFinding('fnd_lost', rec(1), valId(9), 'RULE-LOST', 'Error', 'outcome', 'lost'),
      ],
    });
    renderAt('#/cases', realReader());
    const [row] = bodyRows(await caseTable());
    if (row === undefined) throw new Error('no row');
    expect(cellTexts(row)[2]).toBe('Error0Warning1Information1');
  });

  it('shows a loading state while the cases are read', () => {
    const reader: CaseReader = {
      listCases: () => new Promise(() => undefined),
      getCase: () => new Promise(() => undefined),
    };
    renderAt('#/cases', reader);
    expect(within(main()).getByText(copy.casesLoading)).toHaveAttribute('aria-busy', 'true');
  });

  it('shows a safe message when the stored cases cannot be read', async () => {
    const reader: CaseReader = {
      listCases: () => Promise.reject(new Error('PLANTED narrative 7781 from IndexedDB pnssf')),
      getCase: () => Promise.resolve(null),
    };
    renderAt('#/cases', reader);
    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent(copy.casesReadFailed);
    const text = document.body.textContent ?? '';
    for (const hidden of ['PLANTED', '7781', 'IndexedDB pnssf', 'Error:']) {
      expect(text).not.toContain(hidden);
    }
  });

  it('a reader that throws synchronously is reported the same way', async () => {
    const reader: CaseReader = {
      listCases: () => {
        throw new Error('PLANTED synchronous failure');
      },
      getCase: () => Promise.resolve(null),
    };
    renderAt('#/cases', reader);
    expect(await within(main()).findByRole('alert')).toHaveTextContent(copy.casesReadFailed);
    expect(document.body.textContent).not.toContain('PLANTED');
  });

  it('says that cases cannot be shown when no reader is available', () => {
    renderAt('#/cases', null);
    expect(within(main()).getByRole('alert')).toHaveTextContent(copy.casesUnavailable);
  });

  it('works in a Read_Only_Tab and does not change stored data or the Store_Revision', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001'), stored(rec(2), 'DEMO-0002')] });
    const before = JSON.stringify(await dumpStores(db));
    const revision = await storeRevision(db);
    const writer = await readOnlyWriter();
    const view = renderAt('#/cases', realReader(), writer);
    expect(bodyRows(await caseTable())).toHaveLength(2);
    expect(screen.getByRole('status', { name: copy.statusBarLabel })).toHaveTextContent(
      copy.readOnlyStatus,
    );
    fireEvent.click(within(main()).getByRole('link', { name: rec(2) }));
    expect(await within(main()).findByLabelText(copy.caseIdentificationLabel)).toHaveTextContent(
      rec(2),
    );
    view.unmount();
    expect(JSON.stringify(await dumpStores(db))).toBe(before);
    expect(await storeRevision(db)).toBe(revision);
    expect(await db.count('operations')).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------
// Case detail
// ---------------------------------------------------------------------------------------

describe('Case detail', () => {
  it('opens by Record_ID from the list and leads back to the list', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001'), stored(rec(2), 'DEMO-0002')] });
    renderAt('#/cases', realReader());
    await caseTable();
    fireEvent.click(within(main()).getByRole('link', { name: rec(2) }));
    expect(window.location.hash).toBe(`#/cases/${rec(2)}`);
    expect(screen.getByRole('heading', { level: 1, name: copy.caseDetailHeading })).toBeVisible();
    const header = await within(main()).findByLabelText(copy.caseIdentificationLabel);
    expect(header).toHaveTextContent(rec(2));
    expect(header).toHaveTextContent('DEMO-0002');
    // The Cases navigation entry stays marked as the current section.
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    expect(within(nav).getByRole('link', { name: 'Cases' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    fireEvent.click(within(main()).getByRole('link', { name: copy.caseBackToList }));
    expect(window.location.hash).toBe('#/cases');
    expect(bodyRows(await caseTable())).toHaveLength(2);
  });

  it('shows the identification header: Record_ID, Case_Reference, Batch_ID, import timestamp, row', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001')] });
    await openDetail(rec(1), realReader());
    const header = within(main()).getByLabelText(copy.caseIdentificationLabel);
    const terms = [...header.querySelectorAll('dt')].map((dt) => dt.textContent);
    const values = [...header.querySelectorAll('dd')].map((dd) => dd.textContent);
    expect(terms).toEqual([
      'Record_ID',
      'Case_Reference',
      'Batch_ID',
      'Import timestamp (UTC)',
      'Row in the Case_File',
    ]);
    expect(values).toEqual([rec(1), 'DEMO-0001', BATCH_A, T1, '2']);
  });

  it('shows "Batch unknown" for a record without a Batch_ID', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001', {}, null, null)] });
    await openDetail(rec(1), realReader());
    const values = [
      ...within(main()).getByLabelText(copy.caseIdentificationLabel).querySelectorAll('dd'),
    ].map((dd) => dd.textContent);
    expect(values[2]).toBe('Batch unknown');
    expect(values[3]).toBe('Not recorded');
  });

  it('keeps records with the same Case_Reference apart', async () => {
    const db = await fresh.open();
    await seed(db, {
      cases: [
        stored(rec(1), 'DEMO-0001', { narrative: 'Synthetic narrative one.' }),
        stored(rec(2), 'DEMO-0001', { narrative: 'Synthetic narrative two.' }, BATCH_B, T2),
      ],
    });
    const reader = realReader();
    const first = await openDetail(rec(1), reader);
    expect(sourceRow('narrative').source).toHaveTextContent('Synthetic narrative one.');
    expect(within(main()).queryByText('Synthetic narrative two.')).toBeNull();
    first.unmount();
    await openDetail(rec(2), reader);
    const header = within(main()).getByLabelText(copy.caseIdentificationLabel);
    expect(header).toHaveTextContent(rec(2));
    expect(header).toHaveTextContent(BATCH_B);
    expect(sourceRow('narrative').source).toHaveTextContent('Synthetic narrative two.');
    expect(within(main()).queryByText('Synthetic narrative one.')).toBeNull();
  });

  it('shows each source value with its stored normalized value beside it', async () => {
    const db = await fresh.open();
    const record = stored(rec(1), 'DEMO-0001', { patient_sex: 'FEMALE', patient_age: '34.50' });
    await seed(db, { cases: [record] });
    await openDetail(rec(1), realReader());
    expect(within(main()).getByRole('heading', { level: 2, name: 'Source data' })).toBeVisible();
    const columns = within(sourceTable())
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(columns).toEqual(['Field', 'Source value', 'Normalized value']);
    // The source value keeps its original form; the normalized value is shown apart.
    expect(sourceRow('patient_sex').source.textContent).toBe('FEMALE');
    expect(sourceRow('patient_sex').normalized.textContent).toBe('femaleMethod: trim-lower-case');
    expect(sourceRow('patient_age').source.textContent).toBe('34.50');
    expect(sourceRow('patient_age').normalized.textContent).toBe('34.5Method: decimal-number');
    expect(sourceRow('receipt_date').source.textContent).toBe('2026-03-04');
    expect(sourceRow('receipt_date').normalized.textContent).toBe('2026-03-04Method: iso-date-day');
    // Fields without a normalization say so instead of repeating the source value.
    expect(sourceRow('suspect_1_name').source.textContent).toBe('Zentravir');
    expect(sourceRow('suspect_1_name').normalized.textContent).toBe('No normalized value');
    expect(sourceRow('narrative').normalized.textContent).toBe('No normalized value');
    // Every stored normalization is shown next to its own field, and nowhere else.
    for (const normalization of record.normalizations) {
      expect(sourceRow(normalization.field).source.textContent).toBe(normalization.sourceText);
      expect(sourceRow(normalization.field).normalized.textContent).toBe(
        `${String(normalization.normalized)}Method: ${normalization.method}`,
      );
    }
    expect(within(main()).queryByText(copy.caseOtherNormalizationsHeading)).toBeNull();
  });

  it('keeps blank, stated-unknown, and redacted values distinguishable', async () => {
    const db = await fresh.open();
    const record = stored(rec(1), 'DEMO-0001', {
      suspect_1_dose: '',
      lab_1_unit: '   ',
      outcome: 'Not reported',
      narrative: 'Synthetic note given by Anna Berg',
    });
    // Preconditions from the real screener and mapper (not from the view).
    expect(record.source.suspects[0]?.dose.blank).toBe(true);
    expect(record.source.outcome.explicitUnknown).toBe(true);
    expect(record.source.narrative.redacted).toBe(true);
    await seed(db, { cases: [record] });
    await openDetail(rec(1), realReader());
    expect(sourceRow('suspect_1_dose').source.textContent).toBe('Blank (no value provided)');
    expect(sourceRow('lab_1_unit').source.textContent).toBe('Blank (no value provided)');
    expect(sourceRow('outcome').source.textContent).toBe('Not reportedStated as unknown');
    expect(sourceRow('outcome').normalized.textContent).toBe('No normalized value');
    expect(sourceRow('narrative').source.textContent).toBe(
      '[REDACTED]Replaced by privacy screening',
    );
    expect(document.body.textContent).not.toContain('Anna Berg');
    // A stated value that is not blank is not shown as blank.
    expect(sourceRow('suspect_1_dose_unit').source.textContent).toBe('mg');
  });

  it('lists stored normalizations that match no shown source value apart from the source data', async () => {
    const db = await fresh.open();
    const record = stored(rec(1), 'DEMO-0001');
    record.normalizations = [
      ...record.normalizations,
      { field: 'receipt_date', sourceText: '2026-01-01', normalized: '2026-01-01', method: 'm-x' },
      { field: 'not_a_column', sourceText: 'abc', normalized: 'abc', method: 'm-y' },
    ];
    await seed(db, { cases: [record] });
    await openDetail(rec(1), realReader());
    expect(sourceRow('receipt_date').normalized.textContent).toBe('2026-03-04Method: iso-date-day');
    const other = within(main()).getByRole('table', {
      name: copy.caseOtherNormalizationsCaption,
    });
    expect(bodyRows(other).map(cellTexts)).toEqual([
      ['receipt_date', '2026-01-01', '2026-01-01', 'm-x'],
      ['not_a_column', 'abc', 'abc', 'm-y'],
    ]);
  });

  it('shows each Finding with rule ID, severity, field, message, and the "Rule output" label', async () => {
    const db = await fresh.open();
    const run = validationRun(valId(1), T1, [rec(1)]);
    await seed(db, {
      cases: [stored(rec(1), 'DEMO-0001')],
      runs: [run],
      findings: [
        ruleFinding(
          'fnd_b',
          rec(1),
          run.validationRunId,
          'BLANK-DOSE',
          'Warning',
          'suspect_1_dose',
          'The dose is blank.',
        ),
        ruleFinding(
          'fnd_a',
          rec(1),
          run.validationRunId,
          'DATE-FORMAT',
          'Error',
          'receipt_date',
          'The date could not be read.',
        ),
        ruleFinding(
          'fnd_c',
          rec(1),
          null,
          'IMPORT-DUP-REFERENCE',
          'Warning',
          'case_reference',
          'The case reference repeats in this file.',
        ),
      ],
    });
    await openDetail(rec(1), realReader());
    expect(within(main()).getByRole('heading', { level: 2, name: 'Rule output' })).toBeVisible();
    const table = findingsTable();
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((c) => c.textContent),
    ).toEqual(['Rule ID', 'Severity', 'Field', 'Message', 'Provenance']);
    expect(bodyRows(table).map(cellTexts)).toEqual([
      ['DATE-FORMAT', 'Error', 'receipt_date', 'The date could not be read.', 'Rule output'],
      [
        'IMPORT-DUP-REFERENCE',
        'Warning',
        'case_reference',
        'The case reference repeats in this file.',
        'Rule output',
      ],
      ['BLANK-DOSE', 'Warning', 'suspect_1_dose', 'The dose is blank.', 'Rule output'],
    ]);
    for (const row of bodyRows(table)) {
      expect(row.querySelector('svg[data-icon]')).not.toBeNull();
    }
    const section = within(main()).getByRole('region', { name: 'Rule output' });
    expect(section).toHaveTextContent(
      `Latest validation run: ${run.validationRunId}. Reference date (Reference_Date): 2026-11-02.`,
    );
    expect(
      within(section)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Error1', 'Warning2', 'Information0']);
  });

  it('shows only import-time Findings and those of the latest run, and reports a missing run', async () => {
    const db = await fresh.open();
    const older = validationRun(valId(1), T1, [rec(1)]);
    const newer = validationRun(valId(2), T2, [rec(1)]);
    await seed(db, {
      cases: [stored(rec(1), 'DEMO-0001')],
      runs: [older, newer],
      findings: [
        ruleFinding(
          'fnd_old',
          rec(1),
          older.validationRunId,
          'RULE-OLD',
          'Error',
          'outcome',
          'old',
        ),
        ruleFinding(
          'fnd_new',
          rec(1),
          newer.validationRunId,
          'RULE-NEW',
          'Warning',
          'outcome',
          'new',
        ),
        ruleFinding('fnd_imp', rec(1), null, 'RULE-IMPORT', 'Information', 'narrative', 'import'),
        ruleFinding('fnd_lost', rec(1), valId(9), 'RULE-LOST', 'Error', 'outcome', 'lost'),
      ],
    });
    await openDetail(rec(1), realReader());
    expect(bodyRows(findingsTable()).map((row) => cellTexts(row)[0])).toEqual([
      'RULE-NEW',
      'RULE-IMPORT',
    ]);
    const section = within(main()).getByRole('region', { name: 'Rule output' });
    expect(section).toHaveTextContent(`Latest validation run: ${newer.validationRunId}.`);
    expect(section).toHaveTextContent(
      'Stored Findings of this record that refer to a validation run that is not stored: 1. They are not shown.',
    );
  });

  it('says when no Finding and no validation run is stored for the record', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001')] });
    await openDetail(rec(1), realReader());
    const section = within(main()).getByRole('region', { name: 'Rule output' });
    expect(section).toHaveTextContent(copy.caseNoValidationRun);
    expect(section).toHaveTextContent(copy.caseFindingsNone);
    expect(within(section).queryByRole('table')).toBeNull();
  });

  it('shows the AI suggestion and final medical assessment areas with the exact wording only', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001')] });
    await openDetail(rec(1), realReader());
    expect(copy.labelAiSuggestionNotAvailable).toBe(AI_TEXT);
    expect(copy.labelCaseFinalMedicalAssessmentNotAvailable).toBe(FINAL_TEXT);
    const ai = within(main()).getByRole('region', { name: AI_TEXT });
    const final = within(main()).getByRole('region', { name: FINAL_TEXT });
    expect(ai.textContent).toBe(AI_TEXT);
    expect(final.textContent).toBe(FINAL_TEXT);
    // Sections in order: Source data, Rule output, AI suggestion, final medical assessment,
    // and the Human comments section of task 13.3 (INT-5.1).
    const headings = within(main())
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual(['Source data', 'Rule output', AI_TEXT, FINAL_TEXT, 'Human comments']);
  });

  it('offers no control and states no screening or medical conclusion', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001'), stored(rec(2), 'DEMO-0001')] });
    await openDetail(rec(1), realReader());
    for (const role of ['button', 'textbox', 'combobox', 'checkbox', 'radio', 'form']) {
      expect(within(main()).queryByRole(role)).toBeNull();
    }
    const text = main().textContent ?? '';
    expect(text).not.toMatch(/duplicate|candidate|similarity|disposition|adjudicat/i);
    expect(scanText('case-detail', text)).toEqual([]);
    const links = within(main())
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(links).toEqual([copy.caseBackToList]);
  });

  it('shows "Case not found" for an unknown Record_ID without revealing storage details', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001')] });
    const missing = rec(0xdead);
    renderAt(`#/cases/${missing}`, realReader());
    expect(
      await screen.findByRole('heading', { level: 1, name: copy.caseNotFoundHeading }),
    ).toBeVisible();
    expect(within(main()).getByText(copy.caseNotFoundBody)).toBeVisible();
    expect(within(main()).getByRole('link', { name: copy.caseBackToList })).toHaveAttribute(
      'href',
      '#/cases',
    );
    const text = main().textContent ?? '';
    expect(text).not.toContain(missing);
    expect(text).not.toMatch(/IndexedDB|pnssf|undefined|Error:/);
  });

  it('treats a path that is not a Record_ID as not found without reading storage', async () => {
    // The reader cannot open storage: reaching "not found" shows it never tried.
    const real = createCaseReader({
      openDatabase: () => Promise.reject(new Error('should not open')),
    });
    renderAt('#/cases/%3Cscript%3Ealert(1)%3C%2Fscript%3E', real);
    expect(
      await screen.findByRole('heading', { level: 1, name: copy.caseNotFoundHeading }),
    ).toBeVisible();
    expect(document.querySelector('script')).toBeNull();
    expect(within(main()).queryByRole('alert')).toBeNull();
  });

  it('shows a loading state and then a safe message when the case cannot be read', async () => {
    let fail: (error: Error) => void = () => undefined;
    const reader: CaseReader = {
      listCases: () => Promise.resolve([]),
      getCase: () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    };
    renderAt(`#/cases/${rec(1)}`, reader);
    expect(within(main()).getByText(copy.caseDetailLoading)).toHaveAttribute('aria-busy', 'true');
    await act(async () => {
      await flush();
      fail(new Error('PLANTED stored narrative 5512'));
      await flush();
    });
    expect(within(main()).getByRole('alert')).toHaveTextContent(copy.caseDetailReadFailed);
    expect(document.body.textContent).not.toContain('PLANTED');
    expect(document.body.textContent).not.toContain('5512');
  });

  it('is available in a Read_Only_Tab', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001')] });
    const writer = await readOnlyWriter();
    await openDetail(rec(1), realReader(), writer);
    expect(screen.getByRole('status', { name: copy.statusBarLabel })).toHaveTextContent(
      copy.readOnlyReasonLockHeldElsewhere,
    );
    expect(sourceRow('suspect_1_name').source.textContent).toBe('Zentravir');
  });

  it('renders source text with markup characters literally and creates no element from it', async () => {
    const db = await fresh.open();
    const narrative = '<img src=x onerror=alert(1)><script>alert(2)</script> & <b>bold</b>';
    const reference = '<i>REF</i>&amp;';
    const record = stored(rec(1), reference, { narrative, event_1_term: '<u>rash</u>' });
    expect(record.source.narrative.text).toBe(narrative);
    expect(record.caseReference.text).toBe(reference);
    await seed(db, { cases: [record] });
    const reader = realReader();
    const list = renderAt('#/cases', reader);
    const [row] = bodyRows(await caseTable());
    expect(row === undefined ? '' : cellTexts(row)[1]).toBe(reference);
    list.unmount();
    await openDetail(rec(1), reader);
    expect(sourceRow('narrative').source.textContent).toBe(narrative);
    expect(sourceRow('event_1_term').source.textContent).toBe('<u>rash</u>');
    expect(sourceRow('case_reference').source.textContent).toBe(reference);
    for (const tag of ['img', 'script', 'b', 'i', 'u']) {
      expect(main().querySelector(tag)).toBeNull();
    }
  });

  it('keeps the synthetic-data banner, navigation, skip link, and one main heading', async () => {
    const db = await fresh.open();
    await seed(db, { cases: [stored(rec(1), 'DEMO-0001')] });
    for (const hash of ['#/cases', `#/cases/${rec(1)}`, `#/cases/${rec(2)}`]) {
      const view = renderAt(hash, realReader());
      await waitFor(() => expect(within(main()).queryByText(/^Reading /)).toBeNull());
      expect(screen.getByRole('region', { name: copy.bannerLabel })).toHaveTextContent(DISCLAIMER);
      expect(screen.getByRole('navigation', { name: copy.navLabel })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: copy.skipLink })).toBeInTheDocument();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('status', { name: copy.statusBarLabel })).toBeInTheDocument();
      view.unmount();
    }
  });
});
