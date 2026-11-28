// @vitest-environment node
// Task 10.1: golden integration test of the Duplicate_Sample_Set in public/samples/
// (ADS-16.1 to ADS-16.10, ADS-17.1, ADS-17.4, INT-10.6, INT-10.8).
//
// The two sample Case_Files are read from disk and imported in the documented order with
// the real ImportService, each import followed by the automatic ScreeningService run
// (fake-indexeddb, the real runWrite, and the stub worker that runs the real pure
// screening pipeline). Every expected value below is a literal taken from
// public/samples/README.md and computed by hand from design 5.4 and 5.5 with the default
// Screening_Configuration; none is produced by the screening code during the assertions.
// Pairs that the approved rules do not list are checked through direct core comparisons.
//
// Expected results are rule output of a demonstration heuristic. They are not a correct
// duplicate classification, and every case in the samples is invented.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { makePairKey } from '../../src/core/ids.ts';
import { DEFAULT_INTAKE_LIMITS, requiredHeaders } from '../../src/core/intake/columns.ts';
import { parseCaseFile } from '../../src/core/intake/parse.ts';
import { screenRow, screenValue } from '../../src/core/privacy/screen.ts';
import {
  assignBand,
  comparePair,
  decideListing,
  scoreOutcomes,
  toComparable,
} from '../../src/core/screening/index.ts';
import { levenshteinSimilarity } from '../../src/core/text/index.ts';
import type {
  BatchId,
  PairKey,
  RecordId,
  ScreeningRun,
  SignalId,
  SignalOutcome,
  StoredCandidatePair,
  StoredCase,
} from '../../src/core/types.ts';
import type { ImportOutcome } from '../../src/services/import-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { cfg } from '../support/compare-pair.ts';
import { REFERENCE_DATE, dumpStores, fakeFile, importHarness } from '../support/import.ts';
import { screeningHarness } from '../support/screening.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 60_000;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The sample Case_Files in the documented import order (README "Import order"). */
const SAMPLE_FILES = [
  'duplicate-sample-set-1-first-import.csv',
  'duplicate-sample-set-2-second-import.csv',
] as const;

/** The fixed Reference_Date documented in the README (also the test REFERENCE_DATE). */
const DOCUMENTED_REFERENCE_DATE = '2026-11-02';

function sampleBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(path.join(root, 'public/samples', name)));
}

function sampleText(name: string): string {
  return readFileSync(path.join(root, 'public/samples', name), 'utf8');
}

const SIGNAL_ORDER: readonly SignalId[] = [
  'caseReference',
  'ageGroup',
  'sex',
  'suspectProducts',
  'eventTerms',
  'onsetDate',
  'otherDates',
  'reporterContext',
  'narrative',
];

const EX: SignalOutcome = 'Exact_Match';
const AP: SignalOutcome = 'Approximate_Match';
const CO: SignalOutcome = 'Conflict';
const NO: SignalOutcome = 'No_Match';
const MI: SignalOutcome = 'Missing';
const UN: SignalOutcome = 'Unknown_Stated';

type BandId = 'lower' | 'moderate' | 'higher';
const BAND_LABEL: Readonly<Record<BandId, string>> = {
  lower: 'Lower similarity',
  moderate: 'Moderate similarity',
  higher: 'Higher similarity',
};

/** A record position in the samples: file number (import order) and CSV row number. */
type Position = readonly [file: 1 | 2, row: number];

interface GoldenPair {
  pair: string;
  a: Position;
  b: Position;
  references: string;
  run: 1 | 2;
  relationship: 'Same_Batch' | 'Cross_Import';
  outcomes: readonly SignalOutcome[];
  credits: readonly number[];
  similarityTenths: number;
  prePenaltyTenths: number;
  coverage: number;
  limitedInformation: boolean;
  band: BandId;
  uncappedBand: BandId;
  caps: readonly SignalId[];
  listed: boolean;
  conflictRetention: boolean;
  sharedReference: boolean;
}

