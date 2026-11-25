// parseCaseFile: decoding, CSV reading, and structural checks of a Case_File
// (task 3.1; design 3; INT-1.1, INT-1.3, INT-1.4, INT-1.7).
//
// Pure and deterministic: the caller passes the file bytes and name; nothing is
// read from the browser, stored, or logged. The returned rows are held only in
// memory so that the next step can screen them for privacy before anything is
// stored (INT-2.1). This function never stores or logs a value, and its
// messages never contain a value, a header name, or the file name.
//
// Order of the checks:
// 1. The input must be file bytes; otherwise "unreadable" is the only reason.
// 2. The file name must end in ".csv" (letter case ignored) and the size must
//    be within the limit. An oversized file is not decoded or read further.
// 3. Strict UTF-8 decoding; a leading byte order mark is removed. Invalid UTF-8
//    stops the checks.
// 4. The header (row 1) must be a readable CSV record; otherwise "not-csv".
// 5. Header names, trimmed of spaces, are checked for duplicates, names
//    outside the documented set, and missing required names; the data rows are
//    counted against the row limit. All of these reasons are collected.
// Every reason found is listed once, in the order of STRUCTURAL_REASONS. A
// structurally rejected file yields no rows (INT-1.3).
//
// Row numbers count CSV records with the header as row 1, so the first data
// row is row 2. A quoted value that contains line breaks is part of one row.
// A row that cannot be read is reported with its row number and a
// plain-language reason, and the other rows are still read (INT-1.4).
import type { IntakeLimits, RawRow, RowError, StructuralReason } from '../types.ts';
import { documentedHeaders, requiredHeaders } from './columns.ts';
import { readCsvRecords } from './csv-records.ts';
import { ROW_PROBLEM_TEXT, fieldCountMismatchText } from './messages.ts';

export type ParsedFile =
  | { kind: 'structural-rejection'; reasons: StructuralReason[] }
  | { kind: 'rows'; header: string[]; rows: RawRow[]; rowErrors: RowError[] };

/** Every StructuralReason, in the order in which reasons are listed. */
export const STRUCTURAL_REASONS: readonly StructuralReason[] = Object.freeze([
  'unreadable',
  'not-csv',
  'too-large',
  'too-many-rows',
  'invalid-utf8',
  'missing-required-header',
  'unrecognised-header',
  'duplicated-header',
]);

function isUint8Array(value: unknown): value is Uint8Array {
  // Realm-independent check (the bytes may come from another window or worker).
  return (
    ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]'
  );
}

function isPositiveWholeNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function assertLimits(limits: IntakeLimits): void {
  if (
    typeof limits !== 'object' ||
    limits === null ||
    !isPositiveWholeNumber(limits.maxBytes) ||
    !isPositiveWholeNumber(limits.maxRows) ||
    !isPositiveWholeNumber(limits.maxRepeatingItems)
  ) {
    throw new TypeError('parseCaseFile requires positive whole-number intake limits.');
  }
}

function hasCsvName(fileName: unknown): boolean {
  return typeof fileName === 'string' && fileName.toLowerCase().endsWith('.csv');
}

/** Strict UTF-8; the decoder removes one leading byte order mark. Null when invalid. */
function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Removes leading and trailing space characters (U+0020) only. */
function trimSpaces(name: string): string {
  return name.replace(/^ +| +$/g, '');
}

function rejection(found: ReadonlySet<StructuralReason>): ParsedFile {
  return {
    kind: 'structural-rejection',
    reasons: STRUCTURAL_REASONS.filter((reason) => found.has(reason)),
  };
}

function headerReasons(header: readonly string[], maxRepeatingItems: number): StructuralReason[] {
  const reasons: StructuralReason[] = [];
  const documented = new Set(documentedHeaders(maxRepeatingItems));
  const present = new Set(header);
  if (present.size !== header.length) reasons.push('duplicated-header');
  if (header.some((name) => !documented.has(name))) reasons.push('unrecognised-header');
  if (requiredHeaders().some((name) => !present.has(name))) reasons.push('missing-required-header');
  return reasons;
}

export function parseCaseFile(
  bytes: Uint8Array,
  fileName: string,
  limits: IntakeLimits,
): ParsedFile {
  assertLimits(limits);
  const found = new Set<StructuralReason>();

  if (!isUint8Array(bytes)) {
    found.add('unreadable');
    return rejection(found);
  }
  if (!hasCsvName(fileName)) found.add('not-csv');
  if (bytes.byteLength > limits.maxBytes) {
    found.add('too-large');
    return rejection(found);
  }

  const text = decodeUtf8(bytes);
  if (text === null) {
    found.add('invalid-utf8');
    return rejection(found);
  }

  // The header, up to maxRows data rows, and one more record to detect an excess.
  const records = readCsvRecords(text, limits.maxRows + 2);
  const headerRecord = records[0];
  if (headerRecord === undefined || headerRecord.kind !== 'fields') {
    found.add('not-csv');
    return rejection(found);
  }

  const header = headerRecord.fields.map(trimSpaces);
  for (const reason of headerReasons(header, limits.maxRepeatingItems)) found.add(reason);
  const dataRecords = records.slice(1);
  if (dataRecords.length > limits.maxRows) found.add('too-many-rows');
  if (found.size > 0) return rejection(found);

  const rows: RawRow[] = [];
  const rowErrors: RowError[] = [];
  for (const record of dataRecords) {
    const rowNumber = record.recordNumber;
    if (record.kind === 'empty') {
      rowErrors.push({ rowNumber, reason: ROW_PROBLEM_TEXT.empty });
    } else if (record.kind === 'malformed') {
      rowErrors.push({ rowNumber, reason: ROW_PROBLEM_TEXT[record.problem] });
    } else if (record.fields.length !== header.length) {
      rowErrors.push({
        rowNumber,
        reason: fieldCountMismatchText(record.fields.length, header.length),
      });
    } else {
      const values: Record<string, string> = {};
      header.forEach((name, index) => {
        values[name] = record.fields[index] ?? '';
      });
      rows.push({ rowNumber, values });
    }
  }
  return { kind: 'rows', header, rows, rowErrors };
}
