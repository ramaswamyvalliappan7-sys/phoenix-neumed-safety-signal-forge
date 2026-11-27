// @vitest-environment node
// Task 9.1: ImportService end to end against fake-indexeddb (design 2, 3, 4, 8.2, Data
// Models; INT-1, INT-2, INT-3.6, INT-3.11, INT-6.1, INT-6.13, INT-8.4, ADS-1.1 to ADS-1.3,
// ADS-15.12). Every stored-state assertion reads the actual IndexedDB stores through
// separate read transactions; the service's own result is never the only evidence.
// All rows, references, product names, and planted identifier-like strings are invented.
// Timing is controlled with explicit promise gates, never with sleeps.
//
// Limits of this environment: fake-indexeddb is in-memory; quota errors are simulated.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator } from '../../src/coordination/index.ts';
import { DEFAULT_INTAKE_LIMITS } from '../../src/core/intake/columns.ts';
import { duplicateReferenceText } from '../../src/core/intake/findings.ts';
import { structuralRejectionText } from '../../src/core/intake/import-diagnostics.ts';
import { ROW_PROBLEM_TEXT, fieldCountMismatchText } from '../../src/core/intake/messages.ts';
import { parseCaseFile } from '../../src/core/intake/parse.ts';
import { screenValue } from '../../src/core/privacy/screen.ts';
import type {
  Finding,
  Hasher,
  IdGenerator,
  ImportBatch,
  ImportReport,
  StoredCase,
  ValidationRun,
} from '../../src/core/types.ts';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  createValidationConfig,
  severityConfigurationOf,
} from '../../src/core/validation/config.ts';
import { validateCase } from '../../src/core/validation/validate-case.ts';
import type { ImportOutcome } from '../../src/services/import-service.ts';
import {
  storedCasesByCaseReference,
  type OperationMarker,
  type PnssfDatabase,
  type WriterRole,
} from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { REQUIRED_HEADERS, SYNTHETIC_ROW } from '../support/case-file.ts';
import { createRecordingHasher, createSequentialIdGenerator } from '../support/fakes.ts';
import {
  ALL_HEADERS,
  REFERENCE_DATE,
  containsText,
  csvFile,
  csvLine,
  dumpStores,
  fakeFile,
  fileText,
  gate,
  importHarness,
  serializedStores,
  storeRevision,
} from '../support/import.ts';
import { createSimulatedLockManager } from '../support/lock-manager.ts';
import { storedCaseFromValues } from '../support/stored-case.ts';
import { countAll, withFreshIndexedDb } from '../support/storage.ts';
const fresh = withFreshIndexedDb();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASELINE_SEVERITY_CONFIGURATION_ID = 'sev_649c7173964361d6';
const STRONG_NARRATIVE = 'contact demo.person@example.invalid';
type Committed = Extract<ImportOutcome, { kind: 'committed' }>;
type NotSaved = Extract<ImportOutcome, { kind: 'not-saved' }>;
function mustCommit(outcome: ImportOutcome): Committed {
  if (outcome.kind !== 'committed') {
    const detail = outcome.kind === 'not-saved' ? ` (${outcome.write.kind})` : '';
    throw new Error(`expected a committed import, got ${outcome.kind}${detail}`);
  }
  return outcome;
}
function mustNotSave(outcome: ImportOutcome): NotSaved {
  if (outcome.kind !== 'not-saved') throw new Error(`expected not-saved, got ${outcome.kind}`);
  return outcome;
}
function row(overrides: Readonly<Record<string, string>> = {}): Record<string, string> {
  return { ...SYNTHETIC_ROW, ...overrides };
}
async function bundledConfig() {
  return createValidationConfig(DEFAULT_VALIDATION_CONFIG_FILE, createRecordingHasher());
}
async function dataCounts(db: PnssfDatabase): Promise<Record<string, number>> {
  const all: Record<string, number> = await countAll(db);
  delete all.meta;
  delete all.operations;
  return all;
}
const EMPTY: Record<string, number> = {
  batches: 0,
  cases: 0,
  importReports: 0,
  validationRuns: 0,
  findings: 0,
  reviewerComments: 0,
  screeningConfigs: 0,
  screeningRuns: 0,
  candidatePairs: 0,
  decisionEntries: 0,
  aiSuggestions: 0,
  humanDecisions: 0,
};
const UNTOUCHED_BY_IMPORT = [
  'reviewerComments',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'decisionEntries',
  'aiSuggestions',
  'humanDecisions',
] as const;
function markers(db: PnssfDatabase): Promise<OperationMarker[]> {
  return db.getAll('operations');
}
/** A hasher that signals when preparation hashes and waits for the test to open its gate. */
function gatedHasher(): { hasher: Hasher; started: Promise<void>; release: () => void } {
  const real = createRecordingHasher();
  const startedGate = gate();
  const releaseGate = gate();
  return {
    hasher: {
      async sha256Hex(text: string) {
        startedGate.open();
        await releaseGate.wait;
        return real.sha256Hex(text);
      },
    },
    started: startedGate.wait,
    release: releaseGate.open,
  };
}
/** Simulates the browser's storage-full abort on the n-th add to one store. */
function quotaOnAdd(storeName: string, onCall = 1): void {
  let calls = 0;
  const original = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['add']>
  ) {
    const request = original.apply(this, args);
    if (this.name === storeName) {
      calls += 1;
      if (calls === onCall) {
        (this.transaction as unknown as { _abort(name: string): void })._abort(
          'QuotaExceededError',
        );
      }
    }
    return request;
  });
}
function malformedLine(): string {
  return csvLine(REQUIRED_HEADERS, row({ case_reference: 'MARK' })).replace('"MARK"', 'SYN"bad');
}
describe('ImportService: accepted imports', () => {
  it('stores one valid case with its batch, validation run, findings, and report in one commit', async () => {
    const db = await fresh.open();
    const { service, ids, notified } = importHarness(db);
    const file = csvFile([SYNTHETIC_ROW]);
    const outcome = mustCommit(
      await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
    );
    expect(outcome.writeKind).toBe('import');
    expect(outcome.revision).toBe(1);
    expect(notified).toEqual([1]);
    expect(file.reads).toBe(1);
    const dump = await dumpStores(db);
    const counts = await dataCounts(db);
    expect(counts).toEqual({
      ...EMPTY,
      batches: 1,
      cases: 1,
      importReports: 1,
      validationRuns: 1,
      findings: outcome.report.rowFindings.length,
    });
    const [batch] = dump.batches as ImportBatch[];
    const [stored] = dump.cases as StoredCase[];
    const [run] = dump.validationRuns as ValidationRun[];
    const [report] = dump.importReports as ImportReport[];
    if (!batch || !stored || !run || !report) throw new Error('missing records');
    const recIds = ids.issued.filter((id) => id.startsWith('rec_'));
    expect(outcome.recordIds).toEqual(recIds);
    expect(stored.recordId).toBe(recIds[0]);
    expect(stored.recordId).toMatch(
      /^rec_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(stored.recordId).not.toContain('SYN-0001');
    // Source_Data exactly as screened, normalizations kept apart (INT-3.5, INT-3.7).
    expect(stored).toEqual({
      ...storedCaseFromValues(SYNTHETIC_ROW, 2),
      recordId: stored.recordId,
      batchId: outcome.batchId,
      importedAt: report.createdAt,
    });
    expect(batch).toEqual({
      batchId: outcome.batchId,
      fileName: 'synthetic-cases.csv',
      importedAt: report.createdAt,
      storedCaseCount: 1,
      importReportId: report.reportId,
    });
    const config = await bundledConfig();
    expect(config.severityConfigurationId).toBe(BASELINE_SEVERITY_CONFIGURATION_ID);
    expect(run).toEqual({
      validationRunId: outcome.validationRunId,
      createdAt: report.createdAt,
      referenceDate: REFERENCE_DATE,
      severityConfigurationId: BASELINE_SEVERITY_CONFIGURATION_ID,
      severityConfiguration: severityConfigurationOf(DEFAULT_VALIDATION_CONFIG_FILE),
      recordIds: [stored.recordId],
    });
    expect(report).toEqual(outcome.report);
    expect(report).toMatchObject({
      fileName: 'synthetic-cases.csv',
      batchId: outcome.batchId,
      referenceDate: REFERENCE_DATE,
      severityConfigurationId: BASELINE_SEVERITY_CONFIGURATION_ID,
      severityConfiguration: severityConfigurationOf(DEFAULT_VALIDATION_CONFIG_FILE),
      structuralRejections: [],
      notice: copy.importReportNotice,
    });
    expect(report.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(report.counts).toMatchObject({
      rowsRead: 1,
      casesStored: 1,
      casesRejected: 0,
      rowsUnparseable: 0,
    });
    // Validation findings are exactly validateCase with the stated Reference_Date.
    const stored_findings = dump.findings as Finding[];
    const validation = stored_findings
      .filter((f) => f.validationRunId === run.validationRunId)
      .map((f) => {
        const copyOf: Partial<Finding> = { ...f };
        delete copyOf.findingId;
        delete copyOf.validationRunId;
        return copyOf;
      });
    expect(validation).toEqual(validateCase(stored, config, REFERENCE_DATE));
    expect(stored_findings.every((f) => f.recordId === stored.recordId)).toBe(true);
    const [op] = await markers(db);
    expect(op).toMatchObject({ kind: 'import', status: 'committed' });
    expect(await storeRevision(db)).toBe(1);
  });
  it('keeps repeated Case_References as separate records with a Warning on each row', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const rows = [
      row({ case_reference: 'SYN-0001' }),
      row({ case_reference: 'SYN-0002', narrative: 'Patient developed a rash.' }),
      row({ case_reference: 'SYN-0002', narrative: 'Patient developed itching.' }),
      row({ case_reference: 'SYN-0003' }),
    ];
    const outcome = mustCommit(
      await service.importCaseFile({ file: csvFile(rows), referenceDate: REFERENCE_DATE }),
    );
    const cases = (await dumpStores(db)).cases as StoredCase[];
    expect(cases).toHaveLength(4);
    expect(new Set(cases.map((c) => c.recordId)).size).toBe(4);
    expect(new Set(cases.map((c) => c.batchId))).toEqual(new Set([outcome.batchId]));
    const repeated = await storedCasesByCaseReference(db, 'SYN-0002');
    expect(repeated.map((c) => c.rowNumber).sort()).toEqual([3, 4]);
    expect(repeated.map((c) => c.source.narrative.text).sort()).toEqual([
      'Patient developed a rash.',
      'Patient developed itching.',
    ]);
    const findings = (await dumpStores(db)).findings as Finding[];
    const warnings = findings.filter((f) => f.ruleId === 'IMPORT-DUP-REFERENCE');
    const byRow = new Map(cases.map((c) => [c.rowNumber, c.recordId]));
    expect(
      warnings
        .map((w) => [w.rowNumber, w.recordId, w.severity, w.validationRunId, w.message])
        .sort(),
    ).toEqual(
      [
        [3, byRow.get(3), 'Warning', null, duplicateReferenceText([4])],
        [4, byRow.get(4), 'Warning', null, duplicateReferenceText([3])],
      ].sort(),
    );
    const counts = await dataCounts(db);
    for (const store of UNTOUCHED_BY_IMPORT) expect(counts[store]).toBe(0);
  });
  it('stores accepted rows of a mixed file and reports rejected and unparseable rows only in the report', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const lines = [
      csvLine(REQUIRED_HEADERS, row({ case_reference: 'SYN-0001' })),
      csvLine(REQUIRED_HEADERS, row({ case_reference: 'SYN-0099', narrative: STRONG_NARRATIVE })),
      malformedLine(),
      'only,three,values',
      csvLine(REQUIRED_HEADERS, row({ case_reference: 'SYN-0002' })),
      '',
    ];
    const outcome = mustCommit(
      await service.importCaseFile({
        file: fakeFile('mixed.csv', fileText(REQUIRED_HEADERS, lines)),
        referenceDate: REFERENCE_DATE,
      }),
    );
    const { counts, rowFindings } = outcome.report;
    expect(counts).toMatchObject({
      rowsRead: 6,
      casesStored: 2,
      casesRejected: 1,
      rowsUnparseable: 3,
    });
    expect(counts.rowsRead).toBe(
      counts.casesStored + counts.casesRejected + counts.rowsUnparseable,
    );
    const dump = await dumpStores(db);
    const cases = dump.cases as StoredCase[];
    expect(cases.map((c) => c.rowNumber).sort()).toEqual([2, 6]);
    const reportOnly = rowFindings.filter((f) => f.recordId === null);
    expect(
      reportOnly.map((f) => [
        f.rowNumber,
        f.ruleId,
        f.field,
        f.caseReference,
        f.validationRunId,
        f.severity,
      ]),
    ).toEqual([
      [3, 'PRIVACY-STRONG-REJECTED', 'narrative', null, null, 'Error'],
      [4, 'ROW-UNPARSEABLE', 'row', null, null, 'Error'],
      [5, 'ROW-UNPARSEABLE', 'row', null, null, 'Error'],
      [7, 'ROW-UNPARSEABLE', 'row', null, null, 'Error'],
    ]);
    expect(reportOnly.slice(1).map((f) => f.message)).toEqual([
      ROW_PROBLEM_TEXT['quote-in-unquoted-value'],
      fieldCountMismatchText(3, REQUIRED_HEADERS.length),
      ROW_PROBLEM_TEXT.empty,
    ]);
    expect(reportOnly[0]?.message).toContain('category email-like');
    expect(reportOnly[0]?.message).toContain('••••');
    // Case-linked store: only findings of stored cases, each also in the report once.
    const stored = dump.findings as Finding[];
    const recordIds = new Set(cases.map((c) => c.recordId));
    expect(stored.every((f) => f.recordId !== null && recordIds.has(f.recordId))).toBe(true);
    expect(
      stored.some((f) => f.ruleId === 'PRIVACY-STRONG-REJECTED' || f.ruleId === 'ROW-UNPARSEABLE'),
    ).toBe(false);
    const reportIds = rowFindings.map((f) => f.findingId);
    expect(new Set(reportIds).size).toBe(reportIds.length);
    expect(stored.map((f) => f.findingId).sort()).toEqual(
      rowFindings
        .filter((f) => f.recordId !== null)
        .map((f) => f.findingId)
        .sort(),
    );
    const bySeverity = { Error: 0, Warning: 0, Information: 0 };
    for (const f of rowFindings) bySeverity[f.severity] += 1;
    expect(counts.findingsBySeverity).toEqual(bySeverity);
    const serialized = await serializedStores(db);
    for (const text of [STRONG_NARRATIVE, 'SYN-0099', 'SYN"bad', 'only,three,values']) {
      expect(containsText(serialized, text), text).toBe(false);
    }
  });
});
describe('ImportService: privacy screening at the import boundary', () => {
  const WEAK_FIELDS: Record<string, string> = {
    narrative: 'Seen at the clinic by Reviewer Alpha',
    suspect_1_name: 'given Zentravir Retard',
    event_1_term: 'rash after Mrs Example',
    reporter_qualification: 'Mrs Example',
    suspect_2_name: 'Dr Alpha',
    lab_3_test: 'Dr. Alpha',
  };
  it('precondition: each planted weak value is flagged weak-only by the unchanged screener', () => {
    for (const [field, text] of Object.entries(WEAK_FIELDS)) {
      const screened = screenValue(field, text);
      expect(screened.redacted, text).toBe(true);
      expect(
        screened.matches.every((m) => m.strength === 'weak'),
        text,
      ).toBe(true);
    }
    expect(screenValue('narrative', STRONG_NARRATIVE).matches[0]?.strength).toBe('strong');
  });
  it('redacts only the weakly flagged values of an accepted row, including numbered items', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const file = csvFile([row(WEAK_FIELDS)], 'synthetic-cases.csv', ALL_HEADERS);
    const outcome = mustCommit(
      await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
    );
    const [stored] = (await dumpStores(db)).cases as StoredCase[];
    if (!stored) throw new Error('no case');
    const redacted = { text: '[REDACTED]', blank: false, explicitUnknown: false, redacted: true };
    expect(stored.source.narrative).toEqual(redacted);
    expect(stored.source.suspects[0]?.name).toEqual(redacted);
    expect(stored.source.suspects[1]?.name).toEqual(redacted);
    expect(stored.source.events[0]?.term).toEqual(redacted);
    expect(stored.source.reporter.qualification).toEqual(redacted);
    expect(stored.source.labs).toHaveLength(3);
    expect(stored.source.labs[2]?.test).toEqual(redacted);
    // Values that were not flagged are kept exactly.
    expect(stored.source.suspects[0]?.dose.text).toBe('20');
    expect(stored.caseReference.text).toBe('SYN-0001');
    expect(stored.normalizations.some((n) => n.field === 'reporter_qualification')).toBe(false);
    const findings = ((await dumpStores(db)).findings as Finding[]).filter(
      (f) => f.ruleId === 'PRIVACY-WEAK-REDACTED',
    );
    expect(findings.map((f) => f.field).sort()).toEqual(Object.keys(WEAK_FIELDS).sort());
    for (const f of findings) {
      expect(f).toMatchObject({
        recordId: stored.recordId,
        validationRunId: null,
        rowNumber: 2,
        caseReference: 'SYN-0001',
        severity: 'Warning',
      });
      expect(f.message).toContain('••••');
    }
    expect(
      outcome.report.rowFindings.filter((f) => f.ruleId === 'PRIVACY-WEAK-REDACTED'),
    ).toHaveLength(6);
    const serialized = await serializedStores(db);
    const outcomeText = JSON.stringify(outcome);
    for (const text of [
      ...Object.values(WEAK_FIELDS),
      'Reviewer Alpha',
      'Zentravir Retard',
      'Mrs Example',
    ]) {
      expect(containsText(serialized, text), text).toBe(false);
      expect(containsText(outcomeText, text), text).toBe(false);
    }
  });
  it('shows a weakly flagged Case_Reference nowhere and does not compare redacted references', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const rows = [
      row({ case_reference: 'ref Mrs Example' }),
      row({ case_reference: 'ref Mrs Example' }),
    ];
    const outcome = mustCommit(
      await service.importCaseFile({ file: csvFile(rows), referenceDate: REFERENCE_DATE }),
    );
    const cases = (await dumpStores(db)).cases as StoredCase[];
    expect(cases.map((c) => c.caseReference.redacted)).toEqual([true, true]);
    expect(outcome.report.rowFindings.every((f) => f.caseReference === null)).toBe(true);
    expect(outcome.report.rowFindings.some((f) => f.ruleId === 'IMPORT-DUP-REFERENCE')).toBe(false);
    expect(containsText(await serializedStores(db), 'Mrs Example')).toBe(false);
  });
  it('rejects a row whose Case_Reference has a strong match, reporting the row number only', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const rows = [row({ case_reference: 'SYN demo.person@example.invalid' }), row()];
    const outcome = mustCommit(
      await service.importCaseFile({ file: csvFile(rows), referenceDate: REFERENCE_DATE }),
    );
    expect(outcome.report.counts).toMatchObject({ rowsRead: 2, casesStored: 1, casesRejected: 1 });
    const rejected = outcome.report.rowFindings.filter((f) => f.rowNumber === 2);
    expect(rejected).toEqual([
      expect.objectContaining({
        ruleId: 'PRIVACY-STRONG-REJECTED',
        field: 'case_reference',
        caseReference: null,
        recordId: null,
      }),
    ]);
    expect(containsText(await serializedStores(db), 'demo.person@example.invalid')).toBe(false);
  });
  it.each([
    ['weak', 'Mrs Example cases.csv'],
    ['strong', 'demo.person@example.invalid.csv'],
  ])(
    'stores a %s-flagged file name as [REDACTED] and still imports its rows',
    async (_kind, name) => {
      expect(screenValue('file_name', name).redacted).toBe(true);
      const db = await fresh.open();
      const { service } = importHarness(db);
      const outcome = mustCommit(
        await service.importCaseFile({
          file: csvFile([row()], name),
          referenceDate: REFERENCE_DATE,
        }),
      );
      const dump = await dumpStores(db);
      expect((dump.batches as ImportBatch[])[0]?.fileName).toBe('[REDACTED]');
      expect((dump.importReports as ImportReport[])[0]?.fileName).toBe('[REDACTED]');
      expect(dump.cases).toHaveLength(1);
      expect(outcome.report.rowFindings.some((f) => f.field === 'file_name')).toBe(false);
      expect(containsText(JSON.stringify(dump), name)).toBe(false);
      expect(containsText(JSON.stringify(outcome), name)).toBe(false);
    },
  );
});
describe('ImportService: Reference_Date and severity provenance', () => {
  it('validates with the stated Reference_Date and records it on the run and the report', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const early = mustCommit(
      await service.importCaseFile({ file: csvFile([row()]), referenceDate: '2026-03-01' }),
    );
    const late = mustCommit(
      await service.importCaseFile({ file: csvFile([row()]), referenceDate: REFERENCE_DATE }),
    );
    const runs = (await dumpStores(db)).validationRuns as ValidationRun[];
    expect(runs.map((r) => r.referenceDate).sort()).toEqual(['2026-03-01', REFERENCE_DATE]);
    expect(early.report.referenceDate).toBe('2026-03-01');
    const after = (o: Committed) =>
      o.report.rowFindings
        .filter((f) => f.ruleId === 'DATE-SEQ-AFTER-REFERENCE')
        .map((f) => f.field);
    expect(after(early)).toEqual(['receipt_date']);
    expect(after(late)).toEqual([]);
    for (const o of [early, late]) {
      expect(o.report.severityConfigurationId).toBe(BASELINE_SEVERITY_CONFIGURATION_ID);
    }
  });
  it.each(['2026-02-30', '2026-11', '', '02/11/2026', '2026-13-01', ' 2026-11-02'])(
    'refuses the Reference_Date %j before reading the file or writing anything',
    async (referenceDate) => {
      const db = await fresh.open();
      const { service } = importHarness(db);
      const file = csvFile([row()]);
      const outcome = await service.importCaseFile({ file, referenceDate });
      expect(outcome).toEqual({
        kind: 'refused',
        reason: 'invalid-reference-date',
        message: copy.importReferenceDateInvalid,
      });
      expect(file.reads).toBe(0);
      expect(await dataCounts(db)).toEqual(EMPTY);
      expect(await markers(db)).toEqual([]);
      expect(await storeRevision(db)).toBe(0);
    },
  );
  it('refuses a validation configuration that fails the existing checks', async () => {
    const db = await fresh.open();
    const broken = {
      ...DEFAULT_VALIDATION_CONFIG_FILE,
      rules: DEFAULT_VALIDATION_CONFIG_FILE.rules.slice(1),
    };
    const { service } = importHarness(db, { service: { validationConfigFile: broken } });
    const file = csvFile([row()]);
    const outcome = await service.importCaseFile({ file, referenceDate: REFERENCE_DATE });
    expect(outcome).toMatchObject({ kind: 'refused', reason: 'invalid-configuration' });
    expect(file.reads).toBe(0);
    expect(await dataCounts(db)).toEqual(EMPTY);
  });
});
describe('ImportService: structural rejection and report-only imports', () => {
  it('stores only the sanitized Import_Report for a structurally rejected file', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const header = REQUIRED_HEADERS.filter((n) => n !== 'narrative');
    const file = fakeFile(
      'Mrs Example.csv',
      fileText(header, [csvLine(header, row({ outcome: 'zq-unique-outcome-token' }))]),
    );
    const outcome = mustCommit(
      await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
    );
    expect(outcome).toMatchObject({
      writeKind: 'import-report',
      batchId: null,
      recordIds: [],
      validationRunId: null,
      revision: 1,
    });
    expect(await dataCounts(db)).toEqual({ ...EMPTY, importReports: 1 });
    const [report] = (await dumpStores(db)).importReports as ImportReport[];
    expect(report).toEqual(outcome.report);
    expect(report).toMatchObject({
      fileName: '[REDACTED]',
      batchId: null,
      referenceDate: REFERENCE_DATE,
      severityConfigurationId: BASELINE_SEVERITY_CONFIGURATION_ID,
      structuralRejections: [
        {
          reason: 'missing-required-header',
          message: structuralRejectionText('missing-required-header', DEFAULT_INTAKE_LIMITS),
        },
      ],
      counts: {
        rowsRead: 0,
        casesStored: 0,
        casesRejected: 0,
        rowsUnparseable: 0,
        findingsBySeverity: { Error: 0, Warning: 0, Information: 0 },
      },
      rowFindings: [],
      notice: copy.importReportNotice,
    });
    const [op] = await markers(db);
    expect(op).toMatchObject({ kind: 'import-report', status: 'committed' });
    const serialized = await serializedStores(db);
    expect(containsText(serialized, 'zq-unique-outcome-token')).toBe(false);
    expect(containsText(serialized, 'Mrs Example')).toBe(false);
  });
  it('stores only the Import_Report for a header-only, an all-rejected, and an all-unparseable file', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const empty = mustCommit(
      await service.importCaseFile({ file: csvFile([]), referenceDate: REFERENCE_DATE }),
    );
    const rejected = mustCommit(
      await service.importCaseFile({
        file: csvFile([
          row({ narrative: STRONG_NARRATIVE }),
          row({ reporter_country: '+00 000 000 0000' }),
        ]),
        referenceDate: REFERENCE_DATE,
      }),
    );
    const unparseable = mustCommit(
      await service.importCaseFile({
        file: fakeFile('bad-rows.csv', fileText(REQUIRED_HEADERS, [malformedLine(), 'a,b'])),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect([empty.revision, rejected.revision, unparseable.revision]).toEqual([1, 2, 3]);
    expect(await storeRevision(db)).toBe(3);
    expect(await dataCounts(db)).toEqual({ ...EMPTY, importReports: 3 });
    expect(empty.report.counts).toEqual({
      rowsRead: 0,
      casesStored: 0,
      casesRejected: 0,
      rowsUnparseable: 0,
      findingsBySeverity: { Error: 0, Warning: 0, Information: 0 },
    });
    expect(rejected.report.counts).toMatchObject({
      rowsRead: 2,
      casesStored: 0,
      casesRejected: 2,
      rowsUnparseable: 0,
    });
    expect(unparseable.report.counts).toMatchObject({
      rowsRead: 2,
      casesStored: 0,
      casesRejected: 0,
      rowsUnparseable: 2,
    });
    for (const o of [empty, rejected, unparseable]) {
      expect(o).toMatchObject({ writeKind: 'import-report', batchId: null, validationRunId: null });
      expect(o.report.structuralRejections).toEqual([]);
      expect(
        o.report.rowFindings.every((f) => f.recordId === null && f.caseReference === null),
      ).toBe(true);
      const { counts } = o.report;
      expect(counts.rowsRead).toBe(
        counts.casesStored + counts.casesRejected + counts.rowsUnparseable,
      );
      expect(counts.findingsBySeverity.Error).toBe(o.report.rowFindings.length);
    }
    expect(rejected.report.rowFindings.map((f) => [f.rowNumber, f.ruleId, f.field])).toEqual([
      [2, 'PRIVACY-STRONG-REJECTED', 'narrative'],
      [3, 'PRIVACY-STRONG-REJECTED', 'reporter_country'],
    ]);
    expect(unparseable.report.rowFindings.map((f) => f.ruleId)).toEqual([
      'ROW-UNPARSEABLE',
      'ROW-UNPARSEABLE',
    ]);
    const serialized = await serializedStores(db);
    for (const text of [STRONG_NARRATIVE, '+00 000 000 0000', 'SYN"bad']) {
      expect(containsText(serialized, text), text).toBe(false);
    }
  });
  it('refuses an oversized file from its size metadata without reading it', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const big = DEFAULT_INTAKE_LIMITS.maxBytes + 1;
    for (const [name, reasons] of [
      ['synthetic-cases.csv', ['too-large']],
      ['synthetic-cases.txt', ['not-csv', 'too-large']],
    ] as const) {
      const file = fakeFile(name, 'tiny', { size: big });
      const outcome = mustCommit(
        await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
      );
      expect(file.reads).toBe(0);
      expect(outcome.report.structuralRejections.map((r) => r.reason)).toEqual(reasons);
      // Same reasons that parseCaseFile gives for real oversized bytes.
      const parsed = parseCaseFile(new Uint8Array(big), name, DEFAULT_INTAKE_LIMITS);
      expect(parsed).toEqual({ kind: 'structural-rejection', reasons });
    }
    expect(await dataCounts(db)).toEqual({ ...EMPTY, importReports: 2 });
  });
  it('rejects more than 500 data rows under the default limits', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const rows = Array.from({ length: 501 }, (_, i) =>
      row({ case_reference: `SYN-${String(i).padStart(4, '0')}` }),
    );
    const outcome = mustCommit(
      await service.importCaseFile({ file: csvFile(rows), referenceDate: REFERENCE_DATE }),
    );
    expect(outcome.report.structuralRejections.map((r) => r.reason)).toEqual(['too-many-rows']);
    expect(await dataCounts(db)).toEqual({ ...EMPTY, importReports: 1 });
  });
  it('treats a File API read failure as "unreadable" and keeps no part of the error', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const file = fakeFile('Mrs Example secret.csv', 'x', { fail: true });
    const outcome = mustCommit(
      await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
    );
    expect(outcome.report.structuralRejections).toEqual([
      {
        reason: 'unreadable',
        message: structuralRejectionText('unreadable', DEFAULT_INTAKE_LIMITS),
      },
    ]);
    expect(outcome.report.fileName).toBe('[REDACTED]');
    for (const text of [JSON.stringify(outcome), await serializedStores(db)]) {
      expect(text).not.toContain('Mrs Example');
      expect(text).not.toContain('NotReadableError');
    }
  });
});
describe('ImportService: atomic commit through runWrite', () => {
  it('commits each import in one strict T2 over exactly its stores, with no non-IndexedDB work inside', async () => {
    const db = await fresh.open();
    const log: { stores: string[]; durability: string | undefined }[] = [];
    let t2Open = false;
    const violations: string[] = [];
    const original = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const tx = original.apply(this, args);
      const stores = [...tx.objectStoreNames].sort();
      if (tx.mode === 'readwrite' && stores.includes('importReports')) {
        log.push({ stores, durability: args[2]?.durability });
        t2Open = true;
        const close = () => {
          t2Open = false;
        };
        tx.addEventListener('complete', close);
        tx.addEventListener('abort', close);
      }
      return tx;
    });
    const base = createSequentialIdGenerator(1);
    const ids: IdGenerator = {
      next<P extends string>(prefix: P) {
        if (t2Open) violations.push(`id ${prefix}`);
        return base.next(prefix);
      },
    };
    const realHasher = createRecordingHasher();
    const hasher: Hasher = {
      sha256Hex(text: string) {
        if (t2Open) violations.push('hash');
        return realHasher.sha256Hex(text);
      },
    };
    const file = csvFile([row()]);
    const reads = vi.spyOn(file, 'arrayBuffer');
    const { service } = importHarness(db, { runWrite: { ids }, service: { ids, hasher } });
    mustCommit(await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }));
    mustCommit(await service.importCaseFile({ file: csvFile([]), referenceDate: REFERENCE_DATE }));
    expect(reads).toHaveBeenCalledTimes(1);
    expect(log).toEqual([
      {
        stores: [
          'batches',
          'cases',
          'findings',
          'importReports',
          'meta',
          'operations',
          'validationRuns',
        ],
        durability: 'strict',
      },
      { stores: ['importReports', 'meta', 'operations'], durability: 'strict' },
    ]);
    expect(violations).toEqual([]);
  });
  it('rolls back the whole import on a duplicate key and leaves earlier imports unchanged', async () => {
    const db = await fresh.open();
    const first = mustCommit(
      await importHarness(db).service.importCaseFile({
        file: csvFile([row(), row()]),
        referenceDate: REFERENCE_DATE,
      }),
    );
    const before = await dumpStores(db);
    const base = createSequentialIdGenerator(1000);
    const existing = first.recordIds[1];
    if (existing === undefined) throw new Error('no record id');
    const ids: IdGenerator = {
      next<P extends string>(prefix: P) {
        return (prefix === 'rec' ? existing : base.next(prefix)) as `${P}_${string}`;
      },
    };
    const { service } = importHarness(db, { runWrite: { ids }, service: { ids } });
    const outcome = mustNotSave(
      await service.importCaseFile({
        file: csvFile([row({ case_reference: 'SYN-0777' })]),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect(outcome.write).toEqual({
      kind: 'aborted',
      cause: 'constraint',
      message: copy.writeConstraintNotice,
      failureRecorded: true,
    });
    expect(outcome.unsavedReport).not.toBeNull();
    const after = await dumpStores(db);
    const withoutOps = (d: typeof before) => ({ ...d, operations: [] });
    expect(withoutOps(after)).toEqual(withoutOps(before));
    expect(await storeRevision(db)).toBe(1);
    const failed = (await markers(db)).filter((m) => m.status !== 'committed');
    expect(failed).toEqual([
      expect.objectContaining({ kind: 'import', status: 'failed', failureCause: 'constraint' }),
    ]);
    expect(containsText(JSON.stringify(after), 'SYN-0777')).toBe(false);
  });
  it('stores nothing of an import when the browser refuses storage (quota)', async () => {
    const db = await fresh.open();
    quotaOnAdd('cases', 2);
    const { service } = importHarness(db);
    const outcome = mustNotSave(
      await service.importCaseFile({
        file: csvFile([row(), row(), row()]),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect(outcome.write).toMatchObject({
      kind: 'aborted',
      cause: 'quota',
      message: copy.writeQuotaNotice,
    });
    expect(await dataCounts(db)).toEqual(EMPTY);
    expect(await storeRevision(db)).toBe(0);
    expect(await markers(db)).toEqual([
      expect.objectContaining({ status: 'failed', failureCause: 'quota' }),
    ]);
  });
  it('reports a failed report-only write as not saved, with the report absent', async () => {
    const db = await fresh.open();
    quotaOnAdd('importReports', 1);
    const { service } = importHarness(db);
    const outcome = mustNotSave(
      await service.importCaseFile({
        file: fakeFile('notes.txt', 'x'),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect(outcome.writeKind).toBe('import-report');
    expect(outcome.write.kind).toBe('aborted');
    expect(outcome.unsavedReport?.structuralRejections.map((r) => r.reason)).toEqual([
      'not-csv',
      'missing-required-header',
      'unrecognised-header',
    ]);
    expect(await dataCounts(db)).toEqual(EMPTY);
    expect(await storeRevision(db)).toBe(0);
  });
  it('refuses a Stale_Write when another import commits while preparation is paused', async () => {
    const db = await fresh.open();
    const other = await fresh.open();
    const paused = gatedHasher();
    const { service } = importHarness(db, { service: { hasher: paused.hasher } });
    const pending = service.importCaseFile({
      file: csvFile([row({ case_reference: 'SYN-0555' })]),
      referenceDate: REFERENCE_DATE,
    });
    await paused.started;
    const otherImport = mustCommit(
      await importHarness(other, { idStart: 5000 }).service.importCaseFile({
        file: csvFile([row({ case_reference: 'SYN-0666' })]),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect(otherImport.revision).toBe(1);
    paused.release();
    const outcome = mustNotSave(await pending);
    expect(outcome.write).toEqual({
      kind: 'stale',
      expectedRevision: 0,
      foundRevision: 1,
      message: copy.writeStaleNotice,
      failureRecorded: true,
    });
    const cases = (await dumpStores(db)).cases as StoredCase[];
    expect(cases.map((c) => c.caseReference.text)).toEqual(['SYN-0666']);
    expect(await dataCounts(db)).toEqual({
      ...EMPTY,
      batches: 1,
      cases: 1,
      importReports: 1,
      validationRuns: 1,
      findings: otherImport.report.rowFindings.length,
    });
    expect(await storeRevision(db)).toBe(1);
    expect((await markers(db)).map((m) => [m.status, m.failureCause ?? null]).sort()).toEqual(
      [
        ['committed', null],
        ['failed', 'stale'],
      ].sort(),
    );
  });
  it('increases the Store_Revision exactly once per committed import and never on failure', async () => {
    const db = await fresh.open();
    const { service } = importHarness(db);
    const a = mustCommit(
      await service.importCaseFile({ file: csvFile([row()]), referenceDate: REFERENCE_DATE }),
    );
    quotaOnAdd('batches', 1);
    mustNotSave(
      await service.importCaseFile({ file: csvFile([row()]), referenceDate: REFERENCE_DATE }),
    );
    vi.restoreAllMocks();
    const b = mustCommit(
      await service.importCaseFile({ file: csvFile([row()]), referenceDate: REFERENCE_DATE }),
    );
    expect([a.revision, b.revision]).toEqual([1, 2]);
    expect(await storeRevision(db)).toBe(2);
    expect((await dataCounts(db)).batches).toBe(2);
  });
  it('records cancellation and failed preparation on the marker and stores nothing', async () => {
    const db = await fresh.open();
    const controller = new AbortController();
    controller.abort();
    const { service } = importHarness(db);
    const cancelled = mustNotSave(
      await service.importCaseFile({
        file: csvFile([row()]),
        referenceDate: REFERENCE_DATE,
        signal: controller.signal,
      }),
    );
    expect(cancelled.write).toEqual({
      kind: 'cancelled',
      message: copy.writeCancelledNotice,
      failureRecorded: true,
    });
    const failing: Hasher = {
      sha256Hex: () => Promise.reject(new Error('hash failed for Mrs Example')),
    };
    const failed = mustNotSave(
      await importHarness(db, {
        idStart: 9000,
        service: { hasher: failing },
      }).service.importCaseFile({
        file: csvFile([row()]),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect(failed.write).toEqual({
      kind: 'preparation-failed',
      failureCause: 'unknown',
      message: copy.writeFailedNotice,
      failureRecorded: true,
    });
    expect(failed.unsavedReport).toBeNull();
    expect(JSON.stringify(failed)).not.toContain('Mrs Example');
    expect(await dataCounts(db)).toEqual(EMPTY);
    expect((await markers(db)).map((m) => [m.status, m.failureCause]).sort()).toEqual(
      [
        ['cancelled', 'cancelled'],
        ['failed', 'unknown'],
      ].sort(),
    );
  });
});
describe('ImportService: writer authorization', () => {
  it('stores nothing in a Read_Only_Tab and nothing without Web Locks', async () => {
    const db = await fresh.open();
    const locks = createSimulatedLockManager();
    const writerTab = createWriterCoordinator({ locks });
    await writerTab.start();
    const readOnlyTab = createWriterCoordinator({ locks });
    await readOnlyTab.start();
    const noLocks = createWriterCoordinator({ locks: undefined });
    await noLocks.start();
    expect([writerTab.role(), readOnlyTab.role(), noLocks.role()]).toEqual([
      'writer',
      'read-only',
      'read-only',
    ]);
    for (const [tab, reason] of [
      [readOnlyTab, 'lock-held-elsewhere'],
      [noLocks, 'no-web-locks'],
    ] as const) {
      const { service } = importHarness(db, { writer: tab });
      for (const file of [csvFile([row()]), fakeFile('notes.txt', 'x')]) {
        const outcome = mustNotSave(
          await service.importCaseFile({ file, referenceDate: REFERENCE_DATE }),
        );
        expect(outcome.write).toEqual({ kind: 'not-writer', reason });
        expect(outcome.unsavedReport).toBeNull();
      }
    }
    expect(await dataCounts(db)).toEqual(EMPTY);
    expect(await markers(db)).toEqual([]);
    expect(await storeRevision(db)).toBe(0);
    const outcome = mustCommit(
      await importHarness(db, { writer: writerTab }).service.importCaseFile({
        file: csvFile([row()]),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect(outcome.revision).toBe(1);
    writerTab.stop();
    readOnlyTab.stop();
    noLocks.stop();
  });
  it('stores nothing when the writer role is lost while preparation is paused', async () => {
    const db = await fresh.open();
    let role: 'writer' | 'read-only' = 'writer';
    const writer: WriterRole = {
      role: () => role,
      readOnlyReason: () => (role === 'writer' ? null : 'lock-request-failed'),
    };
    const paused = gatedHasher();
    const { service } = importHarness(db, { writer, service: { hasher: paused.hasher } });
    const pending = service.importCaseFile({
      file: csvFile([row()]),
      referenceDate: REFERENCE_DATE,
    });
    await paused.started;
    role = 'read-only';
    paused.release();
    const outcome = mustNotSave(await pending);
    expect(outcome.write).toEqual({
      kind: 'not-writer',
      reason: 'lock-request-failed',
      failureRecorded: true,
    });
    expect(outcome.unsavedReport).not.toBeNull();
    expect(await dataCounts(db)).toEqual(EMPTY);
    expect(await storeRevision(db)).toBe(0);
    expect(await markers(db)).toEqual([
      expect.objectContaining({ kind: 'import', status: 'failed', failureCause: 'unknown' }),
    ]);
  });
});
describe('ImportService: local-only processing', () => {
  it('makes no network request and writes nothing to the console', async () => {
    const db = await fresh.open();
    const fetchSpy = vi.fn();
    const xhrSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', xhrSpy);
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const { service } = importHarness(db);
    mustCommit(
      await service.importCaseFile({
        file: csvFile([row(), row({ narrative: STRONG_NARRATIVE })], 'Mrs Example.csv'),
        referenceDate: REFERENCE_DATE,
      }),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
  it('service source uses no network, other storage, console, transaction, or direct repository writes', () => {
    for (const file of [
      'src/services/import-service.ts',
      'src/core/intake/import-diagnostics.ts',
    ]) {
      const source = readFileSync(path.join(root, file), 'utf8');
      expect(source, file).not.toMatch(
        /fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|caches\.|console\.|\.transaction\(|indexedDB|addStoredCase|addImportBatch|addImportReport|addFinding|addValidationRun|postMessage|Worker|setTimeout|setInterval/,
      );
      expect(source, file).not.toMatch(/screening-run|enumeratePairs|scorePair|comparePair/);
    }
  });
});
