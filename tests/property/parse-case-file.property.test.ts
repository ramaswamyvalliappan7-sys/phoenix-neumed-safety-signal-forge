// Property-based tests for parseCaseFile (task 3.1; design 3, Property 44).
// Every generated file is synthetic: invented values from small vocabularies and
// arbitrary Unicode text. No generated value describes a real person.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INTAKE_LIMITS, documentedHeaders } from '../../src/core/intake/columns.ts';
import { STRUCTURAL_REASONS, parseCaseFile } from '../../src/core/intake/parse.ts';
import type { IntakeLimits, StructuralReason } from '../../src/core/types.ts';
import {
  REQUIRED_HEADERS,
  SYNTHETIC_ROW,
  caseFileText,
  concatBytes,
  utf8,
} from '../support/case-file.ts';

const NUM_RUNS = 200;
const OPTIONAL_HEADERS = documentedHeaders(3).filter((name) => !REQUIRED_HEADERS.includes(name));

type Fault =
  | 'name-not-csv'
  | 'too-large'
  | 'too-many-rows'
  | 'invalid-utf8'
  | 'missing-header'
  | 'unknown-header'
  | 'duplicated-header';

const FAULTS: readonly Fault[] = [
  'name-not-csv',
  'too-large',
  'too-many-rows',
  'invalid-utf8',
  'missing-header',
  'unknown-header',
  'duplicated-header',
];

const FAULT_REASON: Record<Fault, StructuralReason> = {
  'name-not-csv': 'not-csv',
  'too-large': 'too-large',
  'too-many-rows': 'too-many-rows',
  'invalid-utf8': 'invalid-utf8',
  'missing-header': 'missing-required-header',
  'unknown-header': 'unrecognised-header',
  'duplicated-header': 'duplicated-header',
};

/** Reasons that parseCaseFile can still determine once an earlier check has stopped. */
function expectedReasons(faults: ReadonlySet<Fault>): StructuralReason[] {
  let present: Fault[] = [...faults];
  if (faults.has('too-large')) {
    present = present.filter((f) => f === 'name-not-csv' || f === 'too-large');
  } else if (faults.has('invalid-utf8')) {
    present = present.filter((f) => f === 'name-not-csv' || f === 'invalid-utf8');
  }
  const reasons = new Set(present.map((f) => FAULT_REASON[f]));
  return STRUCTURAL_REASONS.filter((reason) => reasons.has(reason));
}

const cellText = fc.string({ unit: 'grapheme', maxLength: 30 });

const syntheticRow = fc.record({
  case_reference: fc.integer({ min: 1, max: 9999 }).map((n) => `SYN-${String(n).padStart(4, '0')}`),
  narrative: cellText,
  outcome: fc.constantFrom('recovered', 'fatal', 'unknown', '', 'Not reported'),
});

const fileSpec = fc.record({
  optional: fc.subarray(OPTIONAL_HEADERS, { maxLength: 6 }),
  rows: fc.array(syntheticRow, { minLength: 2, maxLength: 8 }), // two or more, so a row limit can be exceeded
  lineBreak: fc.constantFrom('\r\n', '\n', '\r'),
  bom: fc.boolean(),
  faults: fc.subarray([...FAULTS], { minLength: 1 }),
  removed: fc.constantFrom(...REQUIRED_HEADERS.filter((name) => name !== 'case_reference')),
  unknown: fc.constantFrom('reporter_email', 'Case_Reference', 'suspect_4_name', 'lab_0_test', ''),
});

