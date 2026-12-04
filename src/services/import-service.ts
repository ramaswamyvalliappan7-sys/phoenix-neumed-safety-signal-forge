// ImportService: imports one synthetic Case_File into the Local_Store (task 9.1; design 2,
// 3, 4, 8.2, and "Data Models"; INT-1, INT-2, INT-3.6, INT-3.11, INT-6.1, INT-6.13, INT-8.4,
// ADS-1.1 to ADS-1.3, ADS-15.12).
//
// Steps, all in this browser tab (nothing is uploaded or sent anywhere):
// 1. The stated Reference_Date and the validation configuration are checked first. A
//    refused import reads no file and stores nothing. Today's date is never substituted.
// 2. The file is read with the File API. An oversized file is refused from its size
//    metadata before its bytes are read; a read failure is the Structural_Rejection
//    "unreadable". File API error messages are never kept or shown.
// 3. parseCaseFile performs the structural checks (strict UTF-8, BOM, RFC 4180 quoting,
//    exact header names, 2 MB and 500-row limits by default).
// 4. Every parsed row is screened with screenRow before anything else happens to its
//    values, then mapped with mapRow. Each row falls into exactly one accounting
//    category: case stored, case rejected (strong privacy match), or row unparseable
//    (parser or mapping row error).
// 5. Inside runWrite's preparation step (outside any write transaction): the
//    Severity_Configuration identifier is hashed, identifiers and the import time are
//    taken, accepted rows are normalized, repeated Case_References are warned about,
//    cases are validated with the stated Reference_Date, and the sanitized Import_Report
//    is built.
// 6. One runWrite call commits everything together or nothing:
//    - at least one accepted case: WriteKind 'import' with one Import_Batch, every case,
//      one ValidationRun, the case-linked Findings, and the Import_Report;
//    - a Structural_Rejection, or a readable file with no accepted case: WriteKind
//      'import-report' with the Import_Report only (scientific-lead decision 2 of task 9.1
//      extends 'import-report' to the second situation). No Import_Batch, case,
//      ValidationRun, or Finding is stored then.
//
// Findings. The case-linked findings store receives only Findings of stored cases:
// validation Findings (with the ValidationRun identifier) and the import-time Findings
// PRIVACY-WEAK-REDACTED, NORMALIZATION-FAILED, and IMPORT-DUP-REFERENCE (with the
// Record_ID and validationRunId null). The fixed import diagnostics PRIVACY-STRONG-REJECTED
// and ROW-UNPARSEABLE (core/intake/import-diagnostics.ts) exist only in the Import_Report.
// The Import_Report's rowFindings lists every Finding of the attempt once, and
// findingsBySeverity counts exactly that list, so no Finding is counted twice. The
// severities of the catalogue import rules come from the Severity_Configuration.
//
// Privacy. A rejected row's values, a flagged value, and a flagged file name are held
// only in local variables and are never stored, returned, or logged; the file name is
// stored as "[REDACTED]" when any pattern matched it, and its rows are still processed.
// Screening is heuristic and does not make data anonymous; only synthetic data may be
// imported.
//
// Results. "committed" is returned only after runWrite reports that its commit
// transaction completed. Every other outcome stored nothing of the operation; an Import_
// Report built during preparation is then returned as `unsavedReport` and was NOT stored.
//
// Scope. This service does not start duplicate screening (task 9.2): a committed import
// is complete on its own, and a later screening failure never undoes it.
import { canonicalJson } from '../core/canonical-json.ts';
import { DEFAULT_INTAKE_LIMITS } from '../core/intake/columns.ts';
import { duplicateReferenceWarnings } from '../core/intake/duplicate-references.ts';
import {
  PRIVACY_WEAK_REDACTED_RULE_ID,
  rowUnparseableFinding,
  strongRejectionFindings,
  structuralRejectionText,
  weakRedactionFindings,
} from '../core/intake/import-diagnostics.ts';
import { mapRow } from '../core/intake/map-row.ts';
import { caseContentFingerprint } from '../core/intake/repeat-content.ts';
import { normalizeIntake, readIsoDate } from '../core/intake/normalize.ts';
import { STRUCTURAL_REASONS, parseCaseFile, type ParsedFile } from '../core/intake/parse.ts';
import { REDACTED_PLACEHOLDER, screenRow, screenValue } from '../core/privacy/screen.ts';
import type {
  BatchId,
  CaseDraft,
  Clock,
  Finding,
  FindingDraft,
  Hasher,
  IdGenerator,
  ImportBatch,
  ImportReport,
  IntakeLimits,
  IsoDate,
  IsoUtc,
  RecordId,
  Severity,
  StoredCase,
  StructuralReason,
  ValidationConfig,
  ValidationRun,
  ValidationRunId,
  WriteResult,
} from '../core/types.ts';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  IMPORT_RULE_IDS,
  SEVERITIES,
  checkValidationConfigFile,
  createValidationConfig,
  type ValidationConfigFile,
} from '../core/validation/config.ts';
import { validateCase } from '../core/validation/validate-case.ts';
import { PreparationCancelled, type RunWrite } from '../storage/run-write.ts';
import type { PnssfDatabase } from '../storage/schema.ts';
import { listImportBatches, storedCasesByBatchId } from '../storage/source-data.ts';
import { copy } from '../ui/copy.ts';
/**
 * The part of a browser File that the service uses. A File chosen in a file picker
 * satisfies it; tests may pass an equivalent object. Only `name`, `size`, and
 * `arrayBuffer()` are read; the file stays on the device.
 */
