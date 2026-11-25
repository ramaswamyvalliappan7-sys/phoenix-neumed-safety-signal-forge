// Unit tests for parseCaseFile (task 3.1; design 3).
// Requirements: INT-1.1, INT-1.3, INT-1.4, INT-1.7 (and INT-1.9, INT-2.7 for messages).
//
// Every file, value, and name in this file is invented for testing.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_INTAKE_LIMITS,
  documentedHeaders,
  requiredHeaders,
} from '../../../src/core/intake/columns.ts';
import { ROW_PROBLEM_TEXT, fieldCountMismatchText } from '../../../src/core/intake/messages.ts';
import {
  STRUCTURAL_REASONS,
  parseCaseFile,
  type ParsedFile,
} from '../../../src/core/intake/parse.ts';
import type { IntakeLimits, StructuralReason } from '../../../src/core/types.ts';
import {
  REQUIRED_HEADERS,
  SYNTHETIC_ROW,
  caseFileText,
  concatBytes,
  csvText,
  quote,
  utf8,
  withReference,
} from '../../support/case-file.ts';

const LIMITS: IntakeLimits = { ...DEFAULT_INTAKE_LIMITS };
const NAME = 'synthetic-cases.csv';

function parseText(text: string, fileName = NAME, limits: IntakeLimits = LIMITS): ParsedFile {
  return parseCaseFile(utf8(text), fileName, limits);
}

function expectRows(result: ParsedFile) {
  if (result.kind !== 'rows') {
    throw new Error(`Expected rows, got a structural rejection: ${result.reasons.join(', ')}`);
  }
  return result;
}

function reasonsOf(result: ParsedFile): StructuralReason[] {
  if (result.kind !== 'structural-rejection') throw new Error('Expected a structural rejection.');
  expect(result).not.toHaveProperty('rows');
  expect(result).not.toHaveProperty('rowErrors');
  return result.reasons;
}

/** Header line followed by raw data lines written exactly as given. */
function rawFile(dataLines: readonly string[], header: readonly string[] = REQUIRED_HEADERS) {
  return [header.join(','), ...dataLines].join('\n') + '\n';
}

/** A valid data line for REQUIRED_HEADERS, with the narrative replaced by `narrativeCell`. */
function lineWithNarrative(narrativeCell: string): string {
  return REQUIRED_HEADERS.map((name) =>
    name === 'narrative' ? narrativeCell : quote(SYNTHETIC_ROW[name] ?? ''),
  ).join(',');
}

const validLine = lineWithNarrative(quote(SYNTHETIC_ROW.narrative ?? ''));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('documented columns and limits', () => {
  it('uses the documented demonstration limits: 2 MB, 500 data rows, 3 repeating items', () => {
    expect(DEFAULT_INTAKE_LIMITS).toEqual({
      maxBytes: 2_097_152,
      maxRows: 500,
      maxRepeatingItems: 3,
    });
    expect(Object.isFrozen(DEFAULT_INTAKE_LIMITS)).toBe(true);
  });

  it('requires every single-value column and every column of item 1 of each group', () => {
    expect(requiredHeaders()).toEqual([
      'case_reference',
      'receipt_date',
      'report_type',
      'seriousness',
      'patient_age',
      'patient_age_unit',
      'patient_sex',
      'patient_weight_kg',
      'reporter_qualification',
      'reporter_country',
      'suspect_1_name',
      'suspect_1_dose',
      'suspect_1_dose_unit',
      'suspect_1_route',
      'suspect_1_start_date',
      'suspect_1_stop_date',
      'event_1_term',
      'event_1_onset_date',
      'concomitant_1_name',
      'lab_1_test',
      'lab_1_result',
      'lab_1_unit',
      'lab_1_date',
      'outcome',
      'narrative',
    ]);
  });

  it('documents items 1 to 3 of each repeating group (13 columns per item)', () => {
    const documented = documentedHeaders(3);
    expect(documented).toHaveLength(12 + 13 * 3);
    expect(new Set(documented).size).toBe(documented.length);
    for (const name of requiredHeaders()) expect(documented).toContain(name);
    for (const name of [
      'suspect_3_stop_date',
      'event_3_onset_date',
      'concomitant_3_name',
      'lab_3_date',
    ]) {
      expect(documented).toContain(name);
    }
    expect(documented).not.toContain('suspect_4_name');
  });
});

