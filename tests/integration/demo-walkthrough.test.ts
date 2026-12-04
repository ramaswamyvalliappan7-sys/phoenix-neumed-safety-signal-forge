// @vitest-environment node
// Judge walkthrough (docs/judge-walkthrough.md): the four shipped sample files, each imported
// once into an EMPTY Local_Store with Reference_Date 2026-11-02, in the recommended order
// (the two Duplicate_Sample_Set files first, so their runs match the documented golden results
// in public/samples/README.md), each followed by its automatic Screening_Run, then one full run.
// The numbers below are the measured rule output that the walkthrough tells a judge to expect.
// Every record is invented. A repeated import of any of the four files is warned about and
// saves nothing.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { REFERENCE_DATE, dumpStores, fakeFile, importHarness } from '../support/import.ts';
import { screeningHarness } from '../support/screening.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fresh = withFreshIndexedDb();

interface Expected {
  file: string;
  counts: [rowsRead: number, stored: number, rejected: number, unparseable: number];
  findings: [errors: number, warnings: number, information: number];
  compared: number;
  /** Listed pairs as "Case_Reference~Case_Reference Relationship", in list order. */
  listed: string[];
}

const WALKTHROUGH: readonly Expected[] = [
  {
    file: 'duplicate-sample-set-1-first-import.csv',
    counts: [16, 16, 0, 0],
    findings: [4, 6, 92],
    compared: 120,
    listed: [
      'DSS-0001~DSS-0001 Same_Batch',
      'DSS-0003~DSS-0004 Same_Batch',
      'DSS-0005~DSS-0006 Same_Batch',
      'DSS-0007~DSS-0008 Same_Batch',
      'DSS-0009~DSS-0010 Same_Batch',
      'DSS-0011~DSS-0011 Same_Batch',
      'DSS-0013~DSS-0014 Same_Batch',
    ],
  },
  {
    file: 'duplicate-sample-set-2-second-import.csv',
    counts: [2, 2, 0, 0],
    findings: [0, 0, 11],
    compared: 33,
    listed: ['DSS-0002~DSS-0102 Cross_Import', 'DSS-0012~DSS-0112 Cross_Import'],
  },
  {
    file: 'intake-sample-1-validation-categories.csv',
    counts: [3, 3, 0, 0],
    findings: [11, 10, 11],
    compared: 57,
    listed: [],
  },
  {
    file: 'intake-sample-2-privacy-examples.csv',
    counts: [3, 2, 1, 0],
    findings: [1, 1, 0],
    compared: 43,
    listed: [
      'DSS-0001~PRV-0002 Cross_Import',
      'DSS-0001~PRV-0002 Cross_Import',
      'DSS-0002~PRV-0001 Cross_Import',
      'DSS-0102~PRV-0001 Cross_Import',
    ],
  },
];

function sampleText(name: string): string {
  return readFileSync(path.join(root, 'public/samples', name), 'utf8');
}

async function referenceOf(db: PnssfDatabase): Promise<(id: string) => string | undefined> {
  const cases = await db.getAll('cases');
  return (id) => cases.find((c) => c.recordId === id)?.caseReference.text;
}

describe('judge walkthrough: four sample files, each imported once into an empty store', () => {
  it('gives the documented import results, screening runs, and full-run totals', async () => {
    const db = await fresh.open();
    const screening = screeningHarness(db);
    let step = 0;
    for (const expected of WALKTHROUGH) {
      step += 1;
      const imported = await importHarness(db, {
        idStart: step * 0x10000,
        service: { db },
      }).service.importCaseFile({
        file: fakeFile(expected.file, sampleText(expected.file)),
        referenceDate: REFERENCE_DATE,
      });
      expect(imported.kind, expected.file).toBe('committed');
      if (imported.kind !== 'committed') throw new Error(imported.kind);
      const { counts } = imported.report;
      expect(
        [counts.rowsRead, counts.casesStored, counts.casesRejected, counts.rowsUnparseable],
        expected.file,
      ).toEqual(expected.counts);
      const f = counts.findingsBySeverity;
      expect([f.Error, f.Warning, f.Information], expected.file).toEqual(expected.findings);

      const screened = await screening.service.screenAfterImport(imported);
      expect(screened.kind, expected.file).toBe('committed');
      if (screened.kind !== 'committed') throw new Error(screened.kind);
      expect(screened.run.pairsCompared, expected.file).toBe(expected.compared);
      expect(screened.candidateCount, expected.file).toBe(expected.listed.length);
      const ref = await referenceOf(db);
      const listed = (await db.getAll('candidatePairs'))
        .filter((p) => p.runId === screened.run.screeningRunId && p.kind === 'candidate')
        .map((p) => `${ref(p.lowerId)}~${ref(p.higherId)} ${p.relationship}`);
      expect(listed, expected.file).toEqual(expected.listed);
    }
    expect(await db.getAll('cases')).toHaveLength(23);
    expect(await db.getAll('batches')).toHaveLength(4);

    // "Run full screening": every pair of the 23 records once (23 x 22 / 2).
    const full = await screening.service.startFullScreeningRun();
    expect(full.kind).toBe('committed');
    if (full.kind !== 'committed') throw new Error(full.kind);
    expect(full.run.pairsCompared).toBe(253);
    const fullListed = (await db.getAll('candidatePairs')).filter(
      (p) => p.runId === full.run.screeningRunId && p.kind === 'candidate',
    );
    expect(fullListed).toHaveLength(13);

    // Importing any of the four files a second time is warned about and saves nothing.
    const before = await dumpStores(db);
    step = 0;
    for (const expected of WALKTHROUGH) {
      step += 1;
      const again = await importHarness(db, {
        idStart: 0x100 * step,
        service: { db },
      }).service.importCaseFile({
        file: fakeFile(expected.file, sampleText(expected.file)),
        referenceDate: REFERENCE_DATE,
      });
      expect(again.kind, expected.file).toBe('repeat-detected');
    }
    expect(await dumpStores(db)).toEqual(before);
  }, 120_000);
});