/** Documented pairs that the approved rules list (README "Golden summary"). */
const LISTED: readonly GoldenPair[] = [
  {
    pair: 'A',
    a: [1, 2],
    b: [1, 3],
    references: 'DSS-0001 / DSS-0001',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [EX, EX, EX, EX, EX, EX, EX, EX, EX],
    credits: [1, 1, 1, 1, 1, 1, 1, 1, 1],
    similarityTenths: 1000,
    prePenaltyTenths: 1000,
    coverage: 100,
    limitedInformation: false,
    band: 'higher',
    uncappedBand: 'higher',
    caps: [],
    listed: true,
    conflictRetention: false,
    sharedReference: true,
  },
  {
    pair: 'B',
    a: [1, 4],
    b: [2, 2],
    references: 'DSS-0002 / DSS-0102',
    run: 2,
    relationship: 'Cross_Import',
    outcomes: [NO, EX, EX, AP, EX, AP, AP, EX, AP],
    credits: [0, 1, 1, 0.6, 1, 0.6, 0.8, 1, 0.6],
    // 0 + 10 + 10 + 12 + 20 + 7.2 + 4.8 + 6 + 3.6 = 73.6
    similarityTenths: 736,
    prePenaltyTenths: 736,
    coverage: 100,
    limitedInformation: false,
    band: 'higher',
    uncappedBand: 'higher',
    caps: [],
    listed: true,
    conflictRetention: false,
    sharedReference: false,
  },
  {
    pair: 'C',
    a: [1, 5],
    b: [1, 6],
    references: 'DSS-0003 / DSS-0004',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [NO, CO, CO, EX, EX, NO, NO, NO, NO],
    credits: [0, 0, 0, 1, 1, 0, 0, 0, 0],
    // PrePenalty 20 + 20 = 40; Similarity 40 - 10 - 15 = 15
    similarityTenths: 150,
    prePenaltyTenths: 400,
    coverage: 100,
    limitedInformation: false,
    band: 'lower',
    uncappedBand: 'lower',
    caps: ['sex', 'ageGroup'],
    listed: true,
    conflictRetention: true,
    sharedReference: false,
  },
  {
    pair: 'D',
    a: [1, 7],
    b: [1, 8],
    references: 'DSS-0005 / DSS-0006',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [NO, EX, CO, EX, EX, EX, EX, EX, EX],
    credits: [0, 1, 0, 1, 1, 1, 1, 1, 1],
    // PrePenalty 10 + 20 + 20 + 12 + 6 + 6 + 6 = 80; Similarity 80 - 15 = 65
    similarityTenths: 650,
    prePenaltyTenths: 800,
    coverage: 100,
    limitedInformation: false,
    band: 'moderate',
    uncappedBand: 'higher',
    caps: ['sex'],
    listed: true,
    conflictRetention: false,
    sharedReference: false,
  },
  {
    pair: 'E1',
    a: [1, 9],
    b: [1, 10],
    references: 'DSS-0007 / DSS-0008',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [NO, MI, MI, EX, EX, MI, MI, MI, MI],
    credits: [0, 0, 0, 1, 1, 0, 0, 0, 0],
    // 20 + 20 = 40; Coverage 10 + 20 + 20 = 50 (not below the minimum of 50)
    similarityTenths: 400,
    prePenaltyTenths: 400,
    coverage: 50,
    limitedInformation: false,
    band: 'moderate',
    uncappedBand: 'moderate',
    caps: [],
    listed: true,
    conflictRetention: false,
    sharedReference: false,
  },
  {
    pair: 'E2',
    a: [1, 11],
    b: [1, 12],
    references: 'DSS-0009 / DSS-0010',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [NO, UN, UN, EX, EX, UN, UN, UN, UN],
    credits: [0, 0, 0, 1, 1, 0, 0, 0, 0],
    similarityTenths: 400,
    prePenaltyTenths: 400,
    coverage: 50,
    limitedInformation: false,
    band: 'moderate',
    uncappedBand: 'moderate',
    caps: [],
    listed: true,
    conflictRetention: false,
    sharedReference: false,
  },
  {
    pair: 'F',
    a: [1, 13],
    b: [1, 14],
    references: 'DSS-0011 / DSS-0011',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [EX, CO, CO, NO, NO, CO, NO, NO, NO],
    credits: [1, 0, 0, 0, 0, 0, 0, 0, 0],
    // PrePenalty 10; Similarity 10 - 10 - 15 - 5 = -20, clamped to 0
    similarityTenths: 0,
    prePenaltyTenths: 100,
    coverage: 100,
    limitedInformation: false,
    band: 'lower',
    uncappedBand: 'lower',
    caps: ['sex', 'ageGroup'],
    listed: true,
    conflictRetention: false,
    sharedReference: true,
  },
  {
    pair: 'G',
    a: [1, 15],
    b: [2, 3],
    references: 'DSS-0012 / DSS-0112',
    run: 2,
    relationship: 'Cross_Import',
    outcomes: [NO, EX, EX, NO, EX, EX, EX, EX, AP],
    credits: [0, 1, 1, 0, 1, 1, 1, 1, 0.6],
    // 0 + 10 + 10 + 0 + 20 + 12 + 6 + 6 + 3.6 = 67.6
    similarityTenths: 676,
    prePenaltyTenths: 676,
    coverage: 100,
    limitedInformation: false,
    band: 'higher',
    uncappedBand: 'higher',
    caps: [],
    listed: true,
    conflictRetention: false,
    sharedReference: false,
  },
  {
    pair: 'H',
    a: [1, 16],
    b: [1, 17],
    references: 'DSS-0013 / DSS-0014',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [NO, EX, CO, EX, EX, NO, NO, NO, NO],
    credits: [0, 1, 0, 1, 1, 0, 0, 0, 0],
    // PrePenalty 10 + 20 + 20 = 50; Similarity 50 - 15 = 35
    similarityTenths: 350,
    prePenaltyTenths: 500,
    coverage: 100,
    limitedInformation: false,
    band: 'lower',
    uncappedBand: 'lower',
    caps: ['sex'],
    listed: true,
    conflictRetention: true,
    sharedReference: false,
  },
];

