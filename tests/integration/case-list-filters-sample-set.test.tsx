// Task 13.1 integration test: case list search, filters, and sorting over the accepted
// Duplicate_Sample_Set (public/samples), imported with the real ImportService, each import
// followed by its automatic screening run (fake-indexeddb, real runWrite, stub worker running
// the real screening pipeline).
//
// Expected rows are positions [file, row] read from the two sample CSV files and the
// documented import Findings (README "Expected import Findings"; the only Error Findings are
// on file 1 row 10; Warnings: IMPORT-DUP-REFERENCE on rows 2, 3, 13, 14 and BLANK-ONSET and
// BLANK-NARRATIVE on row 10; file 2 has Information Findings only). Using the list must not
// change any store, the screening results, or the Decision_History. All data is invented.
import 'fake-indexeddb/auto';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../src/coordination/index.ts';
import type { RecordId } from '../../src/core/types.ts';
import { createCaseReader } from '../../src/services/case-reader.ts';
import { App } from '../../src/ui/App.tsx';
import { copy } from '../../src/ui/copy.ts';
import { dumpStores, storeRevision } from '../support/import.ts';
import { createManualLockManager } from '../support/lock-manager.ts';
import { importSampleSet, type Position } from '../support/sample-set.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;

afterEach(() => {
  window.location.hash = '';
});

function main(): HTMLElement {
  return screen.getByRole('main');
}

function shownIds(): string[] {
  const table = within(main()).queryByRole('table', { name: copy.casesTableCaption });
  if (table === null) return [];
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.children[0]?.textContent ?? '');
}

function control(role: 'searchbox' | 'combobox' | 'button', name: string): HTMLElement {
  const region = within(main()).getByRole('search', { name: copy.casesControlsLabel });
  return within(region).getByRole(role, { name });
}

function set(role: 'searchbox' | 'combobox', name: string, value: string) {
  fireEvent.change(control(role, name), { target: { value } });
}

/** Positions of file 1 rows 2..17 and file 2 rows 2..3, in default (import) order. */
const DEFAULT_ORDER: Position[] = [
  ...Array.from({ length: 16 }, (_, i): Position => [1, i + 2]),
  [2, 2],
  [2, 3],
];