describe('parseCaseFile: accepted files', () => {
  it('reads a minimal file with the required header and one row', () => {
    const result = expectRows(parseText(caseFileText(REQUIRED_HEADERS, [SYNTHETIC_ROW])));
    expect(result.header).toEqual(REQUIRED_HEADERS);
    expect(result.rowErrors).toEqual([]);
    expect(result.rows).toEqual([{ rowNumber: 2, values: { ...SYNTHETIC_ROW } }]);
  });

  it('accepts a file with every documented column, in any order', () => {
    const header = [...documentedHeaders(3)].reverse();
    const row = { ...SYNTHETIC_ROW, suspect_3_name: 'Nolaxitan', lab_2_test: 'AST' };
    const result = expectRows(parseText(caseFileText(header, [row])));
    expect(result.header).toEqual(header);
    expect(result.rows[0]?.values.suspect_3_name).toBe('Nolaxitan');
    expect(result.rows[0]?.values.suspect_2_name).toBe('');
  });

  it('accepts a subset of optional columns without adding the absent ones', () => {
    const header = [...REQUIRED_HEADERS, 'suspect_3_name', 'event_2_term'];
    const result = expectRows(parseText(caseFileText(header, [SYNTHETIC_ROW])));
    const values = result.rows[0]?.values ?? {};
    expect(Object.keys(values)).toEqual(header);
    expect(values).not.toHaveProperty('suspect_2_name');
    expect(values.suspect_3_name).toBe('');
  });

  it('accepts a header-only file with zero rows and zero row errors', () => {
    expect(parseText(csvText([REQUIRED_HEADERS]))).toEqual({
      kind: 'rows',
      header: REQUIRED_HEADERS,
      rows: [],
      rowErrors: [],
    });
  });

  it.each(['synthetic-cases.csv', 'SYNTHETIC.CSV', 'a.Csv', '.csv'])(
    'accepts the file name %s',
    (fileName) => {
      expect(parseText(csvText([REQUIRED_HEADERS]), fileName).kind).toBe('rows');
    },
  );

  it('removes one leading byte order mark', () => {
    const bytes = concatBytes(
      new Uint8Array([0xef, 0xbb, 0xbf]),
      utf8(csvText([REQUIRED_HEADERS])),
    );
    const result = expectRows(parseCaseFile(bytes, NAME, LIMITS));
    expect(result.header[0]).toBe('case_reference');
  });

  it('does not remove a second byte order mark', () => {
    const bytes = concatBytes(
      new Uint8Array([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf]),
      utf8(csvText([REQUIRED_HEADERS])),
    );
    expect(reasonsOf(parseCaseFile(bytes, NAME, LIMITS))).toEqual([
      'missing-required-header',
      'unrecognised-header',
    ]);
  });

  it('trims spaces around header names but nothing else', () => {
    const spaced = REQUIRED_HEADERS.map((name) => `  ${name} `);
    expect(expectRows(parseText(csvText([spaced]))).header).toEqual(REQUIRED_HEADERS);
    const tabbed = REQUIRED_HEADERS.map((name) => (name === 'outcome' ? '\toutcome' : name));
    expect(reasonsOf(parseText(csvText([tabbed])))).toEqual([
      'missing-required-header',
      'unrecognised-header',
    ]);
  });

  it('accepts a quoted header name', () => {
    const header = REQUIRED_HEADERS.map(quote);
    expect(expectRows(parseText(csvText([header]))).header).toEqual(REQUIRED_HEADERS);
  });

  it.each([
    ['CRLF', '\r\n'],
    ['LF', '\n'],
    ['CR', '\r'],
  ])('reads %s line endings without leaving line-break characters in values', (_label, br) => {
    const text = caseFileText(
      REQUIRED_HEADERS,
      [withReference('SYN-0001'), withReference('SYN-0002')],
      br,
    );
    const result = expectRows(parseText(text));
    expect(result.rows.map((row) => row.values.case_reference)).toEqual(['SYN-0001', 'SYN-0002']);
    expect(result.rows[1]?.values.narrative).toBe(SYNTHETIC_ROW.narrative);
  });

  it('reads mixed line endings without changing values', () => {
    const lines = [REQUIRED_HEADERS.join(','), validLine, validLine, validLine];
    const text = `${lines[0]}\n${lines[1]}\r\n${lines[2]}\r${lines[3]}`;
    const result = expectRows(parseText(text));
    expect(result.rows).toHaveLength(3);
    for (const row of result.rows) expect(row.values).toEqual(SYNTHETIC_ROW);
  });

  it('reads a last row that has no final line break', () => {
    const result = expectRows(parseText(`${REQUIRED_HEADERS.join(',')}\r\n${validLine}`));
    expect(result.rows).toEqual([{ rowNumber: 2, values: { ...SYNTHETIC_ROW } }]);
  });

  it('keeps quoted commas, doubled quotation marks, and line breaks exactly', () => {
    const narrative =
      'Rash, then itching.\r\nReporter wrote "mild".\nFollow-up\rpending, """quoted""".';
    const result = expectRows(
      parseText(caseFileText(REQUIRED_HEADERS, [{ ...SYNTHETIC_ROW, narrative }])),
    );
    expect(result.rows[0]?.values.narrative).toBe(narrative);
  });

  it('keeps unquoted and quoted values exactly, including spaces and letter case', () => {
    const line = REQUIRED_HEADERS.map((name) => {
      if (name === 'narrative') return '  Unquoted narrative with spaces  ';
      if (name === 'outcome') return '" Recovered "';
      if (name === 'patient_sex') return 'UNKNOWN';
      if (name === 'patient_weight_kg') return ' not reported';
      return quote(SYNTHETIC_ROW[name] ?? '');
    }).join(',');
    const values = expectRows(parseText(rawFile([line]))).rows[0]?.values;
    expect(values?.narrative).toBe('  Unquoted narrative with spaces  ');
    expect(values?.outcome).toBe(' Recovered ');
    expect(values?.patient_sex).toBe('UNKNOWN');
    expect(values?.patient_weight_kg).toBe(' not reported');
  });

  it('keeps blank values as empty text, whether written quoted or unquoted', () => {
    const line = REQUIRED_HEADERS.map((name) => {
      if (name === 'suspect_1_dose') return '';
      if (name === 'lab_1_result') return '""';
      return quote(SYNTHETIC_ROW[name] ?? '');
    }).join(',');
    const values = expectRows(parseText(rawFile([line]))).rows[0]?.values;
    expect(values?.suspect_1_dose).toBe('');
    expect(values?.lab_1_result).toBe('');
    expect(Object.keys(values ?? {})).toEqual(REQUIRED_HEADERS);
  });

  it('keeps non-ASCII text without Unicode normalization', () => {
    const narrative = 'Réaction cutanée, cafe\u0301, \u{1F600}, \uFF21';
    const values = expectRows(
      parseText(caseFileText(REQUIRED_HEADERS, [{ ...SYNTHETIC_ROW, narrative }])),
    ).rows[0]?.values;
    expect(values?.narrative).toBe(narrative);
  });

  it('numbers rows by CSV record, so a multi-line value does not shift later row numbers', () => {
    const rows = [
      { ...SYNTHETIC_ROW, narrative: 'line one\nline two\nline three' },
      withReference('SYN-0002'),
    ];
    const result = expectRows(parseText(caseFileText(REQUIRED_HEADERS, rows)));
    expect(result.rows.map((row) => row.rowNumber)).toEqual([2, 3]);
  });

  it('keeps each row separate when Case_References repeat (warnings belong to task 3.2)', () => {
    const rows = [withReference('SYN-0007'), withReference('SYN-0007')];
    const result = expectRows(parseText(caseFileText(REQUIRED_HEADERS, rows)));
    expect(result.rows).toHaveLength(2);
    expect(result.rowErrors).toEqual([]);
  });

  it('is deterministic and does not change the input bytes', () => {
    const bytes = utf8(caseFileText(REQUIRED_HEADERS, [SYNTHETIC_ROW]));
    const copyOfBytes = bytes.slice();
    expect(parseCaseFile(bytes, NAME, LIMITS)).toEqual(parseCaseFile(bytes, NAME, LIMITS));
    expect(bytes).toEqual(copyOfBytes);
  });
});

