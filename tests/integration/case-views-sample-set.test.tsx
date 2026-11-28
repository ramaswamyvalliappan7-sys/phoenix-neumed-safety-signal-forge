// Task 11.3 integration test: the Case list and Case detail over the accepted
// Duplicate_Sample_Set (public/samples, task 10.1), imported with the real ImportService and
// each import followed by its automatic ScreeningService run (fake-indexeddb, the real
// runWrite, and the stub worker that runs the real screening pipeline).
//
// Expected values come from the stored records themselves and from the documented sample
// counts (16 then 18 records; Findings 4 + 6 + 92 for file 1 and 11 for file 2); none is
// produced by the view code. Opening the views must not change any store. All data is
// invented.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../src/coordination/index.ts';
import type { StoredCase } from '../../src/core/types.ts';
import { createCaseReader, type CaseReader } from '../../src/services/case-reader.ts';
import { App } from '../../src/ui/App.tsx';
import { copy } from '../../src/ui/copy.ts';
import {
  REFERENCE_DATE,
  dumpStores,
  fakeFile,
  importHarness,
  storeRevision,
} from '../support/import.ts';
import { createManualLockManager } from '../support/lock-manager.ts';
import { screeningHarness } from '../support/screening.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SAMPLE_FILES = [
  'duplicate-sample-set-1-first-import.csv',
  'duplicate-sample-set-2-second-import.csv',
] as const;

afterEach(() => {
  window.location.hash = '';
});

function renderAt(hash: string, reader: CaseReader) {
  window.location.hash = hash;
  return render(
    <HashRouter>
      <App
        writer={createWriterCoordinator({ locks: createManualLockManager() })}
        caseReader={reader}
      />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole('row').slice(1);
}

function cells(row: HTMLElement): string[] {
  return [...row.children].map((cell) => cell.textContent ?? '');
}

async function listRows(reader: CaseReader): Promise<string[][]> {
  const view = renderAt('#/cases', reader);
  const table = await within(main()).findByRole('table', { name: copy.casesTableCaption });
  const rows = bodyRows(table).map(cells);
  view.unmount();
  return rows;
}

async function importAndScreen(
  imports: ReturnType<typeof importHarness>,
  screening: ReturnType<typeof screeningHarness>,
  name: string,
) {
  const bytes = new Uint8Array(readFileSync(path.join(root, 'public/samples', name)));
  const imported = await imports.service.importCaseFile({
    file: fakeFile(name, bytes),
    referenceDate: REFERENCE_DATE,
  });
  if (imported.kind !== 'committed') throw new Error(`import of ${name}: ${imported.kind}`);
  const screened = await screening.service.screenAfterImport(imported);
  if (screened.kind !== 'committed') throw new Error(`screening after ${name} not committed`);
  return imported;
}

/** The expected display text of a stored Source_Data value (independent of the view code). */
function shown(c: StoredCase['caseReference']): string {
  if (c.blank) return 'Blank (no value provided)';
  if (c.redacted) return `${c.text}Replaced by privacy screening`;
  if (c.explicitUnknown) return `${c.text}Stated as unknown`;
  return c.text;
}

describe('Case list and Case detail over the Duplicate_Sample_Set', () => {
  it(
    'lists 16 then 18 distinct records and opens each by Record_ID without changing storage',
    async () => {
      const db = await fresh.open();
      const reader = createCaseReader({ openDatabase: () => Promise.resolve(db) });
      const imports = importHarness(db);
      const screening = screeningHarness(db);

      // File 1: 16 distinct stored records.
      const first = await importAndScreen(imports, screening, SAMPLE_FILES[0]);
      const afterFirst = await listRows(reader);
      expect(afterFirst).toHaveLength(16);
      expect(new Set(afterFirst.map((row) => row[0])).size).toBe(16);
      expect(afterFirst.every((row) => row[4] === first.batchId)).toBe(true);

      // File 2: 18 distinct stored records across two Import_Batches.
      const second = await importAndScreen(imports, screening, SAMPLE_FILES[1]);
      const rows = await listRows(reader);
      expect(rows).toHaveLength(18);
      const cases = await db.getAll('cases');
      expect(new Set(rows.map((row) => row[0]))).toEqual(new Set(cases.map((c) => c.recordId)));
      expect(rows.filter((row) => row[4] === first.batchId)).toHaveLength(16);
      expect(rows.filter((row) => row[4] === second.batchId)).toHaveLength(2);

      // Repeated Case_References stay separate rows with their own Record_IDs.
      const byReference = new Map<string, string[]>();
      for (const row of rows) {
        const [recordId = '', reference = ''] = row;
        byReference.set(reference, [...(byReference.get(reference) ?? []), recordId]);
      }
      const repeated = [...byReference.values()].filter((ids) => ids.length > 1);
      expect(repeated.length).toBeGreaterThan(0);
      for (const ids of repeated) expect(new Set(ids).size).toBe(ids.length);

      const before = JSON.stringify(await dumpStores(db));
      const revision = await storeRevision(db);
      const allFindings = await db.getAll('findings');
      let shownFindings = 0;

      for (const c of cases) {
        const view = renderAt(`#/cases/${c.recordId}`, reader);
        const header = await within(main()).findByLabelText(copy.caseIdentificationLabel);
        const values = [...header.querySelectorAll('dd')].map((dd) => dd.textContent);
        expect(values).toEqual([
          c.recordId,
          shown(c.caseReference),
          c.batchId,
          c.importedAt,
          String(c.rowNumber),
        ]);

        // Each stored normalization sits beside its own source value.
        const source = within(main()).getByRole('table', { name: copy.caseSourceCaption });
        for (const n of c.normalizations) {
          const row = within(source).getByRole('rowheader', { name: n.field }).closest('tr');
          const [sourceCell, normalizedCell] = row === null ? [] : [...row.querySelectorAll('td')];
          expect(sourceCell?.textContent?.startsWith(n.sourceText)).toBe(true);
          expect(normalizedCell?.textContent).toBe(`${String(n.normalized)}Method: ${n.method}`);
        }
        expect(within(main()).queryByText(copy.caseOtherNormalizationsHeading)).toBeNull();

        // The record shows exactly its own stored Findings (one validation run per import).
        const own = allFindings.filter((f) => f.recordId === c.recordId);
        const expected = own.map((f) => `${f.ruleId}|${f.severity}|${f.field}|${f.message}`).sort();
        const table = within(main()).queryByRole('table', { name: /Findings of this record/ });
        const displayed =
          table === null
            ? []
            : bodyRows(table)
                .map(cells)
                .map((r) => `${r[0]}|${r[1]}|${r[2]}|${r[3]}`)
                .sort();
        expect(displayed).toEqual(expected);
        if (table !== null) {
          for (const row of bodyRows(table)) expect(cells(row)[4]).toBe('Rule output');
        }
        shownFindings += displayed.length;
        view.unmount();
      }

      // Documented Findings of the two imports: 4 + 6 + 92 and 11.
      expect(shownFindings).toBe(4 + 6 + 92 + 11);
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
      expect(await storeRevision(db)).toBe(revision);
    },
    TIMEOUT_MS,
  );
});
