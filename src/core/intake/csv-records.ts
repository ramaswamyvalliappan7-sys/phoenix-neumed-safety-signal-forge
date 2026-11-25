// Strict CSV record reader (task 3.1; design 3, "Documented CSV format").
//
// Rules (RFC 4180 quoting, comma delimiter):
// - A value either starts with a double quotation mark and runs to the matching
//   closing quotation mark, or contains no quotation mark at all.
// - Inside a quoted value, a quotation mark is written twice ("") and stands
//   for one; commas and line breaks are part of the value and kept exactly.
// - After a closing quotation mark only a comma, a line break, or the end of
//   the text may follow.
// - Outside quotes, CRLF, LF, and CR each end a record. A line break directly
//   at the end of the text ends the last record and does not start a new one.
// - Values are returned exactly as written: nothing is trimmed or changed.
//
// Nothing is repaired. A record that breaks a quoting rule is returned as
// "malformed" and reading resumes at the first line break after the start of
// the faulty value, so that the rows after it are still read (INT-1.4).
// Returned records never carry text from a malformed record.

export type CsvQuotingProblem =
  'unterminated-quote' | 'text-after-closing-quote' | 'quote-in-unquoted-value';

export type CsvRecord =
  | { kind: 'fields'; recordNumber: number; fields: string[] }
  | { kind: 'empty'; recordNumber: number }
  | { kind: 'malformed'; recordNumber: number; problem: CsvQuotingProblem };

const QUOTE = 0x22;
const COMMA = 0x2c;
const CR = 0x0d;
const LF = 0x0a;

/** Length of the line break starting at `index` (2 for CRLF, 1 for LF or CR), or 0. */
function lineBreakLength(text: string, index: number): number {
  const code = text.charCodeAt(index);
  if (code === LF) return 1;
  if (code === CR) return text.charCodeAt(index + 1) === LF ? 2 : 1;
  return 0;
}

/** Index just after the first line break at or after `from`, or the text length. */
function startOfNextLine(text: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    const length = lineBreakLength(text, index);
    if (length > 0) return index + length;
  }
  return text.length;
}

type RecordRead =
  | { kind: 'fields'; fields: string[]; next: number }
  | { kind: 'malformed'; problem: CsvQuotingProblem; next: number };

/** Shared state of one read: the position from which no quotation mark remains. */
interface ReadState {
  noQuoteFrom: number;
}

/** indexOf('"') that remembers a failed search, so repeated faults stay linear. */
function nextQuote(text: string, from: number, state: ReadState): number {
  if (from >= state.noQuoteFrom) return -1;
  const found = text.indexOf('"', from);
  if (found === -1) state.noQuoteFrom = from;
  return found;
}

function readRecord(text: string, start: number, state: ReadState): RecordRead {
  const end = text.length;
  const fields: string[] = [];
  let pos = start;
  for (;;) {
    const fieldStart = pos;
    if (text.charCodeAt(pos) === QUOTE) {
      let value = '';
      let scan = pos + 1;
      for (;;) {
        const quote = nextQuote(text, scan, state);
        if (quote === -1) {
          return {
            kind: 'malformed',
            problem: 'unterminated-quote',
            next: startOfNextLine(text, fieldStart),
          };
        }
        value += text.slice(scan, quote);
        if (text.charCodeAt(quote + 1) === QUOTE) {
          value += '"';
          scan = quote + 2;
          continue;
        }
        pos = quote + 1;
        break;
      }
      fields.push(value);
      if (pos >= end) return { kind: 'fields', fields, next: end };
      if (text.charCodeAt(pos) === COMMA) {
        pos += 1;
        continue;
      }
      const breakLength = lineBreakLength(text, pos);
      if (breakLength > 0) return { kind: 'fields', fields, next: pos + breakLength };
      return {
        kind: 'malformed',
        problem: 'text-after-closing-quote',
        next: startOfNextLine(text, fieldStart),
      };
    }

    let scan = pos;
    while (scan < end) {
      const code = text.charCodeAt(scan);
      if (code === COMMA || code === CR || code === LF) break;
      if (code === QUOTE) {
        return {
          kind: 'malformed',
          problem: 'quote-in-unquoted-value',
          next: startOfNextLine(text, fieldStart),
        };
      }
      scan += 1;
    }
    fields.push(text.slice(pos, scan));
    if (scan >= end) return { kind: 'fields', fields, next: end };
    if (text.charCodeAt(scan) === COMMA) {
      pos = scan + 1;
      continue;
    }
    return { kind: 'fields', fields, next: scan + lineBreakLength(text, scan) };
  }
}

/**
 * Reads at most `maxRecords` records from `text`. Record numbers start at 1
 * (the header is record 1) and count records, not physical lines, so a quoted
 * value with line breaks does not shift later record numbers.
 */
export function readCsvRecords(text: string, maxRecords: number): CsvRecord[] {
  const records: CsvRecord[] = [];
  const state: ReadState = { noQuoteFrom: Number.POSITIVE_INFINITY };
  let pos = 0;
  while (pos < text.length && records.length < maxRecords) {
    const recordNumber = records.length + 1;
    const leadingBreak = lineBreakLength(text, pos);
    if (leadingBreak > 0) {
      records.push({ kind: 'empty', recordNumber });
      pos += leadingBreak;
      continue;
    }
    const read = readRecord(text, pos, state);
    records.push(
      read.kind === 'fields'
        ? { kind: 'fields', recordNumber, fields: read.fields }
        : { kind: 'malformed', recordNumber, problem: read.problem },
    );
    pos = read.next;
  }
  return records;
}
