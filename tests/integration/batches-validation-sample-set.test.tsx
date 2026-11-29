// Task 13.2 integration test: the Batches page and the Validation page over the accepted
// Duplicate_Sample_Set (public/samples, task 10.1), imported with the real ImportService and
// each import followed by its automatic ScreeningService run (fake-indexeddb, the real
// runWrite, and the stub worker that runs the real screening pipeline). Validation runs use
// the real ValidationService through the page, with the documented Reference_Date
// 2026-11-02 and the bundled Severity_Configuration.
//
// Expected values are literals from public/samples/README.md and the accepted sample-set
// tests (16 then 18 records; 120 + 33 = 153 compared pairs; nine listed pairs; 113 Findings
// shown on the Case list), or come from the stored records themselves. All data is invented.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator, type WriterCoordinator } from '../../src/coordination/index.ts';
import type { Finding, ValidationRun } from '../../src/core/types.ts';
import { createBatchReader } from '../../src/services/batch-reader.ts';
import { createCaseReader } from '../../src/services/case-reader.ts';
import { createValidationRunReader } from '../../src/services/validation-run-reader.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { App } from '../../src/ui/App.tsx';
import { copy } from '../../src/ui/copy.ts';
import { REFERENCE_DATE, dumpStores } from '../support/import.ts';
import { createManualLockManager, flush } from '../support/lock-manager.ts';
import { GOLDEN_LISTED, SAMPLE_FILES, importSampleSet } from '../support/sample-set.ts';
import { withFreshIndexedDb } from '../support/storage.ts';
import { scientificLines, validationHarness } from '../support/validation.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };

afterEach(() => {
  window.location.hash = '';
});

async function coordinator(granted: boolean): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(granted ? WRITER_LOCK : null);
    await flush();
  });
  return writer;
}

