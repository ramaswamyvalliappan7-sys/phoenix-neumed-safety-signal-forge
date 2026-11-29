// Component tests for the case list search, filters, and sorting (task 13.1; design 12.4,
// 12.6; INT-4.2 to INT-4.8, INT-9.4 to INT-9.6). The real CaseReader runs over
// fake-indexeddb with invented records built by the real screener, mapper, and intake
// normalizer. Expected rows are worked out by hand from the seeded records below.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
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

const T1: IsoUtc = '2026-11-02T14:05:09.123Z';
const T2: IsoUtc = '2026-11-03T08:00:00.000Z';
const BATCH_A: BatchId = batchId(0xa1);
const BATCH_B: BatchId = batchId(0xb2);

function rec(n: number): RecordId {
  return `rec_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

function stored(
  recordId: RecordId,
  reference: string,
  overrides: Readonly<Record<string, string>>,
  batch: BatchId | null,
  importedAt: IsoUtc | null,
  rowNumber: number,
): StoredCase {
  const base: StoredCase = {
    ...storedCase({ ...overrides, case_reference: reference }),
    recordId,
    rowNumber,
  };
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
): Finding {
  return { ...finding(id, recordId, run, ruleId), severity, field: 'outcome', message: 'm' };
}

const RUN_1 = validationRun(valId(1), T1, [rec(1), rec(2)]);
const RUN_2 = validationRun(valId(2), T2, [rec(2)]);

/**
 * Four invented records:
 * - rec 1: DEMO-0001, batch A, T1, row 2; Error DATE-FORMAT (run 1), Warning
 *   IMPORT-DUP-REFERENCE (import).
 * - rec 2: DEMO-0002, batch A, T1, row 3; product Tralimode, event Headache; Information
 *   DATE-PARTIAL (run 2, its latest run); an Error RULE-OLD of the older run 1 is not shown.
 * - rec 3: DEMO-0001 again, batch B, T2, row 2; narrative redacted by the privacy screener;
 *   Warning IMPORT-DUP-REFERENCE (import).
 * - rec 4: XYZ-0004, no batch, no import time, row 2; no Findings.
 */
const CASES: readonly StoredCase[] = [
  stored(rec(3), 'DEMO-0001', { narrative: 'Synthetic note given by Anna Berg' }, BATCH_B, T2, 2),
  stored(rec(4), 'XYZ-0004', {}, null, null, 2),
  stored(
    rec(2),
    'DEMO-0002',
    {
      suspect_1_name: 'Tralimode',
      event_1_term: 'Headache',
      narrative: 'Synthetic headache note after tralimode.',
    },
    BATCH_A,
    T1,
    3,
  ),
  stored(rec(1), 'DEMO-0001', {}, BATCH_A, T1, 2),
];

const FINDINGS: readonly Finding[] = [
  ruleFinding('fnd_1', rec(1), RUN_1.validationRunId, 'DATE-FORMAT', 'Error'),
  ruleFinding('fnd_2', rec(1), null, 'IMPORT-DUP-REFERENCE', 'Warning'),
  ruleFinding('fnd_3', rec(2), RUN_2.validationRunId, 'DATE-PARTIAL', 'Information'),
  ruleFinding('fnd_4', rec(2), RUN_1.validationRunId, 'RULE-OLD', 'Error'),
  ruleFinding('fnd_5', rec(3), null, 'IMPORT-DUP-REFERENCE', 'Warning'),
];

async function seedAll(db: PnssfDatabase, cases: readonly StoredCase[] = CASES): Promise<void> {
  await commit(db, ['cases', 'validationRuns', 'findings'], async (tx) => {
    for (const c of cases) await tx.objectStore('cases').add(c);
    for (const r of [RUN_1, RUN_2]) await tx.objectStore('validationRuns').add(r);
    for (const f of FINDINGS) await tx.objectStore('findings').add(f);
  });
}

function realReader(): CaseReader {
  return createCaseReader({ openDatabase: () => fresh.open() });
}

function idleWriter(): WriterStatusSource {
  return createWriterCoordinator({ locks: createManualLockManager() });
}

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

function renderList(writer: WriterStatusSource = idleWriter()) {
  window.location.hash = '#/cases';
  return render(
    <HashRouter>
      <App writer={writer} caseReader={realReader()} />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

async function loaded(): Promise<void> {
  await within(main()).findByRole('table', { name: copy.casesTableCaption });
}

function table(): HTMLElement | null {
  return within(main()).queryByRole('table', { name: copy.casesTableCaption });
}

/** Record_IDs of the shown rows, in display order ([] when no table is shown). */
function shownIds(): string[] {
  const t = table();
  if (t === null) return [];
  return within(t)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.children[0]?.textContent ?? '');
}

function controls() {
  const region = within(main()).getByRole('search', { name: copy.casesControlsLabel });
  const inside = within(region);
  return {
    region,
    search: inside.getByRole('searchbox', { name: copy.casesSearchLabel }),
    severity: inside.getByRole('combobox', { name: copy.casesSeverityLabel }),
    rule: inside.getByRole('combobox', { name: copy.casesRuleLabel }),
    sortColumn: inside.getByRole('combobox', { name: copy.casesSortColumnLabel }),
    sortDirection: inside.getByRole('combobox', { name: copy.casesSortDirectionLabel }),
    clear: inside.getByRole('button', { name: copy.casesClearFilters }),
  };
}

function type(text: string) {
  fireEvent.change(controls().search, { target: { value: text } });
}

function choose(select: HTMLElement, value: string) {
  fireEvent.change(select, { target: { value } });
}

function optionTexts(select: HTMLElement): string[] {
  return within(select)
    .getAllByRole('option')
    .map((o) => o.textContent ?? '');
}

function status(): HTMLElement {
  return screen.getByRole('status', { name: copy.statusBarLabel });
}

const ALL_DEFAULT = [rec(1), rec(2), rec(3), rec(4)];

afterEach(() => {
  window.location.hash = '';
});

describe('Case list search, filters, and sorting', () => {
  it('offers labelled search, filter, sort, and "Clear filters" controls', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    const c = controls();
    expect(c.search).toHaveAttribute('type', 'search');
    expect(c.search).toHaveAccessibleDescription(copy.casesSearchHint);
    expect(c.severity).toHaveAccessibleDescription(copy.casesSeverityHint);
    expect(c.rule).toHaveAccessibleDescription(copy.casesRuleHint);
    expect(c.sortColumn).toHaveAccessibleDescription(copy.casesSortHint);
    expect(optionTexts(c.severity)).toEqual([
      'Any severity (no filter)',
      'Error',
      'Warning',
      'Information',
    ]);
    // Only rule identifiers of the shown Findings: RULE-OLD (older run) is not offered.
    expect(optionTexts(c.rule)).toEqual([
      'Any rule (no filter)',
      'DATE-FORMAT',
      'DATE-PARTIAL',
      'IMPORT-DUP-REFERENCE',
    ]);
    expect(optionTexts(c.sortColumn)).toEqual([
      'Record_ID',
      'Case_Reference',
      'Findings (Error count, then Warning, then Information)',
      'Import date (UTC)',
      'Batch_ID',
    ]);
    expect(optionTexts(c.sortDirection)).toEqual(['Ascending', 'Descending']);
    expect(c.search).toHaveValue('');
    expect(c.severity).toHaveValue('');
    expect(c.rule).toHaveValue('');
    expect(c.sortColumn).toHaveValue('importDate');
    expect(c.sortDirection).toHaveValue('ascending');
    // Default: every stored case in the default order; counts shown as text.
    expect(shownIds()).toEqual(ALL_DEFAULT);
    expect(within(main()).getByText('Stored records: 4.')).toBeInTheDocument();
    expect(within(main()).getByText('Cases shown: 4 of 4.')).toBeInTheDocument();
    expect(within(main()).getByText(copy.casesFilterNote)).toBeInTheDocument();
  });

  it('searches Record_ID, Case_Reference, and displayed source data, ignoring letter case', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    // Case_Reference, in another letter case: both records that share it, as two rows.
    type('demo-0001');
    expect(shownIds()).toEqual([rec(1), rec(3)]);
    // Record_ID, upper case.
    type(rec(3).toUpperCase());
    expect(shownIds()).toEqual([rec(3)]);
    type('000000000004');
    expect(shownIds()).toEqual([rec(4)]);
    // Source data: product and event term; matching several fields gives one row.
    type('TRALIMODE');
    expect(shownIds()).toEqual([rec(2)]);
    type('headache');
    expect(shownIds()).toEqual([rec(2)]);
    type('Zentravir');
    expect(shownIds()).toEqual([rec(1), rec(3), rec(4)]);
    // Spaces at both ends are ignored; spaces only mean no search.
    type('  headache  ');
    expect(shownIds()).toEqual([rec(2)]);
    type('   ');
    expect(shownIds()).toEqual(ALL_DEFAULT);
    // Labels added by the view ("Stated as unknown", "Blank (no value provided)") are not
    // Source_Data and find nothing.
    type('Stated as unknown');
    expect(shownIds()).toEqual([]);
    type('Blank (no value provided)');
    expect(shownIds()).toEqual([]);
  });

  it('never finds text replaced by privacy screening; the placeholder is searchable', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    type('Anna Berg');
    expect(shownIds()).toEqual([]);
    expect(document.body.textContent).not.toContain('Anna Berg');
    type('[redacted]');
    expect(shownIds()).toEqual([rec(3)]);
  });

  it('filters by severity using the shown Findings only', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    const c = controls();
    choose(c.severity, 'Error');
    // rec 2 has an Error only in an older validation run, which is not shown.
    expect(shownIds()).toEqual([rec(1)]);
    choose(c.severity, 'Warning');
    expect(shownIds()).toEqual([rec(1), rec(3)]);
    choose(c.severity, 'Information');
    expect(shownIds()).toEqual([rec(2)]);
    choose(c.severity, '');
    // No filter: cases without Findings (rec 4) are shown.
    expect(shownIds()).toEqual(ALL_DEFAULT);
  });

  it('filters by rule identifier and combines search and filters with AND', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    const c = controls();
    choose(c.rule, 'IMPORT-DUP-REFERENCE');
    expect(shownIds()).toEqual([rec(1), rec(3)]);
    choose(c.rule, 'DATE-PARTIAL');
    expect(shownIds()).toEqual([rec(2)]);
    // Severity and rule are checked separately: rec 1 has an Error (DATE-FORMAT) and an
    // IMPORT-DUP-REFERENCE Finding (a Warning), so it meets both conditions.
    choose(c.rule, 'IMPORT-DUP-REFERENCE');
    choose(c.severity, 'Error');
    expect(shownIds()).toEqual([rec(1)]);
    choose(c.severity, 'Warning');
    type('DEMO-0001');
    expect(shownIds()).toEqual([rec(1), rec(3)]);
    type('xyz');
    expect(shownIds()).toEqual([]);
  });

  it('sorts by each column in both directions with missing values last and fixed ties', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    const c = controls();
    const header = (name: string) => within(table() ?? main()).getByRole('columnheader', { name });
    expect(header('Import date (UTC)')).toHaveAttribute('aria-sort', 'ascending');
    expect(header('Record_ID')).not.toHaveAttribute('aria-sort');

    choose(c.sortDirection, 'descending');
    expect(shownIds()).toEqual([rec(3), rec(2), rec(1), rec(4)]);
    expect(header('Import date (UTC)')).toHaveAttribute('aria-sort', 'descending');

    choose(c.sortColumn, 'recordId');
    expect(shownIds()).toEqual([rec(4), rec(3), rec(2), rec(1)]);
    expect(header('Record_ID')).toHaveAttribute('aria-sort', 'descending');
    expect(header('Import date (UTC)')).not.toHaveAttribute('aria-sort');
    choose(c.sortDirection, 'ascending');
    expect(shownIds()).toEqual([rec(1), rec(2), rec(3), rec(4)]);

    // Equal Case_References keep the default order (import time) in both directions.
    choose(c.sortColumn, 'caseReference');
    expect(shownIds()).toEqual([rec(1), rec(3), rec(2), rec(4)]);
    choose(c.sortDirection, 'descending');
    expect(shownIds()).toEqual([rec(4), rec(2), rec(1), rec(3)]);

    // Findings: Error count, then Warning, then Information, compared as numbers.
    choose(c.sortColumn, 'findings');
    expect(shownIds()).toEqual([rec(1), rec(3), rec(2), rec(4)]);
    expect(header('Findings by severity (rule output)')).toHaveAttribute('aria-sort', 'descending');
    choose(c.sortDirection, 'ascending');
    expect(shownIds()).toEqual([rec(4), rec(2), rec(3), rec(1)]);

    // Batch_ID: "Batch unknown" last in both directions.
    choose(c.sortColumn, 'batchId');
    expect(shownIds()).toEqual([rec(1), rec(2), rec(3), rec(4)]);
    choose(c.sortDirection, 'descending');
    expect(shownIds()).toEqual([rec(3), rec(1), rec(2), rec(4)]);

    // Import date ascending: records without an import time last.
    choose(c.sortColumn, 'importDate');
    choose(c.sortDirection, 'ascending');
    expect(shownIds()).toEqual(ALL_DEFAULT);
  });

  it('sorts only the shown cases and keeps the filters', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    const c = controls();
    type('demo');
    choose(c.sortColumn, 'recordId');
    choose(c.sortDirection, 'descending');
    expect(shownIds()).toEqual([rec(3), rec(2), rec(1)]);
    expect(c.search).toHaveValue('demo');
  });

  it('shows the "no cases match" message, then all cases again after "Clear filters"', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    const c = controls();
    choose(c.sortDirection, 'descending');
    choose(c.severity, 'Information');
    choose(c.rule, 'IMPORT-DUP-REFERENCE');
    type('nothing like this');
    expect(table()).toBeNull();
    const message = fillCount(copy.casesNoMatch, 4);
    expect(within(main()).getByText(message)).toBeVisible();
    expect(message).toBe(
      'No cases match the current search and filters. The stored cases are unchanged. Select "Clear filters" to show all 4 stored cases.',
    );
    // Not the empty-store invitation: cases exist.
    expect(within(main()).queryByText(copy.casesEmpty)).toBeNull();
    expect(within(main()).getByText('Stored records: 4.')).toBeInTheDocument();
    expect(within(main()).getByText('Cases shown: 0 of 4.')).toBeInTheDocument();
    expect(status()).toHaveTextContent(message);

    fireEvent.click(controls().clear);
    expect(c.search).toHaveValue('');
    expect(c.severity).toHaveValue('');
    expect(c.rule).toHaveValue('');
    // The sort settings are kept; every stored case is shown again.
    expect(c.sortDirection).toHaveValue('descending');
    expect(shownIds()).toEqual([rec(3), rec(2), rec(1), rec(4)]);
    expect(within(main()).queryByText(message)).toBeNull();
    expect(document.activeElement).toBe(c.search);
    expect(status()).toHaveTextContent('Cases shown: 4 of 4.');
  });

  it('announces the number of shown cases in the status bar', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    type('headache');
    await waitFor(() => expect(status()).toHaveTextContent('Cases shown: 1 of 4.'));
    choose(controls().severity, 'Warning');
    await waitFor(() => expect(status()).toHaveTextContent(fillCount(copy.casesNoMatch, 4)));
  });

  it('shows the import invitation and no controls when no case is stored', async () => {
    renderList();
    expect(await within(main()).findByText(copy.casesEmpty)).toBeVisible();
    expect(within(main()).getByRole('link', { name: copy.casesEmptyLink })).toHaveAttribute(
      'href',
      '#/import',
    );
    expect(within(main()).queryByRole('search')).toBeNull();
    expect(within(main()).queryByText(/No cases match/)).toBeNull();
  });

  it('links each filtered row to its own case detail', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    type('demo-0001');
    const links = within(table() ?? main()).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      `#/cases/${rec(1)}`,
      `#/cases/${rec(3)}`,
    ]);
    const second = links[1];
    if (second === undefined) throw new Error('no link');
    fireEvent.click(second);
    expect(window.location.hash).toBe(`#/cases/${rec(3)}`);
    const header = await within(main()).findByLabelText(copy.caseIdentificationLabel);
    expect(header).toHaveTextContent(rec(3));
    expect(header).toHaveTextContent(BATCH_B);
  });

  it('works in a Read_Only_Tab and changes no stored data and no Store_Revision', async () => {
    const db = await fresh.open();
    await seedAll(db);
    const before = JSON.stringify(await dumpStores(db));
    const revision = await storeRevision(db);
    const view = renderList(await readOnlyWriter());
    await loaded();
    expect(status()).toHaveTextContent(copy.readOnlyStatus);
    const c = controls();
    type('demo');
    choose(c.severity, 'Warning');
    choose(c.rule, 'IMPORT-DUP-REFERENCE');
    choose(c.sortColumn, 'batchId');
    choose(c.sortDirection, 'descending');
    expect(shownIds()).toEqual([rec(3), rec(1)]);
    fireEvent.click(c.clear);
    expect(shownIds()).toEqual([rec(3), rec(1), rec(2), rec(4)]);
    view.unmount();
    await flush();
    expect(JSON.stringify(await dumpStores(db))).toBe(before);
    expect(await storeRevision(db)).toBe(revision);
    expect(await db.count('operations')).toBe(0);
  });

  it('keeps every control keyboard-reachable in reading order before the table', async () => {
    await seedAll(await fresh.open());
    renderList();
    await loaded();
    const c = controls();
    const order = [c.search, c.severity, c.rule, c.clear, c.sortColumn, c.sortDirection];
    for (const element of order) {
      expect(element).not.toHaveAttribute('tabindex', '-1');
      expect(element).not.toBeDisabled();
      element.focus();
      expect(document.activeElement).toBe(element);
    }
    for (let i = 1; i < order.length; i += 1) {
      const previous = order[i - 1];
      const current = order[i];
      if (previous === undefined || current === undefined) continue;
      expect(previous.compareDocumentPosition(current) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
    const region = within(main()).getByRole('region', { name: copy.casesTableCaption });
    expect(c.sortDirection.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(c.clear).toHaveAttribute('type', 'button');
    for (const element of order) expect(element.className).toContain('min-h-11');
  });

  it('keeps long and markup-like values as wrapped literal text inside the scroll container', async () => {
    const db = await fresh.open();
    const longReference = `LONG-${'X'.repeat(180)}`;
    const markup = '<i>REF</i>&amp;';
    await seedAll(db, [
      stored(rec(1), longReference, {}, BATCH_A, T1, 2),
      stored(rec(2), markup, { event_1_term: '<u>rash</u>' }, BATCH_A, T1, 3),
    ]);
    renderList();
    await loaded();
    type('<u>');
    expect(shownIds()).toEqual([rec(2)]);
    type('<i>');
    expect(shownIds()).toEqual([rec(2)]);
    const rowCell = within(table() ?? main()).getByText(markup);
    expect(rowCell.textContent).toBe(markup);
    for (const tag of ['i', 'u', 'script', 'img']) expect(main().querySelector(tag)).toBeNull();
    type('x'.repeat(20));
    expect(shownIds()).toEqual([rec(1)]);
    const cell = within(table() ?? main()).getByText(longReference);
    expect(cell.className).toContain('[overflow-wrap:anywhere]');
    const container = within(main()).getByRole('region', { name: copy.casesTableCaption });
    expect(container.className).toContain('overflow-x-auto');
    expect(container).toHaveAttribute('tabindex', '0');
    // The search box cannot be wider than its container on narrow screens.
    expect(controls().search.className).toContain('max-w-full');
  });
});

function fillCount(template: string, count: number): string {
  return template.replace('{count}', String(count));
}
