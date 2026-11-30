// Test-side CSV helpers (Task 19.1). The parser is written from RFC 4180 and is strict:
// it is deliberately independent of the serializer's quoting code.
import fc from 'fast-check';

export interface ParsedCell {
  value: string;
  quoted: boolean;
}

/** Strict RFC 4180 reader: every record must end with CRLF; no bare quotes in unquoted cells. */
export function parseCsvStrict(text: string): ParsedCell[][] {
  const records: ParsedCell[][] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const record: ParsedCell[] = [];
    for (;;) {
      let value = '';
      let quoted = false;
      if (text[i] === '"') {
        quoted = true;
        i += 1;
        for (;;) {
          if (i >= n) throw new Error('Unterminated quoted cell');
          const ch = text[i];
          if (ch === '"') {
            if (text[i + 1] === '"') {
              value += '"';
              i += 2;
            } else {
              i += 1;
              break;
            }
          } else {
            value += ch;
            i += 1;
          }
        }
      } else {
        while (i < n && text[i] !== ',' && text[i] !== '\r' && text[i] !== '\n') {
          if (text[i] === '"') throw new Error('Bare quote in unquoted cell');
          value += text[i];
          i += 1;
        }
      }
      record.push({ value, quoted });
      if (text[i] === ',') {
        i += 1;
        continue;
      }
      if (text.startsWith('\r\n', i)) {
        i += 2;
        break;
      }
      throw new Error('Record not terminated by CRLF');
    }
    records.push(record);
  }
  return records;
}

const JS_WHITESPACE = new Set(
  '\t\n\v\f\r \u00a0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff'
    .split('')
    .concat(Array.from({ length: 11 }, (_, k) => String.fromCharCode(0x2000 + k))),
);

function isPadding(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return JS_WHITESPACE.has(ch) || code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/** Independent oracle for the design section 10 rule, written as a loop, not a regex. */
export function needsNeutralization(text: string): boolean {
  if (text.length === 0) return false;
  if (text[0] === '\t' || text[0] === '\r') return true;
  let i = 0;
  while (i < text.length && isPadding(text[i] as string)) i += 1;
  return i < text.length && '=+-@'.includes(text[i] as string);
}

const PIECES = [
  '=',
  '+',
  '-',
  '@',
  '=1+1',
  '+A1',
  '-5',
  '@SUM(A1)',
  '=HYPERLINK("x")',
  '00123',
  '"',
  '""',
  ',',
  '\n',
  '\r',
  '\r\n',
  '\t',
  ' ',
  '\u00a0',
  '\u2003',
  '\u3000',
  '\ufeff',
  '\u0000',
  '\u001f',
  '\u007f',
  '\u009f',
  "'",
  'abc',
  'é',
  '\u{1F600}',
  '',
];

/** Strings rich in quotes, commas, line breaks, padding, control characters, and formula starts. */
export const trickyText: fc.Arbitrary<string> = fc
  .array(fc.oneof(fc.constantFrom(...PIECES), fc.string({ maxLength: 6 })), { maxLength: 8 })
  .map((parts) => parts.join(''));
