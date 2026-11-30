// @vitest-environment node
// Task 16.1: golden integration test of the remaining intake sample files in public/samples/
// (INT-10.1 to INT-10.8, ADS-16.9).
//
// Every file is read from disk and imported with the real ImportService (real parser, privacy
// screener, normalizer, and validator; fake-indexeddb and the real runWrite). The expected
// values below are literals derived by hand from the validation configuration, the privacy
// patterns, and the intake limits, and then compared with the measured outcome. None is
// produced by the code under test during the assertions. Test output never prints source text.
//
// Shipped files are read from public/samples. Inputs that cannot be shipped portably
// (an unreadable file and a file over the 2 MB limit) are generated inside this test and are
// marked "generated" in the test names and in the README. Every case is invented.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INTAKE_LIMITS, requiredHeaders } from '../../src/core/intake/columns.ts';
import { parseCaseFile } from '../../src/core/intake/parse.ts';
import { REDACTED_PLACEHOLDER, screenRow, screenValue } from '../../src/core/privacy/screen.ts';
import type { StructuralReason } from '../../src/core/types.ts';
import { DEFAULT_VALIDATION_CONFIG_FILE } from '../../src/core/validation/config.ts';
import type { ImportOutcome } from '../../src/services/import-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import {
  REFERENCE_DATE,
  dumpStores,
  fakeFile,
  importHarness,
  serializedStores,
} from '../support/import.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 60_000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const VALIDATION_FILE = 'intake-sample-1-validation-categories.csv';
const PRIVACY_FILE = 'intake-sample-2-privacy-examples.csv';
const DUPLICATE_FILES = [
  'duplicate-sample-set-1-first-import.csv',
  'duplicate-sample-set-2-second-import.csv',
] as const;
/** Shipped Structural_Rejection examples and the single reason each must give. */
const SHIPPED_STRUCTURAL: readonly (readonly [string, StructuralReason])[] = [
  ['intake-structural-1-not-csv.csv', 'not-csv'],
  ['intake-structural-2-invalid-utf8.csv', 'invalid-utf8'],
  ['intake-structural-3-missing-header.csv', 'missing-required-header'],
  ['intake-structural-4-unrecognised-header.csv', 'unrecognised-header'],
  ['intake-structural-5-duplicated-header.csv', 'duplicated-header'],
  ['intake-structural-6-too-many-rows.csv', 'too-many-rows'],
];
const NEW_FILES = [VALIDATION_FILE, PRIVACY_FILE, ...SHIPPED_STRUCTURAL.map(([name]) => name)];

function sampleBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(path.join(root, 'public/samples', name)));
}

type Committed = Extract<ImportOutcome, { kind: 'committed' }>;

async function importBytes(
  harness: ReturnType<typeof importHarness>,
  name: string,
  content: Uint8Array,
  options: { size?: number; fail?: boolean } = {},
): Promise<{ outcome: Committed; reads: () => number }> {
  const file = fakeFile(name, content, options);
  const outcome = await harness.service.importCaseFile({ file, referenceDate: REFERENCE_DATE });
  if (outcome.kind !== 'committed') throw new Error(`${name}: ${outcome.kind}`);
  return { outcome, reads: () => file.reads };
}

/** Sorted "RULE:Severity" labels of the Findings of one Case_Reference in an Import_Report. */
function findingsOf(outcome: Committed, caseReference: string): string[] {
  return outcome.report.rowFindings
    .filter((f) => f.caseReference === caseReference)
    .map((f) => `${f.ruleId}:${f.severity}`)
    .sort();
}

function sorted(labels: readonly string[]): string[] {
  return [...labels].sort();
}

async function expectNothingStoredButReport(db: PnssfDatabase): Promise<void> {
  const stores = await dumpStores(db);
  expect(stores.cases).toHaveLength(0);
  expect(stores.batches).toHaveLength(0);
  expect(stores.validationRuns).toHaveLength(0);
  expect(stores.findings).toHaveLength(0);
  expect(stores.importReports).toHaveLength(1);
}

