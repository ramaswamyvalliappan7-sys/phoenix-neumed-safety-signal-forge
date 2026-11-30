// Type-aware CSV serializer (design section 10; ADS-18.11 to ADS-18.20, INT-7.7).
//
// This module is pure. It does not screen text for identifiers (that belongs to the
// export service, Task 20.1), does not create files, and does not read the Local_Store.
//
// Contract decisions:
// - Column types are declared by the caller and never inferred from cell content.
// - A numeric getter returns a finite number or an already formatted decimal string.
//   Integer tenths are converted by the caller with `formatTenths`. The serializer never
//   multiplies, divides, or rounds a value.
// - The notice is a declared final text column built with `noticeColumn`. Its header name
//   carries the full notice ("notice: <text>") and each data row repeats that same text.

import { NOTICE_HEADER_PREFIX } from './notice.ts';

export type CsvColumnType = 'numeric' | 'text';

export interface CsvColumn<T> {
  name: string;
  type: CsvColumnType;
  get: (row: T) => string | number;
  rowId: (row: T) => string;
}

export type CsvResult = { ok: true; text: string } | { ok: false; column: string; rowId: string };

/** Written form of a Numeric_Cell: optional minus, digits, optional point and digits. */
export const NUMERIC_PATTERN = /^-?\d+(\.\d+)?$/;

const BOM = '\uFEFF';
const CRLF = '\r\n';

// Design section 10: begins with a tab or carriage return, or the first character after any
// leading whitespace (JavaScript \s) or control characters (U+0000-U+001F, U+007F-U+009F) is
// one of = + - @.
const STARTS_WITH_TAB_OR_CR = /^[\t\r]/;
// eslint-disable-next-line no-control-regex
const FORMULA_AFTER_PADDING = /^[\s\u0000-\u001F\u007F-\u009F]*[=+\-@]/;

/** Adds exactly one apostrophe in front of text that a spreadsheet could run as a formula. */
export function neutralizeFormula(text: string): string {
  return STARTS_WITH_TAB_OR_CR.test(text) || FORMULA_AFTER_PADDING.test(text) ? `'${text}` : text;
}

/**
 * Writes an integer count of tenths as a decimal string: 748 -> "74.8", -150 -> "-15",
 * 0 and -0 -> "0". Uses the ASCII hyphen-minus. Throws RangeError for anything that is not
 * a safe integer; it never rounds.
 */
export function formatTenths(tenths: number): string {
  if (!Number.isSafeInteger(tenths)) {
    throw new RangeError('formatTenths requires a safe integer count of tenths.');
  }
  const abs = Math.abs(tenths);
  const whole = Math.floor(abs / 10);
  const rest = abs % 10;
  const sign = tenths < 0 ? '-' : '';
  return `${sign}${whole}${rest === 0 ? '' : `.${rest}`}`;
}

const NEGATIVE_ZERO_TEXT = /^-0(\.0+)?$/;

/** Returns the Numeric_Cell text, or null when the value fails Numeric_Validation. */
function numericCellText(value: unknown): string | null {
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    text = String(value); // String(-0) is "0"; large or tiny values become exponent form and fail.
  } else if (typeof value === 'string') {
    text = value;
  } else {
    return null;
  }
  if (!NUMERIC_PATTERN.test(text) || NEGATIVE_ZERO_TEXT.test(text)) return null;
  return text;
}

function quoteText(text: string): string {
  return `"${neutralizeFormula(text).replaceAll('"', '""')}"`;
}

/** True for any name that looks like a notice column, so only the final column can be one. */
function looksLikeNoticeColumn(name: string): boolean {
  return name.toLowerCase().startsWith('notice');
}

/**
 * Checks the notice column declaration and returns the notice text embedded in its header.
 * Throws Error for a missing, misplaced, malformed, or empty notice declaration.
 */
function noticeTextFromColumns<T>(columns: readonly CsvColumn<T>[]): string {
  const last = columns.at(-1);
  if (last === undefined) throw new Error('serializeCsv needs at least one column.');
  if (last.type !== 'text' || !last.name.startsWith(NOTICE_HEADER_PREFIX)) {
    throw new Error(
      `The final column must be a text notice column whose header starts with "${NOTICE_HEADER_PREFIX}". Build it with noticeColumn().`,
    );
  }
  for (const column of columns.slice(0, -1)) {
    if (looksLikeNoticeColumn(column.name)) {
      throw new Error(
        `Only the final column may be a notice column; "${column.name}" is not last.`,
      );
    }
  }
  const noticeText = last.name.slice(NOTICE_HEADER_PREFIX.length);
  if (noticeText.trim() === '') {
    throw new Error('The notice column header must contain nonempty notice text.');
  }
  return noticeText;
}

/**
 * Serializes rows to CSV text: UTF-8 byte order mark (as U+FEFF at the start of the string),
 * CRLF after every record, one header record, one record per row, in the declared column order.
 * The final column must be a notice column (see `noticeColumn`). Each data row's notice value
 * must be a string equal to the notice text in that header, or the serializer throws.
 * Returns `{ ok: false, column, rowId }` and no text if any Numeric_Cell fails validation.
 * Throws Error for programming mistakes: no columns, a missing, misplaced, or malformed notice
 * column, empty notice text, a non-string or different data-row notice value.
 */
export function serializeCsv<T>(columns: readonly CsvColumn<T>[], rows: readonly T[]): CsvResult {
  const noticeText = noticeTextFromColumns(columns);
  const records: string[] = [columns.map((c) => quoteText(c.name)).join(',')];
  for (const row of rows) {
    const cells: string[] = [];
    for (const [index, column] of columns.entries()) {
      const value = column.get(row);
      if (index === columns.length - 1) {
        if (typeof value !== 'string' || value !== noticeText) {
          throw new Error(
            `The notice value for row ${column.rowId(row)} does not match the notice column header.`,
          );
        }
        cells.push(quoteText(value));
      } else if (column.type === 'numeric') {
        const text = numericCellText(value);
        if (text === null) return { ok: false, column: column.name, rowId: column.rowId(row) };
        cells.push(text);
      } else {
        cells.push(quoteText(String(value)));
      }
    }
    records.push(cells.join(','));
  }
  return { ok: true, text: BOM + records.map((r) => r + CRLF).join('') };
}
