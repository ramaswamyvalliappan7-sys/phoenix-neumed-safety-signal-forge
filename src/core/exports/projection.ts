// Export projection, export-time privacy gate, notice, and file name (task 20.1; design 2, 9.1,
// and 10; ADS-18.6, ADS-18.7, ADS-18.8, ADS-18.13, ADS-18.18).
//
// Pure functions over plain data. The caller reads the Local_Store first (one read-only snapshot)
// and builds the rows; nothing here reads storage, the clock, or the browser.
//
// The privacy gate works on the complete projection before any file text exists:
// - a "screened" cell goes through screenValue: a strong match refuses the whole export, a weak
//   match is replaced with "[REDACTED]" in the projection only (the stored value is never touched);
// - a "generated-id" cell must match its exact identifier format, and a malformed one refuses the
//   whole export (see the documented deviation in columns.ts);
// - a final recheck repeats both on the cells that will be serialized.
// Failures name only the column, a safe row identifier, and a category or reason. They never carry
// the cell value or any part of it.
import { buildCsvNotice, noticeColumn } from '../csv/notice.ts';
import { formatTenths, serializeCsv, type CsvColumn, type CsvResult } from '../csv/serialize.ts';
import { isIdentifier } from '../ids.ts';
import { screenValue, type PrivacyCategory } from '../privacy/screen.ts';
import type { IsoUtc } from '../types.ts';
import {
  EXPORT_FILE_LABELS,
  GENERATED_IDENTIFIER_VALIDATORS,
  isRowIdentifier,
  type ExportType,
  type ProjectionColumn,
} from './columns.ts';

export interface ProjectionRow {
  /**
   * A generated identifier or Pair_Key of the row. Used only for numeric-validation failures
   * (ADS-18.18). It is never shown in a privacy or identifier refusal.
   */
  rowId: string;
  /**
   * The Record_ID or Decision_Entry_ID that a privacy or identifier refusal may show (ADS-18.7).
   * It is a separate stored value, checked against its exact format when a refusal is built.
   */
  refusalId: string;
  /** Per-column replacements of refusalId (the record-A and record-B fields of a candidate pair). */
  refusalIdByColumn?: Readonly<Record<string, string>>;
  cells: Readonly<Record<string, string | number>>;
}

export interface ExportFile {
  fileName: string;
  text: string;
  mediaType: string;
}

export const EXPORT_MEDIA_TYPE = 'text/csv;charset=utf-8';

export type ScreenFailure =
  | { kind: 'privacy'; field: string; rowId: string | null; category: PrivacyCategory }
  | { kind: 'identifier'; field: string; rowId: string | null }
  | { kind: 'cell'; field: string; rowId: string | null };

export type ScreenResult =
  { ok: true; rows: ProjectionRow[]; redactedCount: number } | ({ ok: false } & ScreenFailure);

const ROW_IDENTIFIER_FIELD = 'row_identifier';

function cellOf(row: ProjectionRow, name: string): unknown {
  return Object.hasOwn(row.cells, name) ? row.cells[name] : undefined;
}

/**
 * The identifier a privacy or identifier refusal shows for one column of a row: a Record_ID or a
 * Decision_Entry_ID in exact format, or null when none can be established. Never a Pair_Key,
 * Comment_ID, or any other value.
 */
function refusalIdFor(row: ProjectionRow, field: string): string | null {
  const byColumn = row.refusalIdByColumn;
  const chosen =
    byColumn !== undefined && Object.hasOwn(byColumn, field) ? byColumn[field] : row.refusalId;
  return isIdentifier('rec', chosen) || isIdentifier('dec', chosen) ? chosen : null;
}

/**
 * The privacy gate. Returns the rows to serialize, with weak matches redacted, or the first
 * failure in row and column order. The input rows are never changed.
 */
