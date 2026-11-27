// @vitest-environment node
// Property-based tests for the ImportService (task 9.1; design Properties 33, 43, 44).
// Every run uses its own fresh in-memory IndexedDB (fake-indexeddb) and inspects the
// actual persisted records of every store, not only the service result. All generated
// rows, references, file names, and planted identifier-like strings are invented; the
// planted strings come from the synthetic privacy corpus and are used only when the
// unchanged privacy screener actually flags them (checked first).
//
// Reproduction: fast-check reports the seed and the counterexample path of any failure;
// rerun with fc.assert(..., { seed, path }) to replay it exactly. Storage properties use
// exactly 100 runs (design, Testing Strategy).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_INTAKE_LIMITS } from '../../src/core/intake/columns.ts';
import { structuralRejectionText } from '../../src/core/intake/import-diagnostics.ts';
import { STRUCTURAL_REASONS } from '../../src/core/intake/parse.ts';
import { screenValue } from '../../src/core/privacy/screen.ts';
import type {
  Finding,
  ImportBatch,
  ImportReport,
  IntakeLimits,
  SourceValue,
  StoredCase,
  StructuralReason,
} from '../../src/core/types.ts';
import type { ImportOutcome } from '../../src/services/import-service.ts';
import {
  openPnssfDatabase,
  type PnssfDatabase,
  type PnssfStoreName,
} from '../../src/storage/index.ts';
import { REQUIRED_HEADERS, SYNTHETIC_ROW, concatBytes, utf8 } from '../support/case-file.ts';
import {
  ALL_HEADERS,
  REFERENCE_DATE,
  containsText,
  csvFile,
  csvLine,
  dumpStores,
  fakeFile,
  fileText,
  importHarness,
  serializedStores,
  storeRevision,
} from '../support/import.ts';
import '../support/storage.ts';
const NUM_RUNS = 100;
const TIMEOUT_MS = 120_000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
type Committed = Extract<ImportOutcome, { kind: 'committed' }>;
function mustCommit(outcome: ImportOutcome): Committed {
  if (outcome.kind !== 'committed') throw new Error(`expected committed, got ${outcome.kind}`);
  return outcome;
}
/** Runs `work` against its own fresh, empty Local_Store. */
async function withFreshDb<T>(work: (db: PnssfDatabase) => Promise<T>): Promise<T> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const db = await openPnssfDatabase();
  try {
    return await work(db);
  } finally {
    db.close();
    vi.unstubAllGlobals();
  }
}
const STRONG_TEXTS = ['contact demo.person@example.invalid', 'DOB: 1900-01-01', '+00 000 000 0000'];
const WEAK_TEXT = 'Seen at the clinic by Reviewer Alpha';
/** An earlier committed import, used to show that later imports never overwrite it. */
async function seedEarlierImport(db: PnssfDatabase): Promise<Record<PnssfStoreName, unknown[]>> {
  mustCommit(
    await importHarness(db, { idStart: 0x10_0000 }).service.importCaseFile({
      file: csvFile([{ ...SYNTHETIC_ROW, case_reference: 'SYN-0001' }], 'earlier.csv'),
      referenceDate: REFERENCE_DATE,
    }),
  );
  return dumpStores(db);
}
function expectEarlierUnchanged(
  before: Record<string, unknown[]>,
  after: Record<string, unknown[]>,
) {
  for (const store of ['batches', 'cases', 'importReports', 'validationRuns', 'findings']) {
    for (const item of before[store] ?? []) expect(after[store]).toContainEqual(item);
  }
}
// ---------------------------------------------------------------------------
// Property 43
// ---------------------------------------------------------------------------
type RowSpec =
  | { kind: 'valid'; ref: string; variant: 'plain' | 'blank' | 'unknown' }
  | { kind: 'weak'; ref: string }
  | { kind: 'strong'; ref: string; text: string; field: 'narrative' | 'reporter_country' }
  | { kind: 'malformed' }
  | { kind: 'short' }
  | { kind: 'empty' };