/** Documented pairs that the approved rules do not list (README "Pairs that are not listed"). */
const NOT_LISTED: readonly GoldenPair[] = [
  {
    pair: 'N',
    a: [1, 6],
    b: [1, 16],
    references: 'DSS-0004 / DSS-0013',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [NO, CO, CO, NO, NO, CO, NO, NO, NO],
    credits: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    // No supporting evidence: PrePenalty 0; Similarity -30 clamped to 0
    similarityTenths: 0,
    prePenaltyTenths: 0,
    coverage: 100,
    limitedInformation: false,
    band: 'lower',
    uncappedBand: 'lower',
    caps: ['sex', 'ageGroup'],
    listed: false,
    conflictRetention: false,
    sharedReference: false,
  },
  {
    pair: 'M',
    a: [1, 10],
    b: [1, 12],
    references: 'DSS-0008 / DSS-0010',
    run: 1,
    relationship: 'Same_Batch',
    outcomes: [NO, MI, MI, NO, NO, MI, MI, MI, MI],
    credits: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    // Blank against Explicit_Unknown_Value gives Missing (blank takes precedence)
    similarityTenths: 0,
    prePenaltyTenths: 0,
    coverage: 50,
    limitedInformation: false,
    band: 'lower',
    uncappedBand: 'lower',
    caps: [],
    listed: false,
    conflictRetention: false,
    sharedReference: false,
  },
];

const RETENTION_TEXT: Readonly<Record<string, string>> = {
  C: 'Listed for review despite conflicting values. Score before conflict penalties: 40 points (Reporting threshold: 40). Score after penalties: 15 points. Conflicts: Patient sex \u221215 points; Patient age group \u221210 points.',
  H: 'Listed for review despite conflicting values. Score before conflict penalties: 50 points (Reporting threshold: 40). Score after penalties: 35 points. Conflicts: Patient sex \u221215 points.',
};

type Committed = Extract<ImportOutcome, { kind: 'committed' }>;

interface Step {
  imported: Committed;
  run: ScreeningRun;
}

interface Pipeline {
  steps: [Step, Step];
  idOf: (position: Position) => RecordId;
  keyOf: (golden: GoldenPair) => PairKey;
  pairsOf: (run: ScreeningRun) => Promise<StoredCandidatePair[]>;
  unchangedByScreening: boolean[];
}

/** Every store except those a Screening_Run may add to (rule output, meta, operations). */
async function evidence(db: PnssfDatabase): Promise<Record<string, unknown[]>> {
  const all: Record<string, unknown[]> = await dumpStores(db);
  delete all.meta;
  delete all.operations;
  delete all.screeningRuns;
  delete all.candidatePairs;
  delete all.screeningConfigs;
  return all;
}