export function screenProjection(
  columns: readonly ProjectionColumn[],
  rows: readonly ProjectionRow[],
): ScreenResult {
  let redactedCount = 0;
  const out: ProjectionRow[] = [];
  for (const row of rows) {
    if (!isRowIdentifier(row.rowId)) {
      return { ok: false, kind: 'identifier', field: ROW_IDENTIFIER_FIELD, rowId: null };
    }
    const cells: Record<string, string | number> = {};
    for (const column of columns) {
      const raw = cellOf(row, column.name);
      const handling = column.handling;
      if (handling.kind === 'numeric') {
        // The Type_Aware_Serializer validates numeric cells; anything else becomes NaN, which fails there.
        cells[column.name] = typeof raw === 'number' || typeof raw === 'string' ? raw : Number.NaN;
        continue;
      }
      if (typeof raw !== 'string') {
        return {
          ok: false,
          kind: 'cell',
          field: column.name,
          rowId: refusalIdFor(row, column.name),
        };
      }
      if (
        handling.kind === 'generated-id' &&
        !(handling.alternateScreenedText !== undefined && raw === handling.alternateScreenedText)
      ) {
        if (!GENERATED_IDENTIFIER_VALIDATORS[handling.id](raw)) {
          return {
            ok: false,
            kind: 'identifier',
            field: column.name,
            rowId: refusalIdFor(row, column.name),
          };
        }
        cells[column.name] = raw;
        continue;
      }
      const screened = screenValue(column.name, raw);
      const strong = screened.matches.find((match) => match.strength === 'strong');
      if (strong !== undefined) {
        return {
          ok: false,
          kind: 'privacy',
          field: column.name,
          rowId: refusalIdFor(row, column.name),
          category: strong.category,
        };
      }
      if (screened.redacted) redactedCount += 1;
      cells[column.name] = screened.value;
    }
    out.push({ ...row, cells });
  }
  return { ok: true, rows: out, redactedCount };
}

/**
 * Final check of the cells that will be serialized: every identifier still has its exact format
 * and no screened cell has any pattern match left (a weak match must already be "[REDACTED]").
 */
export function recheckProjection(
  columns: readonly ProjectionColumn[],
  rows: readonly ProjectionRow[],
): ScreenFailure | null {
  for (const row of rows) {
    if (!isRowIdentifier(row.rowId)) {
      return { kind: 'identifier', field: ROW_IDENTIFIER_FIELD, rowId: null };
    }
    for (const column of columns) {
      const handling = column.handling;
      if (handling.kind === 'numeric') continue;
      const raw = cellOf(row, column.name);
      if (typeof raw !== 'string') {
        return { kind: 'cell', field: column.name, rowId: refusalIdFor(row, column.name) };
      }
      if (
        handling.kind === 'generated-id' &&
        !(handling.alternateScreenedText !== undefined && raw === handling.alternateScreenedText)
      ) {
        if (!GENERATED_IDENTIFIER_VALIDATORS[handling.id](raw)) {
          return { kind: 'identifier', field: column.name, rowId: refusalIdFor(row, column.name) };
        }
        continue;
      }
      const first = screenValue(column.name, raw).matches[0];
      if (first !== undefined) {
        return {
          kind: 'privacy',
          field: column.name,
          rowId: refusalIdFor(row, column.name),
          category: first.category,
        };
      }
    }
  }
  return null;
}

export interface ExportNoticeParts {
  /** The Reference_Date text of the latest validation run, or null when none exists. */
  referenceDate: string | null;
  severityConfigurationId: string;
  /** Screening exports only: the Configuration_Version of each exported row, or of a completed run. */
  configurationVersions?: readonly string[];
  /** Screening exports only: no completed Screening_Run exists, so no version can be stated. */
  noScreeningRun?: boolean;
}

/** The locked-wording clause for a screening export when no completed Screening_Run exists. */
export const NO_SCREENING_RUN_TEXT = 'none (no screening run)';

export type NoticeResult =
  | { ok: true; text: string }
  | { ok: false; kind: 'identifier' }
  | { ok: false; kind: 'privacy'; category: PrivacyCategory };