describe('new sample files: shape and privacy of the files themselves', () => {
  it('every new file is within the limits, has a clean file name, and contains no run of nine digits', () => {
    for (const name of NEW_FILES) {
      const bytes = sampleBytes(name);
      expect(bytes.byteLength, name).toBeLessThanOrEqual(DEFAULT_INTAKE_LIMITS.maxBytes);
      expect([bytes[0], bytes[1], bytes[2]], name).not.toEqual([0xef, 0xbb, 0xbf]);
      expect(screenValue('file name', name).matches, name).toEqual([]);
      if (name !== 'intake-structural-2-invalid-utf8.csv') {
        expect(/\d{9}/.test(readFileSync(path.join(root, 'public/samples', name), 'utf8'))).toBe(
          false,
        );
      }
    }
  });
});

describe('validation examples (intake-sample-1-validation-categories.csv)', () => {
  it(
    'imports three cases with the documented Findings per case',
    async () => {
      const db = await fresh.open();
      const { outcome } = await importBytes(
        importHarness(db),
        VALIDATION_FILE,
        sampleBytes(VALIDATION_FILE),
      );
      expect(outcome.writeKind).toBe('import');
      expect(outcome.report.structuralRejections).toEqual([]);
      expect(outcome.report.referenceDate).toBe('2026-11-02');
      expect(outcome.report.counts).toEqual({
        rowsRead: 3,
        casesStored: 3,
        casesRejected: 0,
        rowsUnparseable: 0,
        findingsBySeverity: { Error: 11, Warning: 10, Information: 11 },
      });
      expect(findingsOf(outcome, 'VAL-0001')).toEqual(
        sorted([
          'DATE-FORMAT:Error',
          'NORMALIZATION-FAILED:Warning',
          'DATE-SEQ-AFTER-REFERENCE:Warning',
          'DATE-SEQ-AFTER-REFERENCE:Warning',
          'DATE-SEQ-AFTER-REFERENCE:Warning',
          'DATE-SEQ-STOP-BEFORE-START:Warning',
          'DATE-SEQ-ONSET-BEFORE-START:Warning',
          'DATE-SEQ-RECEIPT-BEFORE-ONSET:Information',
          'BLANK-OUTCOME:Warning',
        ]),
      );
      expect(findingsOf(outcome, 'VAL-0002')).toEqual(
        sorted([
          'CV-REPORT-TYPE:Error',
          'CV-SERIOUSNESS:Error',
          'CV-PATIENT-AGE-UNIT:Error',
          'CV-PATIENT-SEX:Error',
          'CV-REPORTER-QUALIFICATION:Error',
          'CV-REPORTER-COUNTRY:Error',
          'CV-OUTCOME:Error',
        ]),
      );
      expect(findingsOf(outcome, 'VAL-0003')).toEqual(
        sorted([
          'MIP-PATIENT-AGE:Error',
          'MIP-PATIENT-SEX:Error',
          'MIP-REPORTER-COUNTRY:Error',
          'UNKNOWN-STATED:Information',
          'UNKNOWN-STATED:Information',
          'UNKNOWN-STATED:Information',
          'BLANK-DOSE:Warning',
          'BLANK-ONSET:Warning',
          'BLANK-NARRATIVE:Warning',
          'DATE-PARTIAL:Information',
          'DATE-PARTIAL:Information',
          'BLANK-CONCOMITANT:Information',
          'BLANK-LAB:Information',
          'BLANK-LAB:Information',
          'BLANK-LAB:Information',
          'BLANK-LAB:Information',
        ]),
      );
      const dateFields = outcome.report.rowFindings
        .filter((f) => f.ruleId === 'DATE-FORMAT' || f.ruleId === 'NORMALIZATION-FAILED')
        .map((f) => `${f.ruleId}:${f.field}`)
        .sort();
      expect(dateFields).toEqual(['DATE-FORMAT:lab_1_date', 'NORMALIZATION-FAILED:lab_1_date']);
      // A validation Finding never blocks storage.
      expect((await dumpStores(db)).cases).toHaveLength(3);
    },
    TIMEOUT_MS,
  );
});