describe('parseCaseFile: one minimal file per structural reason', () => {
  it('lists the reasons in the documented order', () => {
    expect(STRUCTURAL_REASONS).toEqual([
      'unreadable',
      'not-csv',
      'too-large',
      'too-many-rows',
      'invalid-utf8',
      'missing-required-header',
      'unrecognised-header',
      'duplicated-header',
    ]);
  });

  it.each([
    ['nothing', null],
    ['no value', undefined],
    ['text instead of bytes', 'case_reference'],
    ['an ArrayBuffer instead of a byte array', new ArrayBuffer(4)],
    ['a different typed array', new Uint16Array(4)],
  ])('unreadable: %s', (_label, input) => {
    expect(reasonsOf(parseCaseFile(input as unknown as Uint8Array, NAME, LIMITS))).toEqual([
      'unreadable',
    ]);
  });

  it.each(['synthetic-cases.txt', 'synthetic-cases.csv.txt', 'synthetic-cases', 'csv', ''])(
    'not-csv: file name %j',
    (fileName) => {
      expect(reasonsOf(parseText(csvText([REQUIRED_HEADERS]), fileName))).toEqual(['not-csv']);
    },
  );

  it('not-csv: a file name that is not text', () => {
    const bytes = utf8(csvText([REQUIRED_HEADERS]));
    expect(reasonsOf(parseCaseFile(bytes, 42 as unknown as string, LIMITS))).toEqual(['not-csv']);
  });

  it.each([
    ['an empty file', ''],
    ['a byte order mark only', '\uFEFF'],
    ['a file that starts with an empty line', `\n${csvText([REQUIRED_HEADERS])}`],
    [
      'a header with an unterminated quotation mark',
      `"case_reference,${REQUIRED_HEADERS.slice(1).join(',')}\n`,
    ],
    [
      'a header with a quotation mark inside a name',
      `case"reference,${REQUIRED_HEADERS.slice(1).join(',')}\n`,
    ],
  ])('not-csv: %s', (_label, text) => {
    expect(reasonsOf(parseText(text))).toEqual(['not-csv']);
  });

  it('too-large: one byte over the limit; exactly at the limit is accepted', () => {
    const bytes = utf8(caseFileText(REQUIRED_HEADERS, [SYNTHETIC_ROW]));
    const atLimit = { ...LIMITS, maxBytes: bytes.length };
    expect(parseCaseFile(bytes, NAME, atLimit).kind).toBe('rows');
    const overLimit = { ...LIMITS, maxBytes: bytes.length - 1 };
    expect(reasonsOf(parseCaseFile(bytes, NAME, overLimit))).toEqual(['too-large']);
  });

  it('too-large: the default 2 MB limit, counted in bytes', () => {
    const header = `${REQUIRED_HEADERS.join(',')}\n`;
    const fill = (size: number) => utf8(header + ' '.repeat(size - header.length));
    expect(parseCaseFile(fill(2 * 1024 * 1024), NAME, LIMITS).kind).toBe('rows');
    expect(reasonsOf(parseCaseFile(fill(2 * 1024 * 1024 + 1), NAME, LIMITS))).toEqual([
      'too-large',
    ]);
  });

  it('too-large: multi-byte characters count by their UTF-8 bytes', () => {
    const bytes = utf8(caseFileText(REQUIRED_HEADERS, [{ ...SYNTHETIC_ROW, narrative: 'é' }]));
    const charCount = new TextDecoder().decode(bytes).length;
    expect(bytes.length).toBe(charCount + 1);
    expect(reasonsOf(parseCaseFile(bytes, NAME, { ...LIMITS, maxBytes: charCount }))).toEqual([
      'too-large',
    ]);
  });

  it('too-large: an oversized file is not checked further', () => {
    const bytes = concatBytes(utf8('not,a,case,file\n'), new Uint8Array([0xff]));
    expect(reasonsOf(parseCaseFile(bytes, 'notes.txt', { ...LIMITS, maxBytes: 4 }))).toEqual([
      'not-csv',
      'too-large',
    ]);
  });

  it('too-many-rows: the default limit of 500 data rows', () => {
    const rows = (count: number) => Array.from({ length: count }, () => validLine);
    const at = expectRows(parseText(rawFile(rows(500))));
    expect(at.rows).toHaveLength(500);
    expect(at.rows.at(-1)?.rowNumber).toBe(501);
    expect(reasonsOf(parseText(rawFile(rows(501))))).toEqual(['too-many-rows']);
  });

  it('too-many-rows: rows that cannot be read also count as data rows', () => {
    const limits = { ...LIMITS, maxRows: 2 };
    expect(parseText(rawFile([validLine, '']), NAME, limits).kind).toBe('rows');
    expect(reasonsOf(parseText(rawFile([validLine, '', 'a"b']), NAME, limits))).toEqual([
      'too-many-rows',
    ]);
  });

  it.each([
    ['a byte that never occurs in UTF-8', [0xff]],
    ['an overlong encoding', [0xc0, 0xaf]],
    ['an encoded surrogate', [0xed, 0xa0, 0x80]],
    ['a truncated multi-byte sequence', [0xe2, 0x82]],
    ['a lone continuation byte', [0x80]],
  ])('invalid-utf8: %s', (_label, invalid) => {
    const bytes = concatBytes(
      utf8(`${REQUIRED_HEADERS.join(',')}\n${validLine.slice(0, 20)}`),
      new Uint8Array(invalid),
      utf8('\n'),
    );
    expect(reasonsOf(parseCaseFile(bytes, NAME, LIMITS))).toEqual(['invalid-utf8']);
  });

  it('invalid-utf8: an invalid sequence at the very end of the file', () => {
    const bytes = concatBytes(utf8(csvText([REQUIRED_HEADERS])), new Uint8Array([0xf0, 0x9f]));
    expect(reasonsOf(parseCaseFile(bytes, NAME, LIMITS))).toEqual(['invalid-utf8']);
  });

  it.each(REQUIRED_HEADERS.map((name) => [name]))('missing-required-header: %s', (missing) => {
    const header = REQUIRED_HEADERS.filter((name) => name !== missing);
    expect(reasonsOf(parseText(csvText([header])))).toEqual(['missing-required-header']);
  });

  it.each([
    ['a name outside the documented set', 'reporter_email'],
    ['a fourth repeating item', 'suspect_4_name'],
    ['an item number zero', 'event_0_term'],
    ['an empty header name', ''],
    ['a name with a non-breaking space', 'outcome\u00a0'],
  ])('unrecognised-header: %s', (_label, extra) => {
    expect(reasonsOf(parseText(csvText([[...REQUIRED_HEADERS, extra]])))).toEqual([
      'unrecognised-header',
    ]);
  });

  it('unrecognised-header: a trailing comma after the last header name', () => {
    expect(reasonsOf(parseText(`${REQUIRED_HEADERS.join(',')},\n`))).toEqual([
      'unrecognised-header',
    ]);
  });

  it('unrecognised-header and missing-required-header: header matching is case-sensitive', () => {
    const header = REQUIRED_HEADERS.map((name) => (name === 'narrative' ? 'Narrative' : name));
    expect(reasonsOf(parseText(csvText([header])))).toEqual([
      'missing-required-header',
      'unrecognised-header',
    ]);
  });

  it('unrecognised-header: the documented set follows the repeating-item limit', () => {
    const header = [...REQUIRED_HEADERS, 'suspect_3_name'];
    expect(parseText(csvText([header])).kind).toBe('rows');
    const limits = { ...LIMITS, maxRepeatingItems: 2 };
    expect(reasonsOf(parseText(csvText([header]), NAME, limits))).toEqual(['unrecognised-header']);
  });

  it.each([
    ['a repeated name', ['narrative']],
    ['a name repeated after trimming spaces', [' narrative ']],
    ['a repeated optional name', ['event_2_term', 'event_2_term']],
  ])('duplicated-header: %s', (_label, extra) => {
    expect(reasonsOf(parseText(csvText([[...REQUIRED_HEADERS, ...extra]])))).toEqual([
      'duplicated-header',
    ]);
  });

  it('lists every reason found, each once, in the documented order', () => {
    const header = [
      ...REQUIRED_HEADERS.filter((name) => name !== 'outcome'),
      'narrative',
      'free_text',
      'other_text',
    ];
    const text = rawFile([validLine, validLine, validLine], header);
    expect(reasonsOf(parseText(text, 'cases.txt', { ...LIMITS, maxRows: 2 }))).toEqual([
      'not-csv',
      'too-many-rows',
      'missing-required-header',
      'unrecognised-header',
      'duplicated-header',
    ]);
  });

  it('invalid-utf8 stops the checks, because the header cannot be read', () => {
    const bytes = concatBytes(utf8('unknown_header,'), new Uint8Array([0xff]), utf8('\n'));
    expect(reasonsOf(parseCaseFile(bytes, 'notes.txt', LIMITS))).toEqual([
      'not-csv',
      'invalid-utf8',
    ]);
  });

  it('a structurally rejected file yields no rows, even when its rows are valid', () => {
    const text = caseFileText([...REQUIRED_HEADERS, 'extra'], [SYNTHETIC_ROW, SYNTHETIC_ROW]);
    const result = parseText(text);
    expect(result).toEqual({ kind: 'structural-rejection', reasons: ['unrecognised-header'] });
  });
});

