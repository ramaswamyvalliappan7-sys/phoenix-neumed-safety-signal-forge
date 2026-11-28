// Helpers for the task 11.4 tests that use the accepted Duplicate_Sample_Set
// (public/samples, task 10.1). The two Case_Files are imported in the documented order with
// the real ImportService, each followed by its automatic ScreeningService run (stub worker
// running the real pure pipeline). Expected values in the tests are literals from
// public/samples/README.md and tests/integration/duplicate-sample-set.test.ts; none is
// produced by the code under test. Every case in the samples is invented.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePairKey } from '../../src/core/ids.ts';
import type { PairKey, RecordId, ScreeningRun } from '../../src/core/types.ts';
import type { ImportOutcome } from '../../src/services/import-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { REFERENCE_DATE, fakeFile, importHarness } from './import.ts';
import { screeningHarness, type ScreeningHarness } from './screening.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const SAMPLE_FILES = [
  'duplicate-sample-set-1-first-import.csv',
  'duplicate-sample-set-2-second-import.csv',
] as const;

/** A record position in the samples: file number (import order) and CSV row number. */
export type Position = readonly [file: 1 | 2, row: number];

export interface GoldenListed {
  pair: string;
  a: Position;
  b: Position;
  references: readonly [string, string];
  run: 1 | 2;
  relationship: 'Same_Batch' | 'Cross_Import';
  similarityTenths: number;
  coverage: number;
  bandLabel: string;
  conflictRetention: boolean;
  caps: readonly string[];
  positives: number;
  conflicts: readonly string[];
}

/** The nine listed pairs of the README "Golden summary" (default configuration). */
export const GOLDEN_LISTED: readonly GoldenListed[] = [
  {
    pair: 'A',
    a: [1, 2],
    b: [1, 3],
    references: ['DSS-0001', 'DSS-0001'],
    run: 1,
    relationship: 'Same_Batch',
    similarityTenths: 1000,
    coverage: 100,
    bandLabel: 'Higher similarity',
    conflictRetention: false,
    caps: [],
    positives: 3,
    conflicts: [],
  },
  {
    pair: 'B',
    a: [1, 4],
    b: [2, 2],
    references: ['DSS-0002', 'DSS-0102'],
    run: 2,
    relationship: 'Cross_Import',
    similarityTenths: 736,
    coverage: 100,
    bandLabel: 'Higher similarity',
    conflictRetention: false,
    caps: [],
    positives: 3,
    conflicts: [],
  },
  {
    pair: 'C',
    a: [1, 5],
    b: [1, 6],
    references: ['DSS-0003', 'DSS-0004'],
    run: 1,
    relationship: 'Same_Batch',
    similarityTenths: 150,
    coverage: 100,
    bandLabel: 'Lower similarity',
    conflictRetention: true,
    caps: ['Patient sex', 'Patient age group'],
    positives: 2,
    conflicts: ['Patient age group', 'Patient sex'],
  },
  {
    pair: 'D',
    a: [1, 7],
    b: [1, 8],
    references: ['DSS-0005', 'DSS-0006'],
    run: 1,
    relationship: 'Same_Batch',
    similarityTenths: 650,
    coverage: 100,
    bandLabel: 'Moderate similarity',
    conflictRetention: false,
    caps: ['Patient sex'],
    positives: 3,
    conflicts: ['Patient sex'],
  },
  {
    pair: 'E1',
    a: [1, 9],
    b: [1, 10],
    references: ['DSS-0007', 'DSS-0008'],
    run: 1,
    relationship: 'Same_Batch',
    similarityTenths: 400,
    coverage: 50,
    bandLabel: 'Moderate similarity',
    conflictRetention: false,
    caps: [],
    positives: 2,
    conflicts: [],
  },
  {
    pair: 'E2',
    a: [1, 11],
    b: [1, 12],
    references: ['DSS-0009', 'DSS-0010'],
    run: 1,
    relationship: 'Same_Batch',
    similarityTenths: 400,
    coverage: 50,
    bandLabel: 'Moderate similarity',
    conflictRetention: false,
    caps: [],
    positives: 2,
    conflicts: [],
  },
  {
    pair: 'F',
    a: [1, 13],
    b: [1, 14],
    references: ['DSS-0011', 'DSS-0011'],
    run: 1,
    relationship: 'Same_Batch',
    similarityTenths: 0,
    coverage: 100,
    bandLabel: 'Lower similarity',
    conflictRetention: false,
    caps: ['Patient sex', 'Patient age group'],
    positives: 1,
    conflicts: ['Patient age group', 'Patient sex', 'Onset date'],
  },
  {
    pair: 'G',
    a: [1, 15],
    b: [2, 3],
    references: ['DSS-0012', 'DSS-0112'],
    run: 2,
    relationship: 'Cross_Import',
    similarityTenths: 676,
    coverage: 100,
    bandLabel: 'Higher similarity',
    conflictRetention: false,
    caps: [],
    positives: 3,
    conflicts: [],
  },
  {
    pair: 'H',
    a: [1, 16],
    b: [1, 17],
    references: ['DSS-0013', 'DSS-0014'],
    run: 1,
    relationship: 'Same_Batch',
    similarityTenths: 350,
    coverage: 100,
    bandLabel: 'Lower similarity',
    conflictRetention: true,
    caps: ['Patient sex'],
    positives: 3,
    conflicts: ['Patient sex'],
  },
];