describe('Sample_Dataset coverage (INT-10.1, INT-10.2, INT-10.5, INT-10.8)', () => {
  it(
    'stores at least 20 invented cases and triggers every rule category of the Severity_Configuration',
    async () => {
      const db = await fresh.open();
      const harness = importHarness(db);
      const triggered = new Set<string>();
      let stored = 0;
      const perFile = new Map<string, Set<string>>();
      for (const name of [...DUPLICATE_FILES, VALIDATION_FILE, PRIVACY_FILE]) {
        const { outcome } = await importBytes(harness, name, sampleBytes(name));
        stored += outcome.report.counts.casesStored;
        const ids = new Set(outcome.report.rowFindings.map((f) => f.ruleId));
        perFile.set(name, ids);
        for (const id of ids) triggered.add(id);
      }
      // 16 + 2 (Duplicate_Sample_Set) + 3 (validation) + 2 stored of 3 rows (privacy).
      expect(stored).toBe(23);
      expect(stored).toBeGreaterThanOrEqual(20);
      expect((await dumpStores(db)).cases).toHaveLength(23);

      // Rule categories: the families of rule IDs in the Severity_Configuration.
      const categories: Record<string, (id: string) => boolean> = {
        Minimum_Information_Profile: (id) => id.startsWith('MIP-'),
        'Blank optional field': (id) => id.startsWith('BLANK-'),
        Explicit_Unknown_Value: (id) => id === 'UNKNOWN-STATED',
        'Partial date': (id) => id === 'DATE-PARTIAL',
        'Date format': (id) => id === 'DATE-FORMAT',
        'Date sequence': (id) => id.startsWith('DATE-SEQ-'),
        'Controlled value': (id) => id.startsWith('CV-'),
        'Repeated Case_Reference (import)': (id) => id === 'IMPORT-DUP-REFERENCE',
        'Privacy redaction (import)': (id) => id === 'PRIVACY-WEAK-REDACTED',
        'Normalization failure (import)': (id) => id === 'NORMALIZATION-FAILED',
      };
      const configured = DEFAULT_VALIDATION_CONFIG_FILE.rules.map((rule) => rule.id);
      for (const id of configured) {
        expect(
          Object.values(categories).some((matches) => matches(id)),
          `rule ${id} belongs to a documented category`,
        ).toBe(true);
      }
      for (const [label, matches] of Object.entries(categories)) {
        const ids = configured.filter(matches);
        expect(ids.length, label).toBeGreaterThan(0);
        expect(
          ids.some((id) => triggered.has(id)),
          `category ${label} is triggered`,
        ).toBe(true);
      }
      // Measured result: every individual configured rule is triggered by the shipped files.
      expect(configured.filter((id) => !triggered.has(id))).toEqual([]);

      // INT-10.8: a repeated Case_Reference; INT-10.5: partial dates and Explicit_Unknown_Values,
      // in the Duplicate_Sample_Set and again in the validation example file.
      expect(perFile.get(DUPLICATE_FILES[0])?.has('IMPORT-DUP-REFERENCE')).toBe(true);
      for (const name of [DUPLICATE_FILES[0], DUPLICATE_FILES[1], VALIDATION_FILE]) {
        expect(
          perFile.get(name)?.has('DATE-PARTIAL') || perFile.get(name)?.has('UNKNOWN-STATED'),
        ).toBe(true);
      }
      expect(perFile.get(VALIDATION_FILE)?.has('DATE-PARTIAL')).toBe(true);
      expect(perFile.get(VALIDATION_FILE)?.has('UNKNOWN-STATED')).toBe(true);
      expect(perFile.get(DUPLICATE_FILES[0])?.has('UNKNOWN-STATED')).toBe(true);
      expect(perFile.get(DUPLICATE_FILES[1])?.has('DATE-PARTIAL')).toBe(true);
    },
    TIMEOUT_MS,
  );
});

