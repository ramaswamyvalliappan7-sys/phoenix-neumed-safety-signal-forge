// Read-only access to stored cases for the Case list and Case detail views (task 11.3;
// design 3, 4, 12.4, "Data Models"; INT-3.4, INT-3.5, INT-4.1, INT-5.1, INT-5.2, INT-5.10,
// INT-7.1, ADS-1.4, ADS-1.5).
//
// The reader only reads. It never calls runWrite, never opens a read-write transaction, and
// never asks for writer access, so it works the same in a Writer_Tab and a Read_Only_Tab.
// It shows stored data as stored: it does not normalize, validate, screen, or score
// anything again. Source_Data, Normalized_Values, and Findings come from their own stores
// through the accepted storage read functions.
//
// Which Findings belong to a case (design 4): the import-time Findings of the record
// (validationRunId null) plus the Findings of the latest validation run that covered the
// record. Findings of earlier validation runs are kept in storage but not shown. Findings
// that name a validation run that is not stored are counted and reported, never shown as if
// they were current.
import type {
  BatchId,
  Finding,
  IsoUtc,
  Normalization,
  RecordId,
  Severity,
  SourceValue,
  StoredCase,
  ValidationRun,
} from '../core/types.ts';
import {
  findingsByRecordId,
  getStoredCase,
  listStoredCases,
  listValidationRuns,
  type PnssfDatabase,
} from '../storage/index.ts';

export const SEVERITY_ORDER: readonly Severity[] = Object.freeze([
  'Error',
  'Warning',
  'Information',
]);

/** One row of the Case list. */
export interface CaseListEntry {
  recordId: RecordId;
  caseReference: SourceValue;
  /** null for a record stored without a Batch_ID ("Batch unknown", ADS-1.5). */
  batchId: BatchId | null;
  /** null when the record has no import timestamp. */
  importedAt: IsoUtc | null;
  rowNumber: number;
  findingCounts: Record<Severity, number>;
  /** The rule identifiers of the shown Findings, each once, in code-unit order (task 13.1). */
  ruleIds: string[];
  /** The displayed Source_Data values as stored, for the case list search (task 13.1). */
  sourceFields: SourceField[];
}

/** Everything the Case detail view shows for one Record_ID. */
export interface CaseDetailData {
  record: StoredCase;
  /** Import-time Findings and Findings of the latest validation run, in display order. */
  findings: Finding[];
  /** The latest validation run that covered the record, or null if none is stored. */
  validationRun: ValidationRun | null;
  /** Stored Findings of the record that name a validation run that is not stored. */
  findingsWithMissingRun: number;
}

export interface CaseReader {
  /** Every stored case, one entry per Record_ID, never merged by Case_Reference. */
  listCases(): Promise<CaseListEntry[]>;
  /** The case with this Record_ID, or null when no such case is stored. */
  getCase(recordId: string): Promise<CaseDetailData | null>;
}

/** One Source_Data value with its documented column name. */
export interface SourceField {
  field: string;
  value: SourceValue;
}

function groupColumn(prefix: string, itemNumber: number, field: string): string {
  return `${prefix}_${itemNumber}_${field}`;
}

/**
 * Every Source_Data value of a stored case with its documented column name, in documented
 * column order. These are the names that Normalizations and Findings use in their `field`.
 * The values are returned as stored; nothing is changed or derived.
 */
export function sourceDataFields(record: StoredCase): SourceField[] {
  const s = record.source;
  const one = (field: string, value: SourceValue): SourceField => ({ field, value });
  return [
    one('case_reference', record.caseReference),
    one('receipt_date', s.receiptDate),
    one('report_type', s.reportType),
    one('seriousness', s.seriousness),
    one('patient_age', s.patient.age),
    one('patient_age_unit', s.patient.ageUnit),
    one('patient_sex', s.patient.sex),
    one('patient_weight_kg', s.patient.weightKg),
    one('reporter_qualification', s.reporter.qualification),
    one('reporter_country', s.reporter.country),
    ...s.suspects.flatMap((item, index) => [
      one(groupColumn('suspect', index + 1, 'name'), item.name),
      one(groupColumn('suspect', index + 1, 'dose'), item.dose),
      one(groupColumn('suspect', index + 1, 'dose_unit'), item.doseUnit),
      one(groupColumn('suspect', index + 1, 'route'), item.route),
      one(groupColumn('suspect', index + 1, 'start_date'), item.startDate),
      one(groupColumn('suspect', index + 1, 'stop_date'), item.stopDate),
    ]),
    ...s.events.flatMap((item, index) => [
      one(groupColumn('event', index + 1, 'term'), item.term),
      one(groupColumn('event', index + 1, 'onset_date'), item.onsetDate),
    ]),
    ...s.concomitants.map((item, index) =>
      one(groupColumn('concomitant', index + 1, 'name'), item.name),
    ),
    ...s.labs.flatMap((item, index) => [
      one(groupColumn('lab', index + 1, 'test'), item.test),
      one(groupColumn('lab', index + 1, 'result'), item.result),
      one(groupColumn('lab', index + 1, 'unit'), item.unit),
      one(groupColumn('lab', index + 1, 'date'), item.date),
    ]),
    one('outcome', s.outcome),
    one('narrative', s.narrative),
  ];
}