describe('parseCaseFile properties', () => {
  // Feature: advanced-duplicate-screening, Property 44: Structurally rejected files store no case
  // (core part: the result is a Structural_Rejection listing each reason and carrying no rows;
  // the storage assertions are added in task 9.1).
  // Validates: INT-1.3, ADS-1.1
  it('a file with at least one structural fault is rejected with each reason and no rows', () => {
    fc.assert(
      fc.property(fileSpec, (spec) => {
        const faults = new Set(spec.faults);
        let header = [...REQUIRED_HEADERS, ...spec.optional];
        if (faults.has('missing-header')) header = header.filter((n) => n !== spec.removed);
        if (faults.has('unknown-header')) header.push(spec.unknown);
        if (faults.has('duplicated-header')) header.push('case_reference');

        const rows = spec.rows.map((row) => ({ ...SYNTHETIC_ROW, ...row }));
        let bytes = utf8(caseFileText(header, rows, spec.lineBreak));
        if (spec.bom) bytes = concatBytes(new Uint8Array([0xef, 0xbb, 0xbf]), bytes);
        if (faults.has('invalid-utf8')) {
          const cut = bytes.length - 1;
          bytes = concatBytes(bytes.subarray(0, cut), new Uint8Array([0xff]), bytes.subarray(cut));
        }

        const limits: IntakeLimits = {
          ...DEFAULT_INTAKE_LIMITS,
          maxBytes: faults.has('too-large') ? bytes.length - 1 : bytes.length,
          maxRows: faults.has('too-many-rows') ? rows.length - 1 : rows.length,
        };
        const fileName = faults.has('name-not-csv') ? 'synthetic-cases.txt' : 'synthetic-cases.csv';

        const result = parseCaseFile(bytes, fileName, limits);
        expect(result).toEqual({ kind: 'structural-rejection', reasons: expectedReasons(faults) });
        expect(result).not.toHaveProperty('rows');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Supporting property for task 3.1 (design 3, documented CSV format): values written with
  // RFC 4180 quoting are read back exactly, whatever they contain, under any line ending.
  // Validates: INT-1.1, INT-1.7
  it('reads back every quoted value exactly, including quotes, commas, and line breaks', () => {
    const awkward = fc.string({
      unit: fc.oneof(
        fc.constantFrom('"', ',', '\r', '\n', '\r\n', ' ', '\t', '\uFEFF'),
        fc.string({ unit: 'grapheme', minLength: 1, maxLength: 1 }),
      ),
      maxLength: 40,
    });
    fc.assert(
      fc.property(
        fc.array(fc.record({ narrative: awkward, case_reference: awkward }), {
          minLength: 1,
          maxLength: 6,
        }),
        fc.constantFrom('\r\n', '\n', '\r'),
        (values, lineBreak) => {
          const rows = values.map((v) => ({ ...SYNTHETIC_ROW, ...v }));
          const bytes = utf8(caseFileText(REQUIRED_HEADERS, rows, lineBreak));
          const result = parseCaseFile(bytes, 'synthetic.csv', DEFAULT_INTAKE_LIMITS);
          expect(result).toEqual({
            kind: 'rows',
            header: REQUIRED_HEADERS,
            rows: rows.map((row, index) => ({ rowNumber: index + 2, values: row })),
            rowErrors: [],
          });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Supporting property for task 3.1 (INT-1.4): every data row is accounted for exactly once,
  // either as a row or as a row error, and row numbers follow the file order.
  // Validates: INT-1.4
  it('accounts for every data row once, as a row or as a row error', () => {
    const goodLine = REQUIRED_HEADERS.map((n) => `"${SYNTHETIC_ROW[n] ?? ''}"`).join(',');
    const line = fc.constantFrom(
      goodLine,
      '',
      'only,three,values',
      `${goodLine},"extra"`,
      goodLine.replace('"SYN-0001"', 'SYN"0001'),
      goodLine.replace('"SYN-0001"', '"SYN-0001"x'),
    );
    fc.assert(
      fc.property(fc.array(line, { maxLength: 30 }), (lines) => {
        const text = [REQUIRED_HEADERS.join(','), ...lines].join('\n') + '\n';
        const result = parseCaseFile(utf8(text), 'synthetic.csv', DEFAULT_INTAKE_LIMITS);
        if (result.kind !== 'rows') throw new Error('Expected rows.');
        const numbers = [
          ...result.rows.map((r) => r.rowNumber),
          ...result.rowErrors.map((e) => e.rowNumber),
        ].sort((a, b) => a - b);
        expect(numbers).toEqual(lines.map((_, index) => index + 2));
        expect(result.rows).toHaveLength(lines.filter((l) => l === goodLine).length);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