describe('Case list search, filters, and sorting over the Duplicate_Sample_Set', () => {
  it(
    'finds the documented records, sorts them, and shows all 18 again after "Clear filters"',
    async () => {
      const db = await fresh.open();
      const set_ = await importSampleSet(db);
      const ids = (positions: readonly Position[]): RecordId[] => positions.map(set_.idOf);
      const [first, second] = set_.imports;
      // Preconditions from storage: 16 + 18 records, the second batch imported later.
      const cases = await db.getAll('cases');
      expect(cases).toHaveLength(18);
      expect(cases.filter((c) => c.batchId === first.batchId)).toHaveLength(16);
      expect(cases.filter((c) => c.batchId === second.batchId)).toHaveLength(2);
      const time = (batch: string | null) =>
        cases.find((c) => c.batchId === batch)?.importedAt ?? '';
      expect(time(second.batchId) > time(first.batchId)).toBe(true);
      const before = JSON.stringify(await dumpStores(db));
      const revision = await storeRevision(db);
      const runsBefore = await db.count('screeningRuns');
      const decisionsBefore = await db.count('decisionEntries');

      window.location.hash = '#/cases';
      const view = render(
        <HashRouter>
          <App
            writer={createWriterCoordinator({ locks: createManualLockManager() })}
            caseReader={createCaseReader({ openDatabase: () => Promise.resolve(db) })}
          />
        </HashRouter>,
      );
      await within(main()).findByRole('table', { name: copy.casesTableCaption });
      expect(shownIds()).toEqual(ids(DEFAULT_ORDER));

      // Known Case_Reference (two records share it), in any letter case.
      for (const text of ['DSS-0011', 'dss-0011', 'Dss-0011']) {
        set('searchbox', copy.casesSearchLabel, text);
        expect(shownIds()).toEqual(
          ids([
            [1, 13],
            [1, 14],
          ]),
        );
      }
      // Known product (Zentravir; "zentravire" in file 2 contains it) and event term.
      set('searchbox', copy.casesSearchLabel, 'ZENTRAVIR');
      expect(shownIds()).toEqual(
        ids([
          [1, 4],
          [2, 2],
        ]),
      );
      set('searchbox', copy.casesSearchLabel, 'muscle cramp');
      expect(shownIds()).toEqual(
        ids([
          [1, 15],
          [2, 3],
        ]),
      );
      set('searchbox', copy.casesSearchLabel, '');

      // Severity filter.
      set('combobox', copy.casesSeverityLabel, 'Error');
      expect(shownIds()).toEqual(ids([[1, 10]]));
      set('combobox', copy.casesSeverityLabel, 'Warning');
      expect(shownIds()).toEqual(
        ids([
          [1, 2],
          [1, 3],
          [1, 10],
          [1, 13],
          [1, 14],
        ]),
      );
      set('combobox', copy.casesSeverityLabel, '');

      // Rule-identifier filter.
      set('combobox', copy.casesRuleLabel, 'IMPORT-DUP-REFERENCE');
      expect(shownIds()).toEqual(
        ids([
          [1, 2],
          [1, 3],
          [1, 13],
          [1, 14],
        ]),
      );
      set('combobox', copy.casesRuleLabel, 'BLANK-ONSET');
      expect(shownIds()).toEqual(ids([[1, 10]]));

      // Combined: Warning AND IMPORT-DUP-REFERENCE AND search "dss-0001".
      set('combobox', copy.casesRuleLabel, 'IMPORT-DUP-REFERENCE');
      set('combobox', copy.casesSeverityLabel, 'Warning');
      set('searchbox', copy.casesSearchLabel, 'dss-0001');
      expect(shownIds()).toEqual(
        ids([
          [1, 2],
          [1, 3],
        ]),
      );
      // Error AND IMPORT-DUP-REFERENCE: no record has both, so none is shown.
      set('searchbox', copy.casesSearchLabel, '');
      set('combobox', copy.casesSeverityLabel, 'Error');
      expect(shownIds()).toEqual([]);
      expect(
        within(main()).getByText(/^No cases match the current search and filters\./),
      ).toBeVisible();
      fireEvent.click(control('button', copy.casesClearFilters));
      expect(shownIds()).toHaveLength(18);

      // Sorting: Case_Reference ascending and descending (ties in import order).
      set('combobox', copy.casesSortColumnLabel, 'caseReference');
      const ascending = shownIds();
      expect(ascending.slice(0, 2)).toEqual(
        ids([
          [1, 2],
          [1, 3],
        ]),
      );
      expect(ascending.slice(-2)).toEqual(
        ids([
          [2, 2],
          [2, 3],
        ]),
      );
      set('combobox', copy.casesSortDirectionLabel, 'descending');
      const descending = shownIds();
      expect(descending.slice(0, 3)).toEqual(
        ids([
          [2, 3],
          [2, 2],
          [1, 17],
        ]),
      );
      expect(descending.slice(-2)).toEqual(
        ids([
          [1, 2],
          [1, 3],
        ]),
      );
      // Import date descending: newest import first, rows in reverse order.
      set('combobox', copy.casesSortColumnLabel, 'importDate');
      expect(shownIds()).toEqual(ids([...DEFAULT_ORDER].reverse()));
      set('combobox', copy.casesSortDirectionLabel, 'ascending');
      expect(shownIds()).toEqual(ids(DEFAULT_ORDER));

      // Clear filters: all 18 records.
      set('searchbox', copy.casesSearchLabel, 'tralimode');
      expect(shownIds()).toEqual(
        ids([
          [1, 2],
          [1, 3],
        ]),
      );
      fireEvent.click(control('button', copy.casesClearFilters));
      expect(shownIds()).toEqual(ids(DEFAULT_ORDER));
      expect(new Set(shownIds()).size).toBe(18);

      view.unmount();
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
      expect(await storeRevision(db)).toBe(revision);
      expect(await db.count('screeningRuns')).toBe(runsBefore);
      expect(await db.count('decisionEntries')).toBe(decisionsBefore);
    },
    TIMEOUT_MS,
  );
});