/**
 * The stored Normalization of each source field, matched by field name and by the source
 * text it records. Normalizations that match no shown source value are returned apart, so
 * that nothing stored is hidden and nothing is attached to the wrong value.
 */
export function matchNormalizations(
  fields: readonly SourceField[],
  normalizations: readonly Normalization[],
): { byField: Map<string, Normalization>; unmatched: Normalization[] } {
  const byField = new Map<string, Normalization>();
  const unmatched: Normalization[] = [];
  const sourceText = new Map(fields.map((item) => [item.field, item.value.text]));
  for (const normalization of normalizations) {
    const text = sourceText.get(normalization.field);
    if (text === normalization.sourceText && !byField.has(normalization.field)) {
      byField.set(normalization.field, normalization);
    } else {
      unmatched.push(normalization);
    }
  }
  return { byField, unmatched };
}

/** The latest stored validation run (ascending creation order) that covered the record. */
function latestRunFor(recordId: RecordId, runs: readonly ValidationRun[]): ValidationRun | null {
  let latest: ValidationRun | null = null;
  for (const run of runs) if (run.recordIds.includes(recordId)) latest = run;
  return latest;
}

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { Error: 0, Warning: 1, Information: 2 };

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Selects and orders the Findings of one record (see the module comment). */
export function currentFindings(
  recordId: RecordId,
  stored: readonly Finding[],
  runs: readonly ValidationRun[],
): { findings: Finding[]; validationRun: ValidationRun | null; findingsWithMissingRun: number } {
  const validationRun = latestRunFor(recordId, runs);
  const runIds = new Set(runs.map((run) => run.validationRunId));
  let findingsWithMissingRun = 0;
  const findings: Finding[] = [];
  for (const finding of stored) {
    if (finding.recordId !== recordId) continue;
    if (finding.validationRunId === null) findings.push(finding);
    else if (!runIds.has(finding.validationRunId)) findingsWithMissingRun += 1;
    else if (finding.validationRunId === validationRun?.validationRunId) findings.push(finding);
  }
  findings.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      compareText(a.field, b.field) ||
      compareText(a.ruleId, b.ruleId) ||
      compareText(a.findingId, b.findingId),
  );
  return { findings, validationRun, findingsWithMissingRun };
}

export function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { Error: 0, Warning: 0, Information: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}

/**
 * Default display order of the Case list: import time, then row in the Case_File, then
 * Record_ID; records without an import time come last. The case list sort controls
 * (case-list-query.ts, task 13.1) use the same order as their default and tie-breaker.
 */
function compareEntries(a: CaseListEntry, b: CaseListEntry): number {
  if (a.importedAt !== b.importedAt) {
    if (a.importedAt === null) return 1;
    if (b.importedAt === null) return -1;
    return compareText(a.importedAt, b.importedAt);
  }
  return a.rowNumber - b.rowNumber || compareText(a.recordId, b.recordId);
}

function isRecordIdText(value: unknown): value is RecordId {
  return typeof value === 'string' && value.startsWith('rec_') && value.length > 4;
}

/** A Case list and Case detail reader over the Local_Store. */
export function createCaseReader(deps: { openDatabase: () => Promise<PnssfDatabase> }): CaseReader {
  return Object.freeze({
    async listCases(): Promise<CaseListEntry[]> {
      const db = await deps.openDatabase();
      // Cases first, then validation runs, then Findings: every case, run, and Finding is
      // committed in one transaction, so later reads always include what earlier reads saw.
      const cases = await listStoredCases(db);
      const runs = await listValidationRuns(db);
      const entries = await Promise.all(
        cases.map(async (record): Promise<CaseListEntry> => {
          const stored = await findingsByRecordId(db, record.recordId);
          const { findings } = currentFindings(record.recordId, stored, runs);
          return {
            recordId: record.recordId,
            caseReference: record.caseReference,
            batchId: record.batchId ?? null,
            importedAt: record.importedAt ?? null,
            rowNumber: record.rowNumber,
            findingCounts: countBySeverity(findings),
            ruleIds: [...new Set(findings.map((item) => item.ruleId))].sort(compareText),
            sourceFields: sourceDataFields(record),
          };
        }),
      );
      return entries.sort(compareEntries);
    },

    async getCase(recordId: string): Promise<CaseDetailData | null> {
      if (!isRecordIdText(recordId)) return null;
      const db = await deps.openDatabase();
      const record = await getStoredCase(db, recordId);
      if (record === undefined) return null;
      const runs = await listValidationRuns(db);
      const stored = await findingsByRecordId(db, recordId);
      return { record, ...currentFindings(recordId, stored, runs) };
    },
  });
}