/** Imports the sample files in the documented order, each followed by its screening run. */
async function importAndScreen(db: PnssfDatabase): Promise<Pipeline> {
  const imports = importHarness(db);
  const screening = screeningHarness(db);
  const steps: Step[] = [];
  const unchangedByScreening: boolean[] = [];
  for (const name of SAMPLE_FILES) {
    const imported = await imports.service.importCaseFile({
      file: fakeFile(name, sampleBytes(name)),
      referenceDate: REFERENCE_DATE,
    });
    if (imported.kind !== 'committed') throw new Error(`import of ${name}: ${imported.kind}`);
    const before = await evidence(db);
    const screened = await screening.service.screenAfterImport(imported);
    if (screened.kind !== 'committed') throw new Error(`screening after ${name} not committed`);
    unchangedByScreening.push(JSON.stringify(await evidence(db)) === JSON.stringify(before));
    steps.push({ imported, run: screened.run });
  }
  const [first, second] = steps;
  if (first === undefined || second === undefined) throw new Error('two steps expected');
  const cases = await db.getAll('cases');
  const idOf = ([file, row]: Position): RecordId => {
    const batch: BatchId | null = (file === 1 ? first : second).imported.batchId;
    const found = cases.filter((c) => c.batchId === batch && c.rowNumber === row);
    if (found.length !== 1 || found[0] === undefined) throw new Error(`no case at ${file}:${row}`);
    return found[0].recordId;
  };
  return {
    steps: [first, second],
    idOf,
    keyOf: (g) => makePairKey(idOf(g.a), idOf(g.b)),
    pairsOf: async (run) =>
      (await db.getAll('candidatePairs')).filter((p) => p.runId === run.screeningRunId),
    unchangedByScreening,
  };
}

/** Every SourceValue text of a stored case (case reference and Source_Data). */
function sourceTexts(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) sourceTexts(item, out);
  } else if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.text === 'string' && typeof record.blank === 'boolean') {
      out.push(record.text);
    } else {
      for (const inner of Object.values(record)) sourceTexts(inner, out);
    }
  }
  return out;
}

function caseAt(cases: readonly StoredCase[], id: RecordId): StoredCase {
  const found = cases.find((c) => c.recordId === id);
  if (found === undefined) throw new Error('case not found');
  return found;
}

function points(tenths: number): string {
  return (tenths / 10).toFixed(1);
}

function yesNo(value: boolean): string {
  return value ? 'Yes' : 'No';
}

function expectGolden(
  g: GoldenPair,
  actual: {
    signals: readonly { signal: SignalId; outcome: SignalOutcome; credit: number }[];
    similarityTenths: number;
    prePenaltyTenths: number;
    coverage: number;
    limitedInformation: boolean;
    band: string;
    uncappedBand: string;
    caps: readonly SignalId[];
    listed: boolean;
    conflictRetention: boolean;
    sharedReference: boolean;
  },
): void {
  expect(
    actual.signals.map((s) => s.signal),
    g.pair,
  ).toEqual(SIGNAL_ORDER);
  expect(
    actual.signals.map((s) => s.outcome),
    g.pair,
  ).toEqual(g.outcomes);
  expect(
    actual.signals.map((s) => s.credit),
    g.pair,
  ).toEqual(g.credits);
  expect(
    {
      similarityTenths: actual.similarityTenths,
      prePenaltyTenths: actual.prePenaltyTenths,
      coverage: actual.coverage,
      limitedInformation: actual.limitedInformation,
      band: actual.band,
      uncappedBand: actual.uncappedBand,
      caps: actual.caps,
      listed: actual.listed,
      conflictRetention: actual.conflictRetention,
      sharedReference: actual.sharedReference,
    },
    g.pair,
  ).toEqual({
    similarityTenths: g.similarityTenths,
    prePenaltyTenths: g.prePenaltyTenths,
    coverage: g.coverage,
    limitedInformation: g.limitedInformation,
    band: g.band,
    uncappedBand: g.uncappedBand,
    caps: g.caps,
    listed: g.listed,
    conflictRetention: g.conflictRetention,
    sharedReference: g.sharedReference,
  });
}

function storedActual(p: StoredCandidatePair) {
  return {
    signals: p.signals,
    similarityTenths: p.score.similarityTenths,
    prePenaltyTenths: p.score.prePenaltyTenths,
    coverage: p.score.coverage,
    limitedInformation: p.limitedInformation,
    band: p.band,
    uncappedBand: p.uncappedBand,
    caps: p.appliedCaps.map((c) => c.signal),
    listed: p.listed,
    conflictRetention: p.conflictRetention,
    sharedReference: p.sharedReference,
  };
}

/** A stored pair without the fields that name its Screening_Run. */
function pairContent(p: StoredCandidatePair): Partial<StoredCandidatePair> {
  const copy: Partial<StoredCandidatePair> = structuredClone(p);
  delete copy.runId;
  delete copy.runFinishedAt;
  return copy;
}