/**
 * Builds the locked notice text. The embedded Severity_Configuration identifier and
 * Configuration_Versions are format-validated; the remaining notice text (with each identifier
 * replaced by a neutral token) is screened. The wording itself is never changed.
 */
export function buildExportNotice(parts: ExportNoticeParts): NoticeResult {
  if (
    !GENERATED_IDENTIFIER_VALIDATORS['severity-configuration-id'](parts.severityConfigurationId)
  ) {
    return { ok: false, kind: 'identifier' };
  }
  const noRun = parts.noScreeningRun === true;
  const versions = parts.configurationVersions;
  // "No screening run" and a stated version exclude each other; a stated version is never invented.
  if (noRun && versions !== undefined) return { ok: false, kind: 'identifier' };
  if (versions !== undefined) {
    if (versions.length === 0) return { ok: false, kind: 'identifier' };
    for (const version of versions) {
      if (!GENERATED_IDENTIFIER_VALIDATORS['configuration-version'](version)) {
        return { ok: false, kind: 'identifier' };
      }
    }
  }
  const text = buildCsvNotice({
    referenceDate: parts.referenceDate,
    severityConfigurationId: parts.severityConfigurationId,
    ...(noRun
      ? { configurationVersion: NO_SCREENING_RUN_TEXT }
      : versions === undefined
        ? {}
        : { configurationVersion: versions.join(', ') }),
  });
  let ordinary = text.replaceAll(parts.severityConfigurationId, '[identifier]');
  for (const version of versions ?? []) ordinary = ordinary.replaceAll(version, '[identifier]');
  const first = screenValue('notice', ordinary).matches[0];
  if (first !== undefined) return { ok: false, kind: 'privacy', category: first.category };
  return { ok: true, text };
}

/** Serializes the projection with the Type_Aware_Serializer; `notice` is always the last column. */
export function serializeProjection(
  columns: readonly ProjectionColumn[],
  rows: readonly ProjectionRow[],
  noticeText: string,
): CsvResult {
  const csvColumns: CsvColumn<ProjectionRow>[] = columns.map((column) => ({
    name: column.name,
    type: column.handling.kind === 'numeric' ? 'numeric' : 'text',
    get: (row) => cellOf(row, column.name) as string | number,
    rowId: (row) => row.rowId,
  }));
  csvColumns.push(noticeColumn<ProjectionRow>(noticeText, (row) => row.rowId));
  return serializeCsv(csvColumns, rows);
}

/** Integer tenths as a numeric cell; anything that is not a safe integer fails validation (NaN). */
export function tenthsCell(tenths: unknown): string | number {
  return typeof tenths === 'number' && Number.isSafeInteger(tenths)
    ? formatTenths(tenths)
    : Number.NaN;
}

/** A points value that is a whole number of tenths; anything else fails validation (NaN). */
export function pointsCell(points: unknown): string | number {
  if (typeof points !== 'number' || !Number.isFinite(points)) return Number.NaN;
  const tenths = Math.round(points * 10);
  return Math.abs(points * 10 - tenths) <= 1e-9 ? tenthsCell(tenths) : Number.NaN;
}

const FILE_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;

/**
 * `pnssf_<type>_YYYYMMDDTHHMMSSmmmZ.csv` (UTC, millisecond precision), or null when the timestamp is
 * not a UTC ISO 8601 value. Two exports in different milliseconds get different names; uniqueness
 * is not guaranteed (two exports started in the same millisecond share a name).
 */
export function exportFileName(type: ExportType, generatedAt: IsoUtc): string | null {
  const m = FILE_TIMESTAMP.exec(generatedAt);
  if (m === null) return null;
  const ms = Date.parse(generatedAt);
  if (Number.isNaN(ms) || new Date(ms).toISOString() !== generatedAt) return null;
  return `pnssf_${EXPORT_FILE_LABELS[type]}_${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}${m[6]}${m[7]}Z.csv`;
}
