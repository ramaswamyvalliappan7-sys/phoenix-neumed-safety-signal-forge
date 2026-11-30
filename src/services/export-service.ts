// ExportService: user-started CSV exports of the Local_Store (task 20.1; design 2, 8.1, 9.1, 10;
// ADS-18.4 to ADS-18.13, ADS-14.7, INT-7.3 to INT-7.9, INT-8.4).
//
// One call does, in this order:
// 1. reads every store the export needs in ONE read-only transaction (export-snapshot.ts), and
//    closes it before anything else happens;
// 2. builds the projection from the fixed column allowlist (export-projections.ts);
// 3. runs the privacy gate on the whole projection (strong match or malformed generated
//    identifier: no file at all; weak match: "[REDACTED]" in the file only) and rechecks it;
// 4. builds and checks the locked notice, serializes with the Type_Aware_Serializer, and builds
//    the file name;
// 5. only then hands the file to the browser download (an in-memory Blob; nothing is uploaded).
// A refusal or failure at any step leaves no file, no Blob, and no download attempt.
//
// The service never calls runWrite, never asks for the writer lock, never writes an operation
// marker, and never changes the Store_Revision, so it works in a Read_Only_Tab and offline. The
// stored data is never modified. No outcome, error, or log carries a cell value: refusals carry
// only a column name, a safe row identifier, and a category or reason.
//
// Reviewer_Comments are exported only when the request has includeHumanComments === true, and
// they are never part of any other export (INT-7.8, INT-7.9).
import {
  EXPORT_COLUMNS,
  EXPORT_MEDIA_TYPE,
  buildExportNotice,
  exportFileName,
  isExportType,
  recheckProjection,
  screenProjection,
  serializeProjection,
  type ExportFile,
  type ExportType,
  type ScreenFailure,
} from '../core/exports/index.ts';
import type { PrivacyCategory } from '../core/privacy/screen.ts';
import type { Clock, Hasher, ValidationRun } from '../core/types.ts';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  checkValidationConfigFile,
  createValidationConfig,
  type ValidationConfigFile,
} from '../core/validation/config.ts';
import type { PnssfDatabase } from '../storage/schema.ts';
import { readExportSnapshot } from './export-snapshot.ts';
import {
  ExportProjectionError,
  buildCandidateListRows,
  buildDecisionHistoryRows,
  buildReviewerCommentRows,
  buildValidationReportRows,
  type BuiltRows,
  type ExportContext,
} from './export-projections.ts';
import { compareValidationRuns } from './validation-run-reader.ts';

export interface ExportRequest {
  type: ExportType;
  /** Required to be exactly true for the reviewer-comments export; ignored by the others. */
  includeHumanComments?: boolean;
}

export type ExportFailureReason =
  'read-failed' | 'projection-failed' | 'provenance-missing' | 'download-failed';

export type ExportOutcome =
  | {
      /** The browser was asked to download the file. Whether it was saved cannot be observed. */
      kind: 'download-started';
      type: ExportType;
      fileName: string;
      rowCount: number;
      /** Screened values replaced with "[REDACTED]" in the file (stored values are unchanged). */
      redactedValueCount: number;
      storeRevision: number | null;
    }
  | { kind: 'refused-privacy'; field: string; rowId: string | null; category: PrivacyCategory }
  | { kind: 'refused-identifier'; field: string; rowId: string | null }
  | { kind: 'refused-numeric'; column: string; rowId: string }
  | { kind: 'refused-comments-not-enabled' }
  | { kind: 'failed'; reason: ExportFailureReason };

export interface ExportService {
  exportCsv(request: ExportRequest): Promise<ExportOutcome>;
}

export interface ExportServiceDependencies {
  openDatabase: () => Promise<PnssfDatabase>;
  clock: Clock;
  hasher: Hasher;
  /** Starts the browser download; throws when it cannot be started. Called only for a finished file. */
  download: (file: ExportFile) => void;
  /** The validation configuration whose Severity_Configuration identifier is used when no run exists. */
  validationConfigFile?: ValidationConfigFile;
}

interface Read {
  storeRevision: number | null;
  validationRuns: readonly ValidationRun[];
  build: (context: ExportContext) => BuiltRows;
}

const failed = (reason: ExportFailureReason): ExportOutcome => ({ kind: 'failed', reason });

function fromScreenFailure(failure: ScreenFailure): ExportOutcome {
  if (failure.kind === 'privacy') {
    return {
      kind: 'refused-privacy',
      field: failure.field,
      rowId: failure.rowId,
      category: failure.category,
    };
  }
  if (failure.kind === 'identifier') {
    return { kind: 'refused-identifier', field: failure.field, rowId: failure.rowId };
  }
  return failed('projection-failed');
}