export interface CaseFileInput {
  readonly name: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export interface ImportServiceDependencies {
  /** runWrite created with the WriterCoordinator of this tab (design 8.1, 8.2). */
  runWrite: RunWrite;
  clock: Clock;
  ids: IdGenerator;
  hasher: Hasher;
  /** Defaults to the bundled demonstration configuration; re-checked on creation. */
  validationConfigFile?: ValidationConfigFile;
  /** Defaults to DEFAULT_INTAKE_LIMITS (2 MB, 500 data rows, 3 repeating items). */
  limits?: IntakeLimits;
  /**
   * The Local_Store, read only for the repeated-content check before an import is saved.
   * Without it no repeated-content check is made (the import behaves as before).
   */
  db?: PnssfDatabase;
}
export interface ImportRequest {
  file: CaseFileInput;
  /** The Reference_Date stated for this import, YYYY-MM-DD. */
  referenceDate: IsoDate;
  /** Cancels the import while it is being prepared (runWrite's cancellation path). */
  signal?: AbortSignal;
  /**
   * The Case_Content_Fingerprint of a 'repeat-detected' outcome that the user chose to import
   * again. The import goes ahead only when the file still has exactly this fingerprint; any
   * other content is checked again.
   */
  confirmedRepeatFingerprint?: string;
}

/** An earlier Import_Batch whose stored cases have the same content as the chosen file. */
export interface RepeatedContentMatch {
  batchId: BatchId;
  /** The file name as stored (screened; may be [REDACTED]). */
  fileName: string;
  importedAt: IsoUtc;
  storedCaseCount: number;
}
/** What an import attempt stored, or would have stored. */
export interface ImportSummary {
  writeKind: 'import' | 'import-report';
  report: ImportReport;
  batchId: BatchId | null;
  recordIds: RecordId[];
  validationRunId: ValidationRunId | null;
}
type NotCommitted = Exclude<WriteResult<ImportSummary>, { kind: 'committed' }>;
export type ImportOutcome =
  | ({ kind: 'committed'; revision: number; notified: boolean } & ImportSummary)
  | {
      kind: 'not-saved';
      writeKind: 'import' | 'import-report';
      /** runWrite's result; its message is privacy-neutral and states that nothing was saved. */
      write: NotCommitted;
      /** The report built during preparation, if any. It was NOT stored. */
      unsavedReport: ImportReport | null;
    }
  | {
      kind: 'refused';
      reason: 'invalid-reference-date' | 'invalid-configuration';
      message: string;
    }
  | {
      /**
       * Nothing was saved: the cases of this file have the same content as the cases of at
       * least one earlier Import_Batch. Importing again needs confirmedRepeatFingerprint.
       */
      kind: 'repeat-detected';
      fingerprint: string;
      /** Cases the file would store. */
      caseCount: number;
      /** Earlier batches with the same case content, in ascending import time. */
      matches: RepeatedContentMatch[];
    };
export interface ImportService {
  importCaseFile(request: ImportRequest): Promise<ImportOutcome>;
}
interface AcceptedRow {
  rowNumber: number;
  draft: CaseDraft;
  weakMatches: ReturnType<typeof screenRow>['matches'];
}
interface ClassifiedRows {
  rowsRead: number;
  accepted: AcceptedRow[];
  reportOnly: FindingDraft[];
  casesRejected: number;
  rowsUnparseable: number;
}
type RowsFile = Extract<ParsedFile, { kind: 'rows' }>;
function isPositiveWholeNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
/** A real calendar date written as YYYY-MM-DD. */
export function isReferenceDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  return readIsoDate(value)?.method === 'iso-date-day';
}
/** The file name as stored: unchanged when no pattern matched, otherwise "[REDACTED]". */
export function screenedFileName(name: string): string {
  const screened = screenValue('file_name', name);
  return screened.redacted ? REDACTED_PLACEHOLDER : screened.value;
}
function rejection(reasons: readonly StructuralReason[]): ParsedFile {
  const found = new Set(reasons);
  return {
    kind: 'structural-rejection',
    reasons: STRUCTURAL_REASONS.filter((reason) => found.has(reason)),
  };
}
/**
 * Reads the file locally and runs the structural checks. A file whose stated size exceeds
 * the limit is not read; it receives the reasons parseCaseFile gives an oversized file
 * ("too-large", and "not-csv" when the name does not end in .csv).
 */