describe('privacy examples (intake-sample-2-privacy-examples.csv)', () => {
  it('the screener classifies the three rows as benign, weak, and strong', () => {
    const parsed = parseCaseFile(sampleBytes(PRIVACY_FILE), PRIVACY_FILE, DEFAULT_INTAKE_LIMITS);
    if (parsed.kind !== 'rows') throw new Error(parsed.reasons.join(', '));
    expect(parsed.header).toEqual(requiredHeaders());
    expect(parsed.rowErrors).toEqual([]);
    expect(parsed.rows.map((r) => r.values.case_reference)).toEqual([
      'PRV-0001',
      'PRV-0002',
      'PRV-0003',
    ]);
    const [benign, weak, strong] = parsed.rows.map((r) => screenRow(r.values));
    expect(benign?.status).toBe('accepted');
    expect(benign?.matches).toEqual([]);
    expect(weak?.status).toBe('accepted');
    expect(weak?.matches).toEqual([
      { field: 'narrative', category: 'personal-name-like', strength: 'weak' },
    ]);
    expect(strong?.status).toBe('rejected');
    expect(strong?.matches).toEqual([
      { field: 'narrative', category: 'email-like', strength: 'strong' },
    ]);
  });

  it(
    'imports: benign accepted unchanged, weak value replaced, strong row rejected and not stored',
    async () => {
      const db = await fresh.open();
      const { outcome } = await importBytes(
        importHarness(db),
        PRIVACY_FILE,
        sampleBytes(PRIVACY_FILE),
      );
      expect(outcome.writeKind).toBe('import');
      expect(outcome.report.structuralRejections).toEqual([]);
      expect(outcome.report.counts).toEqual({
        rowsRead: 3,
        casesStored: 2,
        casesRejected: 1,
        rowsUnparseable: 0,
        findingsBySeverity: { Error: 1, Warning: 1, Information: 0 },
      });
      // Benign control: no Finding at all, no privacy rejection.
      expect(findingsOf(outcome, 'PRV-0001')).toEqual([]);
      // Weak match: one Warning on the narrative.
      expect(findingsOf(outcome, 'PRV-0002')).toEqual(['PRIVACY-WEAK-REDACTED:Warning']);
      const weakFinding = outcome.report.rowFindings.find((f) => f.caseReference === 'PRV-0002');
      expect(weakFinding?.field).toBe('narrative');
      expect(weakFinding?.rowNumber).toBe(3);
      // Strong match: one Error on row 4, identified by row number only.
      const strongFindings = outcome.report.rowFindings.filter(
        (f) => f.ruleId === 'PRIVACY-STRONG-REJECTED',
      );
      expect(strongFindings).toHaveLength(1);
      expect(strongFindings[0]).toMatchObject({
        rowNumber: 4,
        caseReference: null,
        severity: 'Error',
        field: 'narrative',
      });

      const stores = { cases: await db.getAll('cases') };
      expect(stores.cases.map((c) => c.caseReference.text).sort()).toEqual([
        'PRV-0001',
        'PRV-0002',
      ]);
      const byReference = (reference: string) =>
        stores.cases.find((c) => c.caseReference.text === reference);
      const benignText = readFileSync(path.join(root, 'public/samples', PRIVACY_FILE), 'utf8')
        .split('\n')[1]
        ?.split(',')
        .slice(24)
        .join(',');
      expect(byReference('PRV-0001')?.source.narrative.redacted).toBe(false);
      expect(byReference('PRV-0001')?.source.narrative.text).toBe(benignText);
      expect(byReference('PRV-0002')?.source.narrative.redacted).toBe(true);
      expect(byReference('PRV-0002')?.source.narrative.text).toBe(REDACTED_PLACEHOLDER);

      // No flagged text anywhere in the store or the report (checked without printing it).
      const serialized = await serializedStores(db);
      const reportText = JSON.stringify(outcome.report);
      for (const secret of ['not-a-real-person', 'example.invalid', 'Fakename', 'Placeholder']) {
        expect(
          serialized.includes(secret),
          `store contains flagged text (${secret.length} chars)`,
        ).toBe(false);
        expect(
          reportText.includes(secret),
          `report contains flagged text (${secret.length} chars)`,
        ).toBe(false);
      }
      expect(serialized.includes('PRV-0003')).toBe(false);
    },
    TIMEOUT_MS,
  );
});