async function readFor(db: PnssfDatabase, request: ExportRequest): Promise<Read> {
  switch (request.type) {
    case 'validation-report': {
      const s = await readExportSnapshot(db, ['validationRuns', 'findings'] as const);
      return {
        storeRevision: s.storeRevision,
        validationRuns: s.stores.validationRuns,
        build: (context) => buildValidationReportRows(s.stores, context),
      };
    }
    case 'candidate-list': {
      const s = await readExportSnapshot(db, [
        'validationRuns',
        'screeningRuns',
        'candidatePairs',
        'cases',
        'decisionEntries',
        'screeningConfigs',
      ] as const);
      return {
        storeRevision: s.storeRevision,
        validationRuns: s.stores.validationRuns,
        build: (context) => buildCandidateListRows(s.stores, context),
      };
    }
    case 'decision-history': {
      const s = await readExportSnapshot(db, [
        'validationRuns',
        'decisionEntries',
        'screeningConfigs',
        'screeningRuns',
      ] as const);
      return {
        storeRevision: s.storeRevision,
        validationRuns: s.stores.validationRuns,
        build: () => buildDecisionHistoryRows(s.stores),
      };
    }
    case 'reviewer-comments': {
      const s = await readExportSnapshot(db, [
        'validationRuns',
        'reviewerComments',
        'cases',
      ] as const);
      return {
        storeRevision: s.storeRevision,
        validationRuns: s.stores.validationRuns,
        build: () => buildReviewerCommentRows(s.stores),
      };
    }
  }
}

export function createExportService(deps: ExportServiceDependencies): ExportService {
  /** The identifier of the active Severity_Configuration, used when no validation run exists. */
  async function activeSeverityConfigurationId(): Promise<string> {
    const checked = checkValidationConfigFile(
      deps.validationConfigFile ?? DEFAULT_VALIDATION_CONFIG_FILE,
    );
    if (!checked.ok) throw new ExportProjectionError('provenance-missing');
    return (await createValidationConfig(checked.file, deps.hasher)).severityConfigurationId;
  }

  async function exportCsv(request: ExportRequest): Promise<ExportOutcome> {
    if (typeof request !== 'object' || request === null || !isExportType(request.type)) {
      return failed('projection-failed');
    }
    // Comments are exported only on the explicit opt-in (INT-7.8, INT-7.9).
    if (request.type === 'reviewer-comments' && request.includeHumanComments !== true) {
      return { kind: 'refused-comments-not-enabled' };
    }
    const type = request.type;

    // 1. One consistent read-only snapshot; the transaction is finished when this returns.
    let read: Read;
    try {
      read = await readFor(await deps.openDatabase(), request);
    } catch {
      return failed('read-failed');
    }

    // 2. Projection with the fixed column allowlist.
    const generatedAt = deps.clock.nowUtc();
    const latest = [...read.validationRuns].sort(compareValidationRuns).at(-1) ?? null;
    let built: BuiltRows;
    let severityConfigurationId: string;
    let versions: string[] | undefined;
    let noScreeningRun = false;
    try {
      built = read.build({ generatedAt, latestValidationRun: latest });
      severityConfigurationId =
        latest?.severityConfigurationId ?? (await activeSeverityConfigurationId());
      if (type === 'candidate-list' || type === 'decision-history') {
        versions = built.configurationVersions;
        if (versions.length === 0) {
          // A file with no rows states the version of the latest completed Screening_Run. Without one
          // it says so; a default configuration is never offered as evidence that a run occurred.
          if (built.fallbackConfigurationVersion === null) {
            noScreeningRun = true;
            versions = undefined;
          } else {
            versions = [built.fallbackConfigurationVersion];
          }
        }
      }
    } catch (error) {
      return failed(error instanceof ExportProjectionError ? error.reason : 'provenance-missing');
    }

    // 3. Privacy gate on the complete projection, then a final recheck of the exported cells.
    const columns = EXPORT_COLUMNS[type];
    const screened = screenProjection(columns, built.rows);
    if (!screened.ok) return fromScreenFailure(screened);
    const recheck = recheckProjection(columns, screened.rows);
    if (recheck !== null) return fromScreenFailure(recheck);

    // 4. Notice, serializer, file name. Nothing exists yet that could be downloaded.
    const notice = buildExportNotice({
      referenceDate: latest?.referenceDate ?? null,
      severityConfigurationId,
      ...(noScreeningRun ? { noScreeningRun: true } : {}),
      ...(versions === undefined ? {} : { configurationVersions: versions }),
    });
    if (!notice.ok) {
      return notice.kind === 'privacy'
        ? { kind: 'refused-privacy', field: 'notice', rowId: null, category: notice.category }
        : { kind: 'refused-identifier', field: 'notice', rowId: null };
    }
    let csv: ReturnType<typeof serializeProjection>;
    try {
      csv = serializeProjection(columns, screened.rows, notice.text);
    } catch {
      return failed('projection-failed');
    }
    if (!csv.ok) return { kind: 'refused-numeric', column: csv.column, rowId: csv.rowId };
    const fileName = exportFileName(type, generatedAt);
    if (fileName === null) return failed('projection-failed');
    const file: ExportFile = { fileName, text: csv.text, mediaType: EXPORT_MEDIA_TYPE };

    // 5. Hand the finished file to the browser download.
    try {
      deps.download(file);
    } catch {
      return failed('download-failed');
    }
    return {
      kind: 'download-started',
      type,
      fileName,
      rowCount: screened.rows.length,
      redactedValueCount: screened.redactedCount,
      storeRevision: read.storeRevision,
    };
  }

  return Object.freeze({ exportCsv });
}