describe('Duplicate_Sample_Set files (public/samples)', () => {
  it('every sample file is structurally accepted, uses only documented columns, and keeps its values', () => {
    const expectedRows = [16, 2];
    SAMPLE_FILES.forEach((name, index) => {
      const bytes = sampleBytes(name);
      const text = sampleText(name);
      expect(bytes.byteLength).toBeLessThanOrEqual(DEFAULT_INTAKE_LIMITS.maxBytes);
      expect([bytes[0], bytes[1], bytes[2]]).not.toEqual([0xef, 0xbb, 0xbf]); // no BOM
      expect(text.includes('\r')).toBe(false); // LF line breaks
      expect(/\d{9}/.test(text)).toBe(false); // no run of nine or more digits
      expect(screenValue('file name', name).matches, name).toEqual([]);
      const parsed = parseCaseFile(bytes, name, DEFAULT_INTAKE_LIMITS);
      if (parsed.kind !== 'rows') throw new Error(`${name}: ${parsed.reasons.join(', ')}`);
      expect(parsed.header).toEqual(requiredHeaders());
      expect(parsed.rowErrors).toEqual([]);
      expect(parsed.rows).toHaveLength(expectedRows[index] ?? -1);
      expect(parsed.rows.length).toBeLessThanOrEqual(DEFAULT_INTAKE_LIMITS.maxRows);
      for (const row of parsed.rows) {
        const screened = screenRow(row.values);
        expect(screened.status, `${name} row ${row.rowNumber}`).toBe('accepted');
        expect(screened.matches, `${name} row ${row.rowNumber}`).toEqual([]);
        expect(/^DSS-\d{4}$/.test(row.values.case_reference ?? '')).toBe(true);
      }
    });
    const second = parseCaseFile(
      sampleBytes(SAMPLE_FILES[1]),
      SAMPLE_FILES[1],
      DEFAULT_INTAKE_LIMITS,
    );
    if (second.kind !== 'rows') throw new Error('second file rejected');
    expect(second.rows[0]?.values).toMatchObject({
      patient_sex: 'Female',
      suspect_1_name: 'zentravire',
      suspect_1_start_date: '2026-02',
      event_1_term: 'rash generalised',
    });
    const first = parseCaseFile(
      sampleBytes(SAMPLE_FILES[0]),
      SAMPLE_FILES[0],
      DEFAULT_INTAKE_LIMITS,
    );
    if (first.kind !== 'rows') throw new Error('first file rejected');
    expect(first.rows.find((r) => r.rowNumber === 4)?.values.event_1_term).toBe(
      'Rash, generalised',
    );
  });

  it(
    'imports in the documented order: 18 separate records with unique Record_IDs and correct provenance',
    async () => {
      const db = await fresh.open();
      const { steps, idOf } = await importAndScreen(db);
      const [first, second] = steps;
      expect(first.imported.report.counts).toEqual({
        rowsRead: 16,
        casesStored: 16,
        casesRejected: 0,
        rowsUnparseable: 0,
        findingsBySeverity: { Error: 4, Warning: 6, Information: 92 },
      });
      expect(second.imported.report.counts).toEqual({
        rowsRead: 2,
        casesStored: 2,
        casesRejected: 0,
        rowsUnparseable: 0,
        findingsBySeverity: { Error: 0, Warning: 0, Information: 11 },
      });
      // Every Warning of the two imports (README "Expected import Findings").
      expect(
        steps.map((s) =>
          s.imported.report.rowFindings
            .filter((f) => f.severity === 'Warning')
            .map((f) => [f.rowNumber, f.ruleId]),
        ),
      ).toEqual([
        [
          [2, 'IMPORT-DUP-REFERENCE'],
          [3, 'IMPORT-DUP-REFERENCE'],
          [10, 'BLANK-ONSET'],
          [10, 'BLANK-NARRATIVE'],
          [13, 'IMPORT-DUP-REFERENCE'],
          [14, 'IMPORT-DUP-REFERENCE'],
        ],
        [],
      ]);
      // The partial start date of DSS-0102 is recorded as Information, not rejected.
      expect(
        second.imported.report.rowFindings
          .filter((f) => f.ruleId === 'DATE-PARTIAL')
          .map((f) => f.rowNumber),
      ).toEqual([2]);
      // The 12 Explicit_Unknown_Value Findings all belong to DSS-0010 (row 12).
      expect(
        first.imported.report.rowFindings
          .filter((f) => f.ruleId === 'UNKNOWN-STATED')
          .map((f) => f.rowNumber),
      ).toEqual(Array.from({ length: 12 }, () => 12));
      for (const step of steps) {
        expect(step.imported.report.structuralRejections).toEqual([]);
        expect(step.imported.report.referenceDate).toBe(DOCUMENTED_REFERENCE_DATE);
        expect(step.imported.report.rowFindings.some((f) => f.ruleId.startsWith('PRIVACY'))).toBe(
          false,
        );
      }
      // Repeated Case_References are recorded as a Warning and kept as separate records.
      expect(
        first.imported.report.rowFindings
          .filter((f) => f.ruleId === 'IMPORT-DUP-REFERENCE')
          .map((f) => f.rowNumber),
      ).toEqual([2, 3, 13, 14]);
      expect(
        second.imported.report.rowFindings.filter((f) => f.ruleId === 'IMPORT-DUP-REFERENCE'),
      ).toEqual([]);
      // The only Error Findings are the four blank Minimum_Information_Profile fields of
      // row 10 (DSS-0008, the blank-values record); the case is still stored.
      expect(
        steps.flatMap((s) =>
          s.imported.report.rowFindings
            .filter((f) => f.severity === 'Error')
            .map((f) => [f.rowNumber, f.ruleId]),
        ),
      ).toEqual([
        [10, 'MIP-PATIENT-AGE'],
        [10, 'MIP-PATIENT-SEX'],
        [10, 'MIP-REPORTER-QUALIFICATION'],
        [10, 'MIP-REPORTER-COUNTRY'],
      ]);

      const cases = await db.getAll('cases');
      expect(cases).toHaveLength(18);
      expect(new Set(cases.map((c) => c.recordId)).size).toBe(18);
      expect(first.imported.recordIds).toHaveLength(16);
      expect(second.imported.recordIds).toHaveLength(2);

      const batches = await db.getAll('batches');
      expect(batches.map((b) => [b.batchId, b.fileName, b.storedCaseCount]).sort()).toEqual(
        [
          [first.imported.batchId, SAMPLE_FILES[0], 16],
          [second.imported.batchId, SAMPLE_FILES[1], 2],
        ].sort(),
      );
      for (const c of cases) {
        const step = first.imported.recordIds.includes(c.recordId) ? first : second;
        expect(c.batchId).toBe(step.imported.batchId);
      }

      for (const [reference, rows] of [
        ['DSS-0001', [2, 3]],
        ['DSS-0011', [13, 14]],
      ] as const) {
        const same = cases.filter((c) => c.caseReference.text === reference);
        expect(same.map((c) => c.rowNumber).sort((x, y) => x - y)).toEqual(rows);
        expect(same.map((c) => c.recordId).sort()).toEqual(
          [idOf([1, rows[0]]), idOf([1, rows[1]])].sort(),
        );
      }
      // The DSS-0011 records differ in their other signals; the DSS-0001 records do not.
      const f1 = caseAt(cases, idOf([1, 13]));
      const f2 = caseAt(cases, idOf([1, 14]));
      expect(f1.source.suspects[0]?.name.text).toBe('Kalverin');
      expect(f2.source.suspects[0]?.name.text).toBe('Lumexadol');
      expect(caseAt(cases, idOf([1, 2])).source).toEqual(caseAt(cases, idOf([1, 3])).source);
    },
    TIMEOUT_MS,
  );

  it(
    'each screening run compares every required pair and lists exactly the documented pairs',
    async () => {
      const db = await fresh.open();
      const { steps, keyOf, pairsOf } = await importAndScreen(db);
      const [first, second] = steps;
      // Run 1: 16 new records, 16 x 15 / 2 = 120 pairs. Run 2: 1 new-new + 2 x 16 = 33 pairs.
      expect(first.run).toMatchObject({
        scopeKind: 'batch',
        batchId: first.imported.batchId,
        pairsCompared: 120,
        expectedPairs: 120,
        candidateCount: 7,
      });
      expect(second.run).toMatchObject({
        scopeKind: 'batch',
        batchId: second.imported.batchId,
        pairsCompared: 33,
        expectedPairs: 33,
        candidateCount: 2,
      });
      for (const [index, step] of steps.entries()) {
        const run = (index + 1) as 1 | 2;
        const pairs = await pairsOf(step.run);
        expect(pairs.every((p) => p.kind === 'candidate' && p.listed)).toBe(true);
        expect(pairs.map((p) => p.pairKey).sort()).toEqual(
          LISTED.filter((g) => g.run === run)
            .map(keyOf)
            .sort(),
        );
      }
      const pairs2 = await pairsOf(second.run);
      expect(pairs2.every((p) => p.relationship === 'Cross_Import')).toBe(true);
      expect(await db.count('screeningRuns')).toBe(2);
    },
    TIMEOUT_MS,
  );

  it(
    'every documented listed pair has the golden outcomes, credits, scores, band, caps, and listing',
    async () => {
      const db = await fresh.open();
      const { steps, keyOf } = await importAndScreen(db);
      for (const g of LISTED) {
        const run = steps[g.run - 1]?.run;
        if (run === undefined) throw new Error('run missing');
        const stored = await db.get('candidatePairs', [run.screeningRunId, keyOf(g)]);
        if (stored === undefined) throw new Error(`pair ${g.pair} not stored`);
        expect(stored.relationship, g.pair).toBe(g.relationship);
        expect(stored.kind, g.pair).toBe('candidate');
        expectGolden(g, storedActual(stored));
        if (g.conflictRetention) {
          expect(stored.retentionReason?.text, g.pair).toBe(RETENTION_TEXT[g.pair]);
        } else {
          expect(stored.retentionReason, g.pair).toBeUndefined();
        }
      }
    },
    TIMEOUT_MS,
  );

  it(
    'pairs the rules do not list are checked through direct core comparison and are absent from the runs',
    async () => {
      const db = await fresh.open();
      const { steps, idOf, keyOf, pairsOf } = await importAndScreen(db);
      const cases = await db.getAll('cases');
      const stored = [...(await pairsOf(steps[0].run)), ...(await pairsOf(steps[1].run))];
      for (const g of NOT_LISTED) {
        expect(stored.some((p) => p.pairKey === keyOf(g))).toBe(false);
        const results = comparePair(
          toComparable(caseAt(cases, idOf(g.a)), cfg),
          toComparable(caseAt(cases, idOf(g.b)), cfg),
          cfg,
        );
        const score = scoreOutcomes(results, cfg);
        const band = assignBand(score, results, cfg);
        const listing = decideListing(score, results, cfg);
        expectGolden(g, {
          signals: results,
          similarityTenths: score.similarityTenths,
          prePenaltyTenths: score.prePenaltyTenths,
          coverage: score.coverage,
          limitedInformation: score.limitedInformation,
          band: band.band,
          uncappedBand: band.uncappedBand,
          caps: band.appliedCaps.map((c) => c.signal),
          listed: listing.listed,
          conflictRetention: listing.conflictRetention,
          sharedReference: listing.sharedReference,
        });
      }
    },
    TIMEOUT_MS,
  );

  it(
    'blank values give Missing and Explicit_Unknown_Values give Unknown_Stated, with their own reasons',
    async () => {
      const db = await fresh.open();
      const { steps, keyOf } = await importAndScreen(db);
      const reasons = async (pair: string) => {
        const g = LISTED.find((x) => x.pair === pair);
        if (g === undefined) throw new Error('golden pair missing');
        const p = await db.get('candidatePairs', [steps[0].run.screeningRunId, keyOf(g)]);
        return p?.signals.map((s) => [s.signal, s.absentReason ?? null]);
      };
      const absent = ['ageGroup', 'sex', 'onsetDate', 'otherDates', 'reporterContext', 'narrative'];
      const expected = (reason: string) =>
        SIGNAL_ORDER.map((s) => [s, absent.includes(s) ? reason : null]);
      expect(await reasons('E1')).toEqual(expected('blank'));
      expect(await reasons('E2')).toEqual(expected('stated-unknown'));
    },
    TIMEOUT_MS,
  );

  it(
    'same-meaning product names with different spelling receive no terminology equivalence',
    async () => {
      const db = await fresh.open();
      const { steps, keyOf } = await importAndScreen(db);
      const byPair = async (pair: string) => {
        const g = LISTED.find((x) => x.pair === pair);
        if (g === undefined) throw new Error('golden pair missing');
        const p = await db.get('candidatePairs', [steps[1].run.screeningRunId, keyOf(g)]);
        const products = p?.signals.find((s) => s.signal === 'suspectProducts');
        if (products === undefined) throw new Error('no product signal');
        return products;
      };
      const g = await byPair('G');
      expect([g.outcome, g.credit, g.method]).toEqual(['No_Match', 0, 'levenshtein']);
      expect(g.items).toEqual([
        {
          outcome: 'no-counterpart',
          a: 'quorvafen',
          fieldA: 'suspect_1_name',
          sourceA: 'Quorvafen',
        },
        {
          outcome: 'no-counterpart',
          b: 'kworvaphen',
          fieldB: 'suspect_1_name',
          sourceB: 'Kworvaphen',
        },
      ]);
      // Levenshtein distance 4 over 10 code points: similarity 0.6, below the 0.85 threshold.
      expect(levenshteinSimilarity('quorvafen', 'kworvaphen')).toBe(0.6);
      // The spelling-only variant of pair B is within the threshold (distance 1 of 10).
      const b = await byPair('B');
      expect(b.items?.map((i) => [i.outcome, i.similarity])).toEqual([['approximate', 0.9]]);
    },
    TIMEOUT_MS,
  );

  it(
    'screening leaves stored cases and evidence unchanged and creates no human or AI record',
    async () => {
      const db = await fresh.open();
      const { unchangedByScreening } = await importAndScreen(db);
      expect(unchangedByScreening).toEqual([true, true]);
      expect(await db.count('decisionEntries')).toBe(0);
      expect(await db.count('humanDecisions')).toBe(0);
      expect(await db.count('aiSuggestions')).toBe(0);
      expect(await db.count('reviewerComments')).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    'no persisted sample value matches a privacy pattern and nothing is redacted',
    async () => {
      const db = await fresh.open();
      await importAndScreen(db);
      const cases = await db.getAll('cases');
      const texts = cases.flatMap((c) =>
        sourceTexts({ caseReference: c.caseReference, source: c.source }),
      );
      expect(texts.length).toBeGreaterThan(18 * 20);
      for (const text of texts) {
        expect(screenValue('sample', text).matches).toEqual([]);
        expect(text).not.toBe('[REDACTED]');
      }
      expect(cases.every((c) => !JSON.stringify(c.source).includes('"redacted":true'))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'two full screening runs with the same input and configuration give identical results',
    async () => {
      const db = await fresh.open();
      const { steps, keyOf, pairsOf } = await importAndScreen(db);
      const h = screeningHarness(db, { idStart: 0x300000 });
      const runs: ScreeningRun[] = [];
      for (let i = 0; i < 2; i += 1) {
        const outcome = await h.service.startFullScreeningRun();
        if (outcome.kind !== 'committed') throw new Error('full run not committed');
        runs.push(outcome.run);
      }
      const [r1, r2] = runs;
      if (r1 === undefined || r2 === undefined) throw new Error('two runs expected');
      // 18 records: 18 x 17 / 2 = 153 pairs; the same 9 documented pairs are listed.
      expect(r1).toMatchObject({ scopeKind: 'full', pairsCompared: 153, candidateCount: 9 });
      const full1 = await pairsOf(r1);
      const full2 = await pairsOf(r2);
      expect(full1.map((p) => p.pairKey).sort()).toEqual(LISTED.map(keyOf).sort());
      const byKey = (pairs: StoredCandidatePair[]) =>
        Object.fromEntries(pairs.map((p) => [p.pairKey, pairContent(p)]));
      expect(byKey(full2)).toEqual(byKey(full1));
      const batch = [...(await pairsOf(steps[0].run)), ...(await pairsOf(steps[1].run))];
      expect(byKey(batch)).toEqual(byKey(full1));
    },
    TIMEOUT_MS,
  );
});

describe('public/samples/README.md', () => {
  // Runs of spaces are collapsed so that Markdown table padding (e.g. from Prettier) does not matter.
  const readme = readFileSync(path.join(root, 'public/samples/README.md'), 'utf8').replace(
    / {2,}/g,
    ' ',
  );

  it('states that all content is invented and that results are rule output only', () => {
    expect(readme).toContain(
      'Every case, person, product, reporter, and narrative in these files is invented.',
    );
    expect(readme).toContain('not a clinically validated or regulatory-approved');
    expect(readme).toContain(`Reference_Date: ${DOCUMENTED_REFERENCE_DATE}`);
    for (const name of SAMPLE_FILES) expect(readme).toContain(name);
  });

  it('documents exactly the golden expectations of this test', () => {
    for (const g of [...LISTED, ...NOT_LISTED]) {
      const summary = `| ${g.pair} | ${g.references} | ${g.relationship} | ${points(g.similarityTenths)} | ${points(g.prePenaltyTenths)} | ${g.coverage} | ${BAND_LABEL[g.band]} | ${BAND_LABEL[g.uncappedBand]} | ${yesNo(g.listed)} | ${yesNo(g.conflictRetention)} |`;
      expect(readme, `summary row of pair ${g.pair}`).toContain(summary);
      const outcomes = `| ${g.pair} | ${g.outcomes.join(' | ')} |`;
      expect(readme, `outcome row of pair ${g.pair}`).toContain(outcomes);
    }
  });
});