function renderApp(db: PnssfDatabase, writer: WriterCoordinator, hash: string) {
  const openDatabase = () => Promise.resolve(db);
  const validation = validationHarness(db);
  window.location.hash = hash;
  return render(
    <HashRouter>
      <App
        writer={writer}
        caseReader={createCaseReader({ openDatabase })}
        batchReader={createBatchReader({ openDatabase })}
        validationRunReader={createValidationRunReader({ openDatabase })}
        validateAllCases={(request) => validation.service.validateAllCases(request)}
      />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

function bodyRows(table: HTMLElement): string[][] {
  return [...table.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''),
  );
}

describe('Batches and Validation pages over the Duplicate_Sample_Set', () => {
  it(
    'lists both batches, runs validation twice on all 18 cases, keeps every run, and changes nothing else',
    async () => {
      const db = await fresh.open();
      const set = await importSampleSet(db);
      const [i1, i2] = set.imports;
      const [r1, r2] = set.runs;
      // Accepted screening baseline: 120 + 33 = 153 pairs; nine golden listed pairs.
      expect(r1.pairsCompared + r2.pairsCompared).toBe(153);
      expect(r1.candidateCount).toBe(GOLDEN_LISTED.filter((g) => g.run === 1).length);
      expect(r2.candidateCount).toBe(GOLDEN_LISTED.filter((g) => g.run === 2).length);
      expect(r1.candidateCount + r2.candidateCount).toBe(9);
      expect([i1.recordIds.length, i2.recordIds.length]).toEqual([16, 2]);
      const before = await dumpStores(db);

      const writer = await coordinator(true);
      renderApp(db, writer, '#/batches');
      const batches = await within(main()).findByRole('table', {
        name: copy.batchesTableCaption,
      });
      expect(bodyRows(batches)).toEqual([
        [i1.batchId, i1.report.createdAt, SAMPLE_FILES[0], '16'],
        [i2.batchId, i2.report.createdAt, SAMPLE_FILES[1], '2'],
      ]);
      expect(main()).toHaveTextContent('Stored Import_Batches: 2. Stored records: 18.');

      // Validation page: rule catalogue and the two import-time runs.
      fireEvent.click(screen.getByRole('link', { name: copy.navValidation }));
      await within(main()).findByText('Ready to validate. Stored cases: 18.');
      expect(
        bodyRows(within(main()).getByRole('table', { name: copy.validationRunsCaption })).map(
          (row) => row.slice(0, 5),
        ),
      ).toEqual(
        (before.validationRuns as ValidationRun[]).map((run) => [
          run.validationRunId,
          run.createdAt,
          REFERENCE_DATE,
          run.severityConfigurationId,
          String(run.recordIds.length),
        ]),
      );
      const input = within(main()).getByRole('textbox', { name: copy.importReferenceDateLabel });

      // An impossible date is refused and stores nothing.
      fireEvent.change(input, { target: { value: '2026-02-30' } });
      fireEvent.click(within(main()).getByRole('button', { name: copy.validationRunButton }));
      expect(within(main()).getByText(copy.validationReferenceDateInvalid)).toBeInTheDocument();
      expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));

      fireEvent.change(input, { target: { value: REFERENCE_DATE } });
      const saved: string[] = [];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        fireEvent.click(within(main()).getByRole('button', { name: copy.validationRunButton }));
        const message = await within(main()).findByText(
          (text) =>
            text.startsWith('Validation run saved. Cases checked: 18.') && !saved.includes(text),
          undefined,
          { timeout: 10_000 },
        );
        saved.push(message.textContent ?? '');
        expect(screen.getByRole('status')).toHaveTextContent(message.textContent ?? 'missing');
      }
      const runsTable = await within(main()).findByRole('table', {
        name: copy.validationRunsCaption,
      });
      await within(runsTable).findByText(
        (text) => saved[1]?.includes(`Validation run ID: ${text}.`) === true,
      );

      const after = await dumpStores(db);
      const runs = after.validationRuns as ValidationRun[];
      expect(runs).toHaveLength(4);
      for (const run of before.validationRuns) expect(runs).toContainEqual(run);
      const added = runs.filter(
        (run) =>
          !(before.validationRuns as ValidationRun[]).some(
            (old) => old.validationRunId === run.validationRunId,
          ),
      );
      expect(added).toHaveLength(2);
      const [v1, v2] = added;
      if (v1 === undefined || v2 === undefined) throw new Error('two new runs expected');
      expect(saved[0]).toContain(v1.validationRunId);
      expect(saved[1]).toContain(v2.validationRunId);
      const allRecords = [...i1.recordIds, ...i2.recordIds].sort();
      for (const run of added) {
        expect(run.referenceDate).toBe(REFERENCE_DATE);
        expect(run.recordIds).toEqual(allRecords);
        expect(run.severityConfigurationId).toBe(
          (before.validationRuns as ValidationRun[])[0]?.severityConfigurationId,
        );
      }
      const findings = after.findings as Finding[];
      const of = (id: string | null) => findings.filter((f) => f.validationRunId === id);
      // Identical scientific Findings for identical inputs, and equal to the two import runs.
      expect(scientificLines(of(v2.validationRunId))).toEqual(
        scientificLines(of(v1.validationRunId)),
      );
      expect(scientificLines(of(v1.validationRunId))).toEqual(
        scientificLines(
          (before.validationRuns as ValidationRun[]).flatMap((run) => of(run.validationRunId)),
        ),
      );
      // Every earlier Finding is stored unchanged.
      for (const f of before.findings) expect(findings).toContainEqual(f);
      // No case, batch, report, screening result, comment, or Decision_Entry changed.
      for (const store of [
        'batches',
        'cases',
        'importReports',
        'screeningConfigs',
        'screeningRuns',
        'candidatePairs',
        'decisionEntries',
        'reviewerComments',
        'aiSuggestions',
        'humanDecisions',
      ] as const) {
        expect(JSON.stringify(after[store])).toBe(JSON.stringify(before[store]));
      }

      // Cases page: the latest run for every record; the documented 113 Findings shown.
      const reader = createCaseReader({ openDatabase: () => Promise.resolve(db) });
      const entries = await reader.listCases();
      expect(entries).toHaveLength(18);
      const shown = entries.reduce(
        (sum, e) =>
          sum + e.findingCounts.Error + e.findingCounts.Warning + e.findingCounts.Information,
        0,
      );
      expect(shown).toBe(113);
      for (const entry of entries) {
        const detail = await reader.getCase(entry.recordId);
        expect(detail?.validationRun?.validationRunId).toBe(v2.validationRunId);
      }
      fireEvent.click(screen.getByRole('link', { name: copy.navCases }));
      const casesTable = await within(main()).findByRole(
        'table',
        { name: copy.casesTableCaption },
        { timeout: 10_000 },
      );
      expect(casesTable.querySelectorAll('tbody tr')).toHaveLength(18);
    },
    TIMEOUT_MS,
  );

  it(
    'in a Read_Only_Tab both pages can be read and validation cannot be started',
    async () => {
      const db = await fresh.open();
      await importSampleSet(db);
      const before = await dumpStores(db);
      renderApp(db, await coordinator(false), '#/validation');
      expect(
        await within(main()).findByRole('table', { name: copy.validationRunsCaption }),
      ).toBeInTheDocument();
      const button = within(main()).getByRole('button', { name: copy.validationRunButton });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(main()).toHaveTextContent(copy.validationWriterUnavailable);
      fireEvent.click(screen.getByRole('link', { name: copy.navBatches }));
      const batches = await within(main()).findByRole('table', {
        name: copy.batchesTableCaption,
      });
      expect(bodyRows(batches).map((row) => row[3])).toEqual(['16', '2']);
      expect(JSON.stringify(await dumpStores(db))).toBe(JSON.stringify(before));
    },
    TIMEOUT_MS,
  );
});