describe('Structural_Rejection examples (INT-10.3)', () => {
  it.each(SHIPPED_STRUCTURAL)(
    'shipped file %s is rejected as a whole with the single reason %s',
    async (name, reason) => {
      const db = await fresh.open();
      const { outcome } = await importBytes(importHarness(db), name, sampleBytes(name));
      expect(outcome.writeKind).toBe('import-report');
      expect(outcome.batchId).toBeNull();
      expect(outcome.recordIds).toEqual([]);
      expect(outcome.report.structuralRejections.map((r) => r.reason)).toEqual([reason]);
      expect(outcome.report.counts).toEqual({
        rowsRead: 0,
        casesStored: 0,
        casesRejected: 0,
        rowsUnparseable: 0,
        findingsBySeverity: { Error: 0, Warning: 0, Information: 0 },
      });
      expect(outcome.report.rowFindings).toEqual([]);
      await expectNothingStoredButReport(db);
    },
    TIMEOUT_MS,
  );

  it('the shipped too-many-rows file holds exactly one row more than the limit', () => {
    const text = readFileSync(
      path.join(root, 'public/samples/intake-structural-6-too-many-rows.csv'),
      'utf8',
    );
    const lines = text.split('\n').filter((line) => line !== '');
    expect(lines.length - 1).toBe(DEFAULT_INTAKE_LIMITS.maxRows + 1);
    // Boundary (generated): the same content cut to the limit is read as rows.
    const atLimit = new TextEncoder().encode(
      lines.slice(0, 1 + DEFAULT_INTAKE_LIMITS.maxRows).join('\n') + '\n',
    );
    const parsed = parseCaseFile(atLimit, 'at-limit.csv', DEFAULT_INTAKE_LIMITS);
    expect(parsed.kind).toBe('rows');
    if (parsed.kind === 'rows') expect(parsed.rows).toHaveLength(DEFAULT_INTAKE_LIMITS.maxRows);
  });

  it(
    'generated: an unreadable file is rejected with the reason unreadable',
    async () => {
      const db = await fresh.open();
      const { outcome } = await importBytes(
        importHarness(db),
        'generated-unreadable.csv',
        new Uint8Array(),
        {
          fail: true,
        },
      );
      expect(outcome.report.structuralRejections.map((r) => r.reason)).toEqual(['unreadable']);
      expect(JSON.stringify(outcome.report).includes('NotReadableError')).toBe(false);
      await expectNothingStoredButReport(db);
    },
    TIMEOUT_MS,
  );

  it(
    'generated: a file over the 2 MB limit is rejected from its size without being read',
    async () => {
      const db = await fresh.open();
      const big = new Uint8Array(DEFAULT_INTAKE_LIMITS.maxBytes + 1).fill(0x41);
      const { outcome, reads } = await importBytes(
        importHarness(db),
        'generated-too-large.csv',
        big,
      );
      expect(outcome.report.structuralRejections.map((r) => r.reason)).toEqual(['too-large']);
      expect(reads()).toBe(0);
      await expectNothingStoredButReport(db);
    },
    TIMEOUT_MS,
  );

  it(
    'generated: a file whose name does not end in .csv is rejected with the reason not-csv',
    async () => {
      const db = await fresh.open();
      const { outcome } = await importBytes(
        importHarness(db),
        'generated-cases.txt',
        sampleBytes(VALIDATION_FILE),
      );
      expect(outcome.report.structuralRejections.map((r) => r.reason)).toEqual(['not-csv']);
      await expectNothingStoredButReport(db);
    },
    TIMEOUT_MS,
  );
});

describe('public/samples/README.md (INT-10.6, INT-10.7)', () => {
  const readme = readFileSync(path.join(root, 'public/samples/README.md'), 'utf8').replace(
    / {2,}/g,
    ' ',
  );

  it('documents every new file and states that all content is invented', () => {
    for (const name of NEW_FILES) expect(readme, name).toContain(name);
    expect(readme).toContain('All content is invented.');
    expect(readme).toContain('generated by the automated test');
  });

  it('documents the verified outcomes of the new files', () => {
    expect(readme).toContain(
      '| `intake-sample-1-validation-categories.csv` | 3 | 3 | 0 | 11 | 10 | 11 |',
    );
    expect(readme).toContain('| `intake-sample-2-privacy-examples.csv` | 3 | 2 | 1 | 1 | 1 | 0 |');
    for (const [name, reason] of SHIPPED_STRUCTURAL) {
      expect(readme, name).toContain(`\`${name}\``);
      expect(readme, reason).toContain(`\`${reason}\``);
    }
    expect(readme).toContain('`unreadable`');
    expect(readme).toContain('`too-large`');
  });
});