describe('parseCaseFile: rows that cannot be read', () => {
  it('reports an empty row with its row number and continues', () => {
    const result = expectRows(parseText(rawFile([validLine, '', validLine])));
    expect(result.rows.map((row) => row.rowNumber)).toEqual([2, 4]);
    expect(result.rowErrors).toEqual([{ rowNumber: 3, reason: ROW_PROBLEM_TEXT.empty }]);
  });

  it('reports an extra empty line at the end of the file', () => {
    const result = expectRows(parseText(`${rawFile([validLine])}\r\n`));
    expect(result.rows).toHaveLength(1);
    expect(result.rowErrors).toEqual([{ rowNumber: 3, reason: ROW_PROBLEM_TEXT.empty }]);
  });

  it('reports a row with too few or too many values', () => {
    const short = REQUIRED_HEADERS.slice(1)
      .map((name) => quote(SYNTHETIC_ROW[name] ?? ''))
      .join(',');
    const long = `${validLine},"extra"`;
    const result = expectRows(parseText(rawFile([short, validLine, long, 'single'])));
    expect(result.rows.map((row) => row.rowNumber)).toEqual([3]);
    expect(result.rowErrors).toEqual([
      { rowNumber: 2, reason: 'The row has 24 values, but the header has 25 columns.' },
      { rowNumber: 4, reason: 'The row has 26 values, but the header has 25 columns.' },
      { rowNumber: 5, reason: 'The row has 1 value, but the header has 25 columns.' },
    ]);
  });

  it('states value and column counts in plain language', () => {
    expect(fieldCountMismatchText(1, 1)).toBe('The row has 1 value, but the header has 1 column.');
    expect(fieldCountMismatchText(0, 2)).toBe(
      'The row has 0 values, but the header has 2 columns.',
    );
  });

  it('reports text after a closing quotation mark and reads the next row', () => {
    const bad = lineWithNarrative('"Rash" resolved');
    const result = expectRows(parseText(rawFile([bad, validLine])));
    expect(result.rowErrors).toEqual([
      { rowNumber: 2, reason: ROW_PROBLEM_TEXT['text-after-closing-quote'] },
    ]);
    expect(result.rows).toEqual([{ rowNumber: 3, values: { ...SYNTHETIC_ROW } }]);
  });

  it.each([
    ['inside an unquoted value', 'Rash "mild" resolved'],
    ['after leading spaces', ' "Rash"'],
  ])('reports a quotation mark %s and reads the next row', (_label, cell) => {
    const result = expectRows(parseText(rawFile([lineWithNarrative(cell), validLine])));
    expect(result.rowErrors).toEqual([
      { rowNumber: 2, reason: ROW_PROBLEM_TEXT['quote-in-unquoted-value'] },
    ]);
    expect(result.rows.map((row) => row.rowNumber)).toEqual([3]);
  });

  it('reports a missing closing quotation mark once and still reads the rows after it', () => {
    // The opening mark pairs with the first mark on the next line, which is followed by
    // other text. Only the faulty row is reported; reading resumes on the next line.
    const bad = lineWithNarrative('"Rash without a closing mark');
    const result = expectRows(parseText(rawFile([validLine, bad, validLine, validLine])));
    expect(result.rowErrors).toEqual([
      { rowNumber: 3, reason: ROW_PROBLEM_TEXT['text-after-closing-quote'] },
    ]);
    expect(result.rows.map((row) => row.rowNumber)).toEqual([2, 4, 5]);
    for (const row of result.rows) expect(row.values).toEqual(SYNTHETIC_ROW);
  });

  it('reports an unterminated quoted value in the last row', () => {
    const text = `${REQUIRED_HEADERS.join(',')}\n${lineWithNarrative('"Rash')}`;
    const result = expectRows(parseText(text));
    expect(result.rows).toEqual([]);
    expect(result.rowErrors).toEqual([
      { rowNumber: 2, reason: ROW_PROBLEM_TEXT['unterminated-quote'] },
    ]);
  });

  it('reports every row when 500 rows have unmatched quotation marks', () => {
    const bad = REQUIRED_HEADERS.map((name) => (name === 'narrative' ? '"open' : 'x')).join(',');
    const result = expectRows(parseText(rawFile(Array.from({ length: 500 }, () => bad))));
    expect(result.rows).toEqual([]);
    expect(result.rowErrors.map((e) => e.rowNumber)).toEqual(
      Array.from({ length: 500 }, (_, index) => index + 2),
    );
    expect(result.rowErrors.at(-1)?.reason).toBe(ROW_PROBLEM_TEXT['unterminated-quote']);
    expect(
      result.rowErrors
        .slice(0, -1)
        .every((e) => e.reason === ROW_PROBLEM_TEXT['text-after-closing-quote']),
    ).toBe(true);
  });

  it('repairs nothing: values of a faulty row are not returned in any form', () => {
    const bad = lineWithNarrative('"Planted text, then more');
    const result = expectRows(parseText(rawFile([bad])));
    expect(result.rows).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('Planted');
  });
});