/** Stored Retention_Reason texts of the retained pairs (golden test RETENTION_TEXT). */
export const GOLDEN_RETENTION_TEXT: Readonly<Record<string, string>> = {
  C: 'Listed for review despite conflicting values. Score before conflict penalties: 40 points (Reporting threshold: 40). Score after penalties: 15 points. Conflicts: Patient sex \u221215 points; Patient age group \u221210 points.',
  H: 'Listed for review despite conflicting values. Score before conflict penalties: 50 points (Reporting threshold: 40). Score after penalties: 35 points. Conflicts: Patient sex \u221215 points.',
};

type Committed = Extract<ImportOutcome, { kind: 'committed' }>;

export interface SampleSet {
  imports: [Committed, Committed];
  runs: [ScreeningRun, ScreeningRun];
  screening: ScreeningHarness;
  idOf: (position: Position) => RecordId;
  keyOf: (golden: GoldenListed) => PairKey;
}

export function sampleBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(path.join(root, 'public/samples', name)));
}

/** Imports both sample files in order, each followed by its automatic screening run. */
export async function importSampleSet(
  db: PnssfDatabase,
  screening: ScreeningHarness = screeningHarness(db),
): Promise<SampleSet> {
  const importer = importHarness(db);
  const imports: Committed[] = [];
  const runs: ScreeningRun[] = [];
  for (const name of SAMPLE_FILES) {
    const imported = await importer.service.importCaseFile({
      file: fakeFile(name, sampleBytes(name)),
      referenceDate: REFERENCE_DATE,
    });
    if (imported.kind !== 'committed') throw new Error(`import of ${name}: ${imported.kind}`);
    const screened = await screening.service.screenAfterImport(imported);
    if (screened.kind !== 'committed') throw new Error(`screening after ${name} not committed`);
    imports.push(imported);
    runs.push(screened.run);
  }
  const [i1, i2] = imports;
  const [r1, r2] = runs;
  if (i1 === undefined || i2 === undefined || r1 === undefined || r2 === undefined) {
    throw new Error('two imports expected');
  }
  const cases = await db.getAll('cases');
  const idOf = ([file, row]: Position): RecordId => {
    const batch = (file === 1 ? i1 : i2).batchId;
    const found = cases.filter((c) => c.batchId === batch && c.rowNumber === row);
    if (found.length !== 1 || found[0] === undefined) throw new Error(`no case at ${file}:${row}`);
    return found[0].recordId;
  };
  return {
    imports: [i1, i2],
    runs: [r1, r2],
    screening,
    idOf,
    keyOf: (g) => makePairKey(idOf(g.a), idOf(g.b)),
  };
}

/**
 * The documented ranking (ADS-7.2) of the golden pairs, computed from the literal golden
 * scores and coverages, with ties broken by the lower and then the higher Record_ID.
 */
export function goldenRanking(set: SampleSet): GoldenListed[] {
  const ids = (g: GoldenListed): [RecordId, RecordId] => {
    const a = set.idOf(g.a);
    const b = set.idOf(g.b);
    return a < b ? [a, b] : [b, a];
  };
  return [...GOLDEN_LISTED].sort((x, y) => {
    if (x.similarityTenths !== y.similarityTenths) return y.similarityTenths - x.similarityTenths;
    if (x.coverage !== y.coverage) return y.coverage - x.coverage;
    const [xl, xh] = ids(x);
    const [yl, yh] = ids(y);
    if (xl !== yl) return xl < yl ? -1 : 1;
    if (xh !== yh) return xh < yh ? -1 : 1;
    return 0;
  });
}