const reference = fc.constantFrom('SYN-0001', 'SYN-0002', 'SYN-0003', 'DEMO-2026-0007');
const rowSpec: fc.Arbitrary<RowSpec> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('valid' as const),
      ref: reference,
      variant: fc.constantFrom('plain' as const, 'blank' as const, 'unknown' as const),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('weak' as const), ref: reference }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('strong' as const),
      ref: reference,
      text: fc.constantFrom(...STRONG_TEXTS),
      field: fc.constantFrom('narrative' as const, 'reporter_country' as const),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'malformed' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'short' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'empty' as const }) },
);
function specLine(spec: RowSpec): string {
  const base = { ...SYNTHETIC_ROW };
  switch (spec.kind) {
    case 'valid': {
      const values: Record<string, string> = { ...base, case_reference: spec.ref };
      if (spec.variant === 'blank')
        Object.assign(values, { suspect_1_dose: '', narrative: '', concomitant_1_name: '' });
      if (spec.variant === 'unknown')
        Object.assign(values, {
          outcome: 'unknown',
          patient_sex: 'not reported',
          suspect_1_dose: 'Not known',
        });
      return csvLine(REQUIRED_HEADERS, values);
    }
    case 'weak':
      return csvLine(REQUIRED_HEADERS, { ...base, case_reference: spec.ref, narrative: WEAK_TEXT });
    case 'strong':
      return csvLine(REQUIRED_HEADERS, {
        ...base,
        case_reference: spec.ref,
        [spec.field]: spec.text,
      });
    case 'malformed':
      return csvLine(REQUIRED_HEADERS, { ...base, case_reference: 'MARK' }).replace(
        '"MARK"',
        'SYN"bad',
      );
    case 'short':
      return 'only,three,values';
    case 'empty':
      return '';
  }
}
function category(spec: RowSpec): 'stored' | 'rejected' | 'unparseable' {
  if (spec.kind === 'valid' || spec.kind === 'weak') return 'stored';
  return spec.kind === 'strong' ? 'rejected' : 'unparseable';
}
describe('ImportService properties', () => {
  // Feature: advanced-duplicate-screening, Property 43: Import accounting and record identity
  // Validates: INT-1.1, INT-1.2, INT-1.4, INT-1.8, INT-3.11, ADS-1.1, ADS-1.2
  it(
    'P43: every row is in exactly one category, the counts hold, and every stored case has its own Record_ID and the one new Batch_ID',
    async () => {
      const branches = { withStored: 0, noneStored: 0, repeated: 0, rejected: 0, unparseable: 0 };
      await fc.assert(
        fc.asyncProperty(
          fc.array(rowSpec, { maxLength: 10 }),
          fc.boolean(),
          async (specs, seeded) => {
            await withFreshDb(async (db) => {
              const before = seeded ? await seedEarlierImport(db) : null;
              const revisionBefore = (await storeRevision(db)) ?? -1;
              const casesBefore = before?.cases.length ?? 0;
              const { service, ids } = importHarness(db);
              const file = fakeFile(
                'generated.csv',
                fileText(REQUIRED_HEADERS, specs.map(specLine)),
              );
              const outcome = mustCommit(
                await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
              );
              const dump = await dumpStores(db);
              const rows = specs.map((spec, index) => ({
                spec,
                rowNumber: index + 2,
                category: category(spec),
              }));
              const stored = rows.filter((r) => r.category === 'stored');
              const rejected = rows.filter((r) => r.category === 'rejected');
              const unparseable = rows.filter((r) => r.category === 'unparseable');
              // 1, 8: exact accounting, agreeing with the persisted cases.
              const { counts } = outcome.report;
              expect(counts).toMatchObject({
                rowsRead: specs.length,
                casesStored: stored.length,
                casesRejected: rejected.length,
                rowsUnparseable: unparseable.length,
              });
              expect(counts.rowsRead).toBe(
                counts.casesStored + counts.casesRejected + counts.rowsUnparseable,
              );
              const newCases = (dump.cases as StoredCase[]).filter(
                (c) => c.batchId === outcome.batchId,
              );
              expect(dump.cases).toHaveLength(
                casesBefore + (stored.length > 0 ? newCases.length : 0),
              );
              expect(await storeRevision(db)).toBe(revisionBefore + 1);
              // 2, 9: each row in exactly one category; rejected and unparseable rows are not cases.
              const reportOnly = outcome.report.rowFindings.filter((f) => f.recordId === null);
              for (const r of rows) {
                const own = reportOnly
                  .filter((f) => f.rowNumber === r.rowNumber)
                  .map((f) => f.ruleId);
                const asCase = newCases.filter((c) => c.rowNumber === r.rowNumber);
                if (r.category === 'stored') {
                  expect(asCase).toHaveLength(1);
                  expect(own).toEqual([]);
                } else {
                  expect(asCase).toHaveLength(0);
                  expect(own.length).toBeGreaterThan(0);
                  expect(new Set(own)).toEqual(
                    new Set([
                      r.category === 'rejected' ? 'PRIVACY-STRONG-REJECTED' : 'ROW-UNPARSEABLE',
                    ]),
                  );
                }
              }
              const storedFindings = dump.findings as Finding[];
              expect(storedFindings.some((f) => f.recordId === null)).toBe(false);
              const bySeverity = { Error: 0, Warning: 0, Information: 0 };
              for (const f of outcome.report.rowFindings) bySeverity[f.severity] += 1;
              expect(counts.findingsBySeverity).toEqual(bySeverity);
              if (stored.length === 0) {
                branches.noneStored += 1;
                expect(outcome).toMatchObject({
                  writeKind: 'import-report',
                  batchId: null,
                  recordIds: [],
                });
                expect(dump.batches).toHaveLength(before?.batches.length ?? 0);
                expect(dump.validationRuns).toHaveLength(before?.validationRuns.length ?? 0);
              } else {
                branches.withStored += 1;
                // 3, 4: unique Record_IDs, issued by the IdGenerator, not derived from references.
                const recordIds = newCases.map((c) => c.recordId);
                expect(new Set(recordIds).size).toBe(stored.length);
                expect([...recordIds].sort()).toEqual(
                  ids.issued.filter((id) => id.startsWith('rec_')).sort(),
                );
                for (const c of newCases) expect(c.recordId).not.toContain(c.caseReference.text);
                // 5: one new Import_Batch shared by every stored case.
                const batches = (dump.batches as ImportBatch[]).filter(
                  (b) => b.batchId === outcome.batchId,
                );
                expect(batches).toHaveLength(1);
                expect(dump.batches).toHaveLength((before?.batches.length ?? 0) + 1);
                expect(batches[0]?.storedCaseCount).toBe(stored.length);
                expect(batches[0]?.importReportId).toBe(outcome.report.reportId);
                // 6, 7: repeated references give a Warning on each affected row; separate records.
                const refCount = new Map<string, number>();
                for (const r of stored) {
                  const ref = (r.spec as { ref: string }).ref;
                  refCount.set(ref, (refCount.get(ref) ?? 0) + 1);
                }
                const expectedRepeated = stored
                  .filter((r) => (refCount.get((r.spec as { ref: string }).ref) ?? 0) > 1)
                  .map((r) => r.rowNumber);
                if (expectedRepeated.length > 0) branches.repeated += 1;
                const dupWarnings = storedFindings.filter(
                  (f) =>
                    f.ruleId === 'IMPORT-DUP-REFERENCE' &&
                    recordIds.includes(f.recordId as `rec_${string}`),
                );
                expect(dupWarnings.map((f) => f.rowNumber).sort()).toEqual(
                  [...expectedRepeated].sort(),
                );
                for (const w of dupWarnings) {
                  expect(w.recordId).toBe(
                    newCases.find((c) => c.rowNumber === w.rowNumber)?.recordId,
                  );
                  expect(w.severity).toBe('Warning');
                }
              }
              if (rejected.length > 0) branches.rejected += 1;
              if (unparseable.length > 0) branches.unparseable += 1;
              // 10: earlier stored data is unchanged.
              if (before !== null) expectEarlierUnchanged(before, dump);
            });
          },
        ),
        { numRuns: NUM_RUNS },
      );
      for (const [name, count] of Object.entries(branches)) expect(count, name).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
  // Feature: advanced-duplicate-screening, Property 44: Structurally rejected files store no case
  // (storage part, task 9.1; the core part is in parse-case-file.property.test.ts).
  // Validates: INT-1.3, ADS-1.1
  it(
    'P44: a structurally rejected file stores only its sanitized Import_Report, with counts of zero',
    async () => {
      type Fault =
        | 'name-not-csv'
        | 'too-large'
        | 'too-many-rows'
        | 'invalid-utf8'
        | 'missing-header'
        | 'unknown-header'
        | 'duplicated-header';
      const FAULTS: readonly Fault[] = [
        'name-not-csv',
        'too-large',
        'too-many-rows',
        'invalid-utf8',
        'missing-header',
        'unknown-header',
        'duplicated-header',
      ];
      const FAULT_REASON: Record<Fault, StructuralReason> = {
        'name-not-csv': 'not-csv',
        'too-large': 'too-large',
        'too-many-rows': 'too-many-rows',
        'invalid-utf8': 'invalid-utf8',
        'missing-header': 'missing-required-header',
        'unknown-header': 'unrecognised-header',
        'duplicated-header': 'duplicated-header',
      };
      const expectedReasons = (faults: ReadonlySet<Fault>): StructuralReason[] => {
        let present: Fault[] = [...faults];
        if (faults.has('too-large'))
          present = present.filter((f) => f === 'name-not-csv' || f === 'too-large');
        else if (faults.has('invalid-utf8'))
          present = present.filter((f) => f === 'name-not-csv' || f === 'invalid-utf8');
        const reasons = new Set(present.map((f) => FAULT_REASON[f]));
        return STRUCTURAL_REASONS.filter((reason) => reasons.has(reason));
      };
      const seen = new Set<StructuralReason>();
      const spec = fc.record({
        unreadable: fc.boolean(),
        faults: fc.subarray([...FAULTS], { minLength: 1 }),
        rows: fc.integer({ min: 2, max: 5 }),
        removed: fc.constantFrom(...REQUIRED_HEADERS.filter((n) => n !== 'case_reference')),
        unknown: fc.constantFrom(
          'reporter_email',
          'Case_Reference',
          'suspect_4_name',
          'Mrs Example',
        ),
        flaggedName: fc.boolean(),
        sizeReported: fc.constantFrom('actual' as const, 'zero' as const),
        seeded: fc.boolean(),
        token: fc.integer({ min: 1000, max: 9999 }),
      });
      await fc.assert(
        fc.asyncProperty(spec, async (s) => {
          await withFreshDb(async (db) => {
            const before = s.seeded ? await seedEarlierImport(db) : null;
            const revisionBefore = (await storeRevision(db)) ?? -1;
            const faults = new Set(s.faults);
            let header = [...REQUIRED_HEADERS];
            if (faults.has('missing-header')) header = header.filter((n) => n !== s.removed);
            if (faults.has('unknown-header')) header.push(s.unknown);
            if (faults.has('duplicated-header')) header.push('case_reference');
            const token = `zq-token-${s.token}`;
            const rows = Array.from({ length: s.rows }, (_, i) => ({
              ...SYNTHETIC_ROW,
              narrative: `${token} ${i}`,
            }));
            let bytes = utf8(
              fileText(
                header,
                rows.map((r) => csvLine(header, r)),
              ),
            );
            if (faults.has('invalid-utf8')) {
              const cut = bytes.length - 1;
              bytes = concatBytes(
                bytes.subarray(0, cut),
                new Uint8Array([0xff]),
                bytes.subarray(cut),
              );
            }
            const limits: IntakeLimits = {
              ...DEFAULT_INTAKE_LIMITS,
              maxBytes: faults.has('too-large') ? bytes.length - 1 : bytes.length,
              maxRows: faults.has('too-many-rows') ? rows.length - 1 : rows.length,
            };
            const stem = s.flaggedName ? 'Mrs Example cases' : 'synthetic-cases';
            const name = `${stem}${faults.has('name-not-csv') ? '.txt' : '.csv'}`;
            const file = fakeFile(name, bytes, {
              fail: s.unreadable,
              ...(s.sizeReported === 'zero' ? { size: 0 } : {}),
            });
            // An oversized stated size is refused before the bytes are read, so a read failure
            // is then never reached.
            const refusedBeforeRead = faults.has('too-large') && s.sizeReported === 'actual';
            const reasons =
              s.unreadable && !refusedBeforeRead
                ? (['unreadable'] as StructuralReason[])
                : expectedReasons(faults);
            for (const r of reasons) seen.add(r);
            const { service } = importHarness(db, { service: { limits } });
            const outcome = mustCommit(
              await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
            );
            if (refusedBeforeRead) expect(file.reads).toBe(0);
            expect(outcome).toMatchObject({
              writeKind: 'import-report',
              batchId: null,
              recordIds: [],
              validationRunId: null,
            });
            const dump = await dumpStores(db);
            for (const store of ['batches', 'cases', 'validationRuns', 'findings'] as const) {
              expect(dump[store], store).toHaveLength(before?.[store].length ?? 0);
            }
            expect(dump.importReports).toHaveLength((before?.importReports.length ?? 0) + 1);
            expect(await storeRevision(db)).toBe(revisionBefore + 1);
            const report = (dump.importReports as ImportReport[]).find(
              (r) => r.reportId === outcome.report.reportId,
            );
            expect(report).toEqual(outcome.report);
            expect(report?.structuralRejections).toEqual(
              reasons.map((reason) => ({
                reason,
                message: structuralRejectionText(reason, limits),
              })),
            );
            expect(report?.counts).toEqual({
              rowsRead: 0,
              casesStored: 0,
              casesRejected: 0,
              rowsUnparseable: 0,
              findingsBySeverity: { Error: 0, Warning: 0, Information: 0 },
            });
            expect(report?.rowFindings).toEqual([]);
            expect(report?.fileName).toBe(s.flaggedName ? '[REDACTED]' : name);
            const serialized = await serializedStores(db);
            expect(containsText(serialized, 'Mrs Example')).toBe(false);
            expect(containsText(serialized, token)).toBe(false);
            if (before !== null) expectEarlierUnchanged(before, dump);
          });
        }),
        { numRuns: NUM_RUNS },
      );
      expect([...seen].sort()).toEqual([...STRUCTURAL_REASONS].sort());
    },
    TIMEOUT_MS,
  );
});
// ---------------------------------------------------------------------------
// Property 33 (import rows and file names; extended by later tasks)
// ---------------------------------------------------------------------------
interface CorpusItem {
  id: string;
  text: string;
  expectedOutcome: string;
}
function corpusTexts(file: string, outcome: 'strong' | 'weak'): string[] {
  const raw = JSON.parse(
    readFileSync(path.join(root, 'tests/fixtures/privacy-corpus', file), 'utf8'),
  ) as { items: CorpusItem[] };
  return raw.items.filter((item) => item.expectedOutcome === outcome).map((item) => item.text);
}
const STRONG_CORPUS = corpusTexts('planted-strong-patterns.json', 'strong');
const WEAK_CORPUS = corpusTexts('planted-weak-patterns.json', 'weak');
/** Only planted strings the unchanged screener actually flags with the expected strength. */
const STRONG_PLANTED = STRONG_CORPUS.filter((t) =>
  screenValue('narrative', t).matches.some((m) => m.strength === 'strong'),
);
const WEAK_PLANTED = WEAK_CORPUS.filter((t) => {
  const s = screenValue('narrative', t);
  return s.redacted && s.matches.every((m) => m.strength === 'weak');
});
const PLANT_FIELDS = [
  'case_reference',
  'narrative',
  'suspect_1_name',
  'event_1_term',
  'reporter_qualification',
  'reporter_country',
  'suspect_2_name',
  'event_3_term',
  'concomitant_2_name',
  'lab_2_test',
] as const;
type PlantField = (typeof PLANT_FIELDS)[number];
function sourceAt(c: StoredCase, field: PlantField): SourceValue | undefined {
  const s = c.source;
  switch (field) {
    case 'case_reference':
      return c.caseReference;
    case 'narrative':
      return s.narrative;
    case 'reporter_qualification':
      return s.reporter.qualification;
    case 'reporter_country':
      return s.reporter.country;
    case 'suspect_1_name':
      return s.suspects[0]?.name;
    case 'suspect_2_name':
      return s.suspects[1]?.name;
    case 'event_1_term':
      return s.events[0]?.term;
    case 'event_3_term':
      return s.events[2]?.term;
    case 'concomitant_2_name':
      return s.concomitants[1]?.name;
    case 'lab_2_test':
      return s.labs[1]?.test;
  }
}
describe('ImportService privacy property', () => {
  it('precondition: the corpus supplies planted strings that the unchanged screener flags', () => {
    expect(STRONG_PLANTED.length).toBeGreaterThanOrEqual(3);
    expect(WEAK_PLANTED.length).toBeGreaterThanOrEqual(2);
    // Every planted corpus item is flagged as the corpus expects (no silent weakening).
    expect(STRONG_PLANTED).toEqual(STRONG_CORPUS);
    expect(WEAK_PLANTED).toEqual(WEAK_CORPUS);
  });
  // Feature: advanced-duplicate-screening, Property 33: Flagged values are never persisted or shown
  // (import rows and file names; extended in tasks 9.3, 13.3, 20.1, and 22.2).
  // Validates: ADS-1.3, ADS-15.12, INT-1.9, INT-2.1, INT-2.2, INT-2.3, INT-2.4, INT-2.5, INT-2.6,
  // INT-2.7, INT-3.6
  it(
    'P33: no flagged value or flagged file name appears in any store, the report, the result, or the console',
    async () => {
      const plant = fc.record({
        field: fc.constantFrom(...PLANT_FIELDS),
        strength: fc.constantFrom('strong' as const, 'weak' as const),
        index: fc.nat(),
      });
      const rowPlan = fc.array(plant, { maxLength: 3 });
      const branches = {
        rejected: 0,
        redacted: 0,
        mixedRow: 0,
        refFlagged: 0,
        nameFlagged: 0,
        multiWeak: 0,
      };
      await fc.assert(
        fc.asyncProperty(
          fc.array(rowPlan, { minLength: 1, maxLength: 4 }),
          fc.constantFrom('plain' as const, 'weak' as const, 'strong' as const),
          fc.nat(),
          async (plans, nameKind, nameIndex) => {
            await withFreshDb(async (db) => {
              const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
                vi.spyOn(console, m).mockImplementation(() => undefined),
              );
              const planted: string[] = [];
              const pick = (list: readonly string[], i: number) => list[i % list.length] ?? '';
              const rows = plans.map((plan) => {
                const values: Record<string, string> = { ...SYNTHETIC_ROW };
                const fields = new Map<PlantField, { strength: 'strong' | 'weak'; text: string }>();
                for (const p of plan) {
                  const text = pick(
                    p.strength === 'strong' ? STRONG_PLANTED : WEAK_PLANTED,
                    p.index,
                  );
                  fields.set(p.field, { strength: p.strength, text });
                }
                for (const [field, { text }] of fields) {
                  values[field] = text;
                  planted.push(text);
                }
                return { values, fields };
              });
              const nameStem =
                nameKind === 'plain'
                  ? 'synthetic-cases'
                  : pick(nameKind === 'strong' ? STRONG_PLANTED : WEAK_PLANTED, nameIndex);
              const name = `${nameStem}.csv`;
              if (nameKind !== 'plain') {
                expect(screenValue('file_name', name).redacted).toBe(true);
                branches.nameFlagged += 1;
              }
              const { service } = importHarness(db);
              const outcome = mustCommit(
                await service.importCaseFile({
                  file: csvFile(
                    rows.map((r) => r.values),
                    name,
                    ALL_HEADERS,
                  ),
                  referenceDate: REFERENCE_DATE,
                }),
              );
              const dump = await dumpStores(db);
              const serialized = JSON.stringify(dump);
              const outcomeText = JSON.stringify(outcome);
              const forbidden = nameKind === 'plain' ? planted : [...planted, name, nameStem];
              for (const text of forbidden) {
                expect(containsText(serialized, text), text).toBe(false);
                expect(containsText(outcomeText, text), text).toBe(false);
              }
              for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
              expect(outcome.report.fileName).toBe(nameKind === 'plain' ? name : '[REDACTED]');
              const cases = dump.cases as StoredCase[];
              const findings = outcome.report.rowFindings;
              rows.forEach((r, index) => {
                const rowNumber = index + 2;
                const strengths = [...r.fields.values()].map((v) => v.strength);
                const own = findings.filter((f) => f.rowNumber === rowNumber);
                if (strengths.includes('strong')) {
                  branches.rejected += 1;
                  if (strengths.includes('weak')) branches.mixedRow += 1;
                  expect(cases.some((c) => c.rowNumber === rowNumber)).toBe(false);
                  expect(own.length).toBeGreaterThan(0);
                  for (const f of own) {
                    expect(f).toMatchObject({
                      ruleId: 'PRIVACY-STRONG-REJECTED',
                      recordId: null,
                      caseReference: null,
                      validationRunId: null,
                      severity: 'Error',
                    });
                    expect(f.message).toContain('••••');
                  }
                  expect(new Set(own.map((f) => f.field))).toEqual(new Set(r.fields.keys()));
                  return;
                }
                const stored = cases.find((c) => c.rowNumber === rowNumber);
                expect(stored).toBeDefined();
                if (stored === undefined) return;
                if (r.fields.size > 0) branches.redacted += 1;
                if (r.fields.size > 1) branches.multiWeak += 1;
                if (r.fields.has('case_reference')) branches.refFlagged += 1;
                for (const field of r.fields.keys()) {
                  expect(sourceAt(stored, field), field).toEqual({
                    text: '[REDACTED]',
                    blank: false,
                    explicitUnknown: false,
                    redacted: true,
                  });
                  const weak = own.filter(
                    (f) => f.ruleId === 'PRIVACY-WEAK-REDACTED' && f.field === field,
                  );
                  expect(weak.length, field).toBeGreaterThan(0);
                  for (const f of weak) {
                    expect(f.recordId).toBe(stored.recordId);
                    expect(f.message).toContain('••••');
                  }
                }
                if (r.fields.has('case_reference')) {
                  expect(own.every((f) => f.caseReference === null)).toBe(true);
                }
                for (const n of stored.normalizations) expect(n.sourceText).not.toBe('[REDACTED]');
              });
              const accepted = rows.filter(
                (r) => ![...r.fields.values()].some((v) => v.strength === 'strong'),
              );
              expect(cases).toHaveLength(accepted.length);
              for (const spy of consoleSpies) spy.mockRestore();
            });
          },
        ),
        { numRuns: NUM_RUNS },
      );
      for (const [name, count] of Object.entries(branches)) expect(count, name).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