describe('parseCaseFile: privacy boundary', () => {
  // Invented identifier-like strings (design 2.1 planted examples).
  const planted = [
    'demo.person@example.invalid',
    '+00 000 000 0000',
    'DOB: 1900-01-01',
    'Mrs Example',
  ];

  it('never places values, header names, or the file name in reasons or row errors', () => {
    const badRows = planted.flatMap((text) => [
      lineWithNarrative(`"${text}" x`),
      lineWithNarrative(`${text} "q"`),
      lineWithNarrative(`"${text}`),
      `${quote(text)},${quote(text)}`,
    ]);
    const rowResult = expectRows(parseText(rawFile(badRows), 'Mrs Example.csv'));
    expect(rowResult.rows).toEqual([]);
    const rowText = JSON.stringify(rowResult.rowErrors);

    const rejected = parseText(
      csvText([[...REQUIRED_HEADERS, ...planted]]),
      'demo.person@example.invalid.txt',
    );
    const rejectedText = JSON.stringify(rejected);
    for (const text of [...planted, 'Mrs Example', 'example.invalid']) {
      expect(rowText).not.toContain(text);
      expect(rejectedText).not.toContain(text);
    }
    expect(rejected).toEqual({
      kind: 'structural-rejection',
      reasons: ['not-csv', 'unrecognised-header'],
    });
  });

  it('writes nothing to the console', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    parseText(caseFileText(REQUIRED_HEADERS, [{ ...SYNTHETIC_ROW, narrative: planted[0] ?? '' }]));
    parseText(rawFile([lineWithNarrative(`"${planted[0] ?? ''}`)]));
    parseCaseFile(concatBytes(utf8(planted[1] ?? ''), new Uint8Array([0xff])), NAME, LIMITS);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('refuses invalid limits with a message that contains no file content', () => {
    const bytes = utf8(planted[0] ?? '');
    for (const limits of [
      { ...LIMITS, maxBytes: 0 },
      { ...LIMITS, maxRows: -1 },
      { ...LIMITS, maxRepeatingItems: 1.5 },
      { ...LIMITS, maxRows: Number.NaN },
      null,
    ]) {
      expect(() => parseCaseFile(bytes, NAME, limits as IntakeLimits)).toThrow(
        new TypeError('parseCaseFile requires positive whole-number intake limits.'),
      );
    }
  });
});