async function readAndParse(
  file: CaseFileInput,
  limits: IntakeLimits,
): Promise<{ parsed: ParsedFile; name: string }> {
  let name = '';
  let size: unknown;
  try {
    const rawName: unknown = file.name;
    name = typeof rawName === 'string' ? rawName : '';
    size = file.size;
  } catch {
    return { parsed: rejection(['unreadable']), name };
  }
  if (typeof size === 'number' && size > limits.maxBytes) {
    const reasons: StructuralReason[] = name.toLowerCase().endsWith('.csv')
      ? ['too-large']
      : ['not-csv', 'too-large'];
    return { parsed: rejection(reasons), name };
  }
  let bytes: Uint8Array;
  try {
    const buffer: unknown = await file.arrayBuffer();
    if (Object.prototype.toString.call(buffer) !== '[object ArrayBuffer]') {
      return { parsed: rejection(['unreadable']), name };
    }
    bytes = new Uint8Array(buffer as ArrayBuffer);
  } catch {
    // The File API error is dropped: its message may name the file.
    return { parsed: rejection(['unreadable']), name };
  }
  return { parsed: parseCaseFile(bytes, name, limits), name };
}
/** Screens every parsed row first, then maps it, and puts each row in one category. */
function classifyRows(parsed: RowsFile): ClassifiedRows {
  const reportOnly: FindingDraft[] = parsed.rowErrors.map(rowUnparseableFinding);
  const accepted: AcceptedRow[] = [];
  let casesRejected = 0;
  let rowsUnparseable = parsed.rowErrors.length;
  for (const row of parsed.rows) {
    const screened = screenRow(row.values); // privacy boundary: before any other processing
    const mapped = mapRow(screened, row.rowNumber);
    if (mapped.kind === 'privacy-rejected') {
      casesRejected += 1;
      reportOnly.push(...strongRejectionFindings(mapped.rowNumber, mapped.matches));
    } else if (mapped.kind === 'row-error') {
      rowsUnparseable += 1;
      reportOnly.push(rowUnparseableFinding(mapped.error));
    } else {
      accepted.push({
        rowNumber: row.rowNumber,
        draft: mapped.draft,
        weakMatches: screened.matches,
      });
    }
  }
  return {
    rowsRead: parsed.rows.length + parsed.rowErrors.length,
    accepted,
    reportOnly,
    casesRejected,
    rowsUnparseable,
  };
}
function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { Error: 0, Warning: 0, Information: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}
/** Stable order by row number; Findings without a row number come last. */
function byRow(findings: readonly Finding[]): Finding[] {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => {
      const ra = a.finding.rowNumber ?? Number.MAX_SAFE_INTEGER;
      const rb = b.finding.rowNumber ?? Number.MAX_SAFE_INTEGER;
      return ra - rb || a.index - b.index;
    })
    .map(({ finding }) => finding);
}
function checkConfigFile(file: ValidationConfigFile): ValidationConfigFile | null {
  const checked = checkValidationConfigFile(file);
  if (!checked.ok) return null;
  // validateCase reads the controlled-value lists of the bundled file, so a configuration
  // with different lists would be recorded but not applied; it is refused instead.
  if (
    canonicalJson(checked.file.controlledValues) !==
    canonicalJson(DEFAULT_VALIDATION_CONFIG_FILE.controlledValues)
  ) {
    return null;
  }
  return checked.file;
}
/** Creates the ImportService for one tab. */
export function createImportService(deps: ImportServiceDependencies): ImportService {
  const limits = deps.limits ?? DEFAULT_INTAKE_LIMITS;
  if (
    !isPositiveWholeNumber(limits.maxBytes) ||
    !isPositiveWholeNumber(limits.maxRows) ||
    !isPositiveWholeNumber(limits.maxRepeatingItems)
  ) {
    throw new TypeError('createImportService requires positive whole-number intake limits.');
  }
  const configFile = checkConfigFile(deps.validationConfigFile ?? DEFAULT_VALIDATION_CONFIG_FILE);
  async function findRepeatedContent(
    db: PnssfDatabase,
    accepted: readonly AcceptedRow[],
  ): Promise<{ fingerprint: string; matches: RepeatedContentMatch[] }> {
    const fingerprint = await caseContentFingerprint(
      accepted.map((row) => row.draft),
      deps.hasher,
    );
    const matches: RepeatedContentMatch[] = [];
    for (const batch of await listImportBatches(db)) {
      // Only a batch with the same number of stored cases can have the same content.
      if (batch.storedCaseCount !== accepted.length) continue;
      const stored = await storedCasesByBatchId(db, batch.batchId);
      if (stored.length !== accepted.length) continue;
      if ((await caseContentFingerprint(stored, deps.hasher)) !== fingerprint) continue;
      matches.push({
        batchId: batch.batchId,
        fileName: batch.fileName,
        importedAt: batch.importedAt,
        storedCaseCount: batch.storedCaseCount,
      });
    }
    return { fingerprint, matches };
  }
  async function importCaseFile(request: ImportRequest): Promise<ImportOutcome> {
    const { file, referenceDate, signal } = request;
    if (!isReferenceDate(referenceDate)) {
      return {
        kind: 'refused',
        reason: 'invalid-reference-date',
        message: copy.importReferenceDateInvalid,
      };
    }
    if (configFile === null) {
      return {
        kind: 'refused',
        reason: 'invalid-configuration',
        message: copy.importConfigurationInvalid,
      };
    }
    const { parsed, name } = await readAndParse(file, limits);
    const fileName = screenedFileName(name);
    const rows = parsed.kind === 'rows' ? classifyRows(parsed) : null;
    const writeKind: ImportSummary['writeKind'] =
      rows !== null && rows.accepted.length > 0 ? 'import' : 'import-report';
    // Repeated-content check: read only, before runWrite, so a warned import saves nothing.
    if (deps.db !== undefined && rows !== null && rows.accepted.length > 0) {
      const repeat = await findRepeatedContent(deps.db, rows.accepted);
      if (repeat.matches.length > 0 && request.confirmedRepeatFingerprint !== repeat.fingerprint) {
        return {
          kind: 'repeat-detected',
          fingerprint: repeat.fingerprint,
          caseCount: rows.accepted.length,
          matches: repeat.matches,
        };
      }
    }
    // Holder for the summary built inside prepare, so that a report built but not saved can
    // be returned as unsavedReport.
    const prepared: { summary: ImportSummary | null } = { summary: null };
    const write = await deps.runWrite<ImportSummary>(writeKind, async () => {
      const config: ValidationConfig = await createValidationConfig(configFile, deps.hasher);
      if (signal?.aborted === true) throw new PreparationCancelled();
      const at = deps.clock.nowUtc();
      const keep = (summary: ImportSummary): ImportSummary => {
        prepared.summary = summary;
        return summary;
      };
      const reportId = deps.ids.next('rep');
      const severityConfiguration: Record<string, Severity> = { ...config.severities };
      const findingOf = (
        draft: FindingDraft,
        validationRunId: ValidationRunId | null,
      ): Finding => ({
        findingId: deps.ids.next('fnd'),
        validationRunId,
        ...draft,
      });
      const configuredSeverity = (ruleId: string): Severity => {
        const severity = Object.hasOwn(config.severities, ruleId)
          ? config.severities[ruleId]
          : undefined;
        if (severity === undefined || !SEVERITIES.includes(severity)) {
          throw new TypeError('The Severity_Configuration has no severity for an import rule.');
        }
        return severity;
      };
      // Catalogue import rules take their severity from the Severity_Configuration; the
      // fixed import diagnostics keep their fixed Error severity.
      const configured = (draft: FindingDraft): FindingDraft =>
        IMPORT_RULE_IDS.includes(draft.ruleId)
          ? { ...draft, severity: configuredSeverity(draft.ruleId) }
          : draft;
      const report = (
        batchId: BatchId | null,
        structuralRejections: ImportReport['structuralRejections'],
        counts: Omit<ImportReport['counts'], 'findingsBySeverity'>,
        rowFindings: Finding[],
      ): ImportReport => ({
        reportId,
        createdAt: at,
        fileName,
        batchId,
        referenceDate,
        severityConfigurationId: config.severityConfigurationId,
        severityConfiguration,
        structuralRejections,
        counts: { ...counts, findingsBySeverity: countBySeverity(rowFindings) },
        rowFindings,
        notice: copy.importReportNotice,
      });
      if (parsed.kind === 'structural-rejection' || rows === null) {
        const reasons: readonly StructuralReason[] =
          parsed.kind === 'structural-rejection' ? parsed.reasons : ['unreadable'];
        const rejected = report(
          null,
          reasons.map((reason) => ({ reason, message: structuralRejectionText(reason, limits) })),
          { rowsRead: 0, casesStored: 0, casesRejected: 0, rowsUnparseable: 0 },
          [],
        );
        const summary = keep({
          writeKind,
          report: rejected,
          batchId: null,
          recordIds: [],
          validationRunId: null,
        });
        return {
          kind: 'import-report',
          adds: [{ store: 'importReports', items: [rejected] }],
          result: summary,
        };
      }
      const counts = {
        rowsRead: rows.rowsRead,
        casesStored: rows.accepted.length,
        casesRejected: rows.casesRejected,
        rowsUnparseable: rows.rowsUnparseable,
      };
      const reportOnly = rows.reportOnly.map((draft) => findingOf(draft, null));
      if (rows.accepted.length === 0) {
        const only = report(null, [], counts, byRow(reportOnly));
        const summary = keep({
          writeKind,
          report: only,
          batchId: null,
          recordIds: [],
          validationRunId: null,
        });
        return {
          kind: 'import-report',
          adds: [{ store: 'importReports', items: [only] }],
          result: summary,
        };
      }
      const batchId: BatchId = deps.ids.next('bat');
      const validationRunId: ValidationRunId = deps.ids.next('val');
      const weakSeverity = configuredSeverity(PRIVACY_WEAK_REDACTED_RULE_ID);
      const recordByRow = new Map<number, RecordId>();
      const cases: StoredCase[] = [];
      const importTime: FindingDraft[] = [];
      for (const row of rows.accepted) {
        const recordId: RecordId = deps.ids.next('rec');
        recordByRow.set(row.rowNumber, recordId);
        const { normalizations, findings } = normalizeIntake(row.draft);
        cases.push({ ...row.draft, recordId, batchId, importedAt: at, normalizations });
        const weak = weakRedactionFindings(
          row.rowNumber,
          row.draft.caseReference,
          row.weakMatches,
          weakSeverity,
        );
        importTime.push(
          ...weak.map((d) => ({ ...d, recordId })),
          ...findings.map((d) => ({ ...d, recordId })),
        );
      }
      for (const draft of duplicateReferenceWarnings(
        rows.accepted.map(({ rowNumber, draft }) => ({ rowNumber, draft })),
      )) {
        const recordId = draft.rowNumber === null ? undefined : recordByRow.get(draft.rowNumber);
        if (recordId === undefined)
          throw new TypeError('A repeated-reference warning has no record.');
        importTime.push({ ...draft, recordId });
      }
      const caseLinked: Finding[] = [
        ...importTime.map((draft) => findingOf(configured(draft), null)),
        ...cases.flatMap((stored) =>
          validateCase(stored, config, referenceDate).map((draft) =>
            findingOf(draft, validationRunId),
          ),
        ),
      ];
      const recordIds = cases.map((stored) => stored.recordId);
      const imported = report(batchId, [], counts, byRow([...caseLinked, ...reportOnly]));
      const batch: ImportBatch = {
        batchId,
        fileName,
        importedAt: at,
        storedCaseCount: cases.length,
        importReportId: reportId,
      };
      const run: ValidationRun = {
        validationRunId,
        createdAt: at,
        referenceDate,
        severityConfigurationId: config.severityConfigurationId,
        severityConfiguration,
        recordIds,
      };
      const summary = keep({ writeKind, report: imported, batchId, recordIds, validationRunId });
      return {
        kind: 'import',
        adds: [
          { store: 'batches', items: [batch] },
          { store: 'cases', items: cases },
          { store: 'validationRuns', items: [run] },
          { store: 'findings', items: caseLinked },
          { store: 'importReports', items: [imported] },
        ],
        result: summary,
      };
    });
    if (write.kind === 'committed') {
      return {
        kind: 'committed',
        revision: write.revision,
        notified: write.notified,
        ...write.result,
      };
    }
    return {
      kind: 'not-saved',
      writeKind,
      write,
      unsavedReport: prepared.summary === null ? null : prepared.summary.report,
    };
  }
  return Object.freeze({ importCaseFile });
}
