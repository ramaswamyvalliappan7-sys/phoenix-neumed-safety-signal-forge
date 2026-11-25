// Forbidden-wording scan and privacy checks for the intake row-error messages
// (task 3.1 safeguard; task 1.3 scanner). Requirements: INT-1.4, INT-1.9, INT-2.7,
// INT-2.10, INT-6.11, INT-8.6.
//
// The row-error reasons are user-visible but live in src/core/intake/messages.ts,
// because src/core may not import src/ui/copy.ts. This file runs the same scanner as
// tests/unit/copy-scan.test.ts over every string that module can produce.
// Every value, header name, and file name below is invented.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INTAKE_LIMITS } from '../../../src/core/intake/columns.ts';
import { ROW_PROBLEM_TEXT, fieldCountMismatchText } from '../../../src/core/intake/messages.ts';
import { STRUCTURAL_REASONS, parseCaseFile } from '../../../src/core/intake/parse.ts';
import { collectCopyEntries, formatFindings, scanCopy } from '../../support/forbidden-wording.ts';
import { REQUIRED_HEADERS, SYNTHETIC_ROW, quote, utf8 } from '../../support/case-file.ts';

const NUM_RUNS = 200;

/** Every count pair that can occur in practice is a non-negative integer; these cover the plural forms. */
const COUNT_SAMPLES: readonly [number, number][] = [
  [0, 1],
  [1, 1],
  [0, 2],
  [1, 25],
  [24, 25],
  [26, 25],
  [61, 61],
];

const FIELD_COUNT_PATTERN = /^The row has \d+ values?, but the header has \d+ columns?\.$/;
const FIXED_REASONS = new Set(Object.values(ROW_PROBLEM_TEXT));

function isPermittedReason(reason: string): boolean {
  return FIXED_REASONS.has(reason) || FIELD_COUNT_PATTERN.test(reason);
}

// Invented identifier-like strings (design 2.1 planted examples) and malformed fragments.
const PLANTED = [
  'demo.person@example.invalid',
  '+00 000 000 0000',
  'DOB: 1900-01-01',
  'Mrs Example',
  'SYN"broken',
  '"unterminated fragment',
];

describe('intake messages: forbidden-wording scan', () => {
  it('finds no forbidden wording in the fixed row-error reasons', () => {
    const findings = scanCopy(ROW_PROBLEM_TEXT);
    expect(findings, `Forbidden wording found:\n${formatFindings(findings)}`).toEqual([]);
  });

  it('scans every fixed reason', () => {
    expect(collectCopyEntries(ROW_PROBLEM_TEXT).map((entry) => entry.key)).toEqual(
      Object.keys(ROW_PROBLEM_TEXT),
    );
    expect(Object.keys(ROW_PROBLEM_TEXT).sort()).toEqual([
      'empty',
      'quote-in-unquoted-value',
      'text-after-closing-quote',
      'unterminated-quote',
    ]);
  });

  it('finds no forbidden wording in the field-count reason, singular and plural', () => {
    const texts = Object.fromEntries(
      COUNT_SAMPLES.map(([found, expected]) => [
        `fieldCountMismatch.${found}.${expected}`,
        fieldCountMismatchText(found, expected),
      ]),
    );
    const findings = scanCopy(texts);
    expect(findings, `Forbidden wording found:\n${formatFindings(findings)}`).toEqual([]);
  });

  it('negative control: the same scan reports a forbidden reason in this module shape', () => {
    const findings = scanCopy({
      ...ROW_PROBLEM_TEXT,
      empty: 'The row is a confirmed duplicate and is safe to share.',
    });
    expect(new Set(findings.map((f) => f.category))).toEqual(
      new Set(['privacy-assurance', 'same-patient-or-confirmed-duplicate']),
    );
    expect(findings.every((f) => f.key === 'empty')).toBe(true);
  });
});

describe('intake messages: no imported text in parser errors', () => {
  const token = fc.oneof(
    fc.constantFrom(...PLANTED, '"', '""', ',', '\n', '\r\n', '\r', ' '),
    fc.string({ unit: 'grapheme', maxLength: 8 }),
  );
  const line = fc.array(token, { maxLength: 12 }).map((parts) => parts.join(''));

  // Supporting property for task 3.1: every row error is one of the fixed reasons or the
  // field-count template, so no value, fragment, header name, or file name can appear in it.
  // Validates: INT-1.4, INT-1.9, INT-2.7
  it('row errors use only the fixed reasons or the field-count template', () => {
    fc.assert(
      fc.property(fc.array(line, { maxLength: 15 }), fc.string(), (lines, fileStem) => {
        const text = [REQUIRED_HEADERS.join(','), ...lines].join('\n');
        const result = parseCaseFile(utf8(text), `${fileStem}.csv`, DEFAULT_INTAKE_LIMITS);
        if (result.kind === 'rows') {
          for (const error of result.rowErrors) {
            expect(isPermittedReason(error.reason), error.reason).toBe(true);
            expect(Object.keys(error).sort()).toEqual(['reason', 'rowNumber']);
            expect(Number.isSafeInteger(error.rowNumber) && error.rowNumber >= 2).toBe(true);
          }
        } else {
          expect(Object.keys(result).sort()).toEqual(['kind', 'reasons']);
          expect(result.reasons.every((r) => STRUCTURAL_REASONS.includes(r))).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Supporting property for task 3.1: a structural rejection carries only reason codes, never
  // the untrusted header names or the file name that caused it.
  // Validates: INT-1.3, INT-1.9, INT-2.7
  it('structural rejections carry only reason codes, never header names or the file name', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.constantFrom(...PLANTED), fc.string({ maxLength: 12 })), {
          minLength: 1,
          maxLength: 4,
        }),
        fc.constantFrom(...PLANTED),
        (extraHeaders, plantedName) => {
          const header = [...REQUIRED_HEADERS, ...extraHeaders.map(quote)].join(',');
          const result = parseCaseFile(
            utf8(`${header}\n`),
            `${plantedName}.txt`,
            DEFAULT_INTAKE_LIMITS,
          );
          expect(result.kind).toBe('structural-rejection');
          expect(Object.keys(result).sort()).toEqual(['kind', 'reasons']);
          if (result.kind === 'structural-rejection') {
            expect(result.reasons.every((r) => STRUCTURAL_REASONS.includes(r))).toBe(true);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('reports planted malformed rows by row number only', () => {
    const cells = (narrative: string) =>
      REQUIRED_HEADERS.map((n) => (n === 'narrative' ? narrative : quote(SYNTHETIC_ROW[n] ?? '')));
    const lines = PLANTED.flatMap((text) => [
      cells(`"${text}" tail`).join(','),
      cells(`${text} "q"`).join(','),
      `${quote(text)},${quote(text)}`,
    ]);
    lines.push(cells(`"${PLANTED[0] ?? ''}`).join(','));
    const text = [REQUIRED_HEADERS.join(','), ...lines].join('\n');
    const result = parseCaseFile(utf8(text), 'Mrs Example.csv', DEFAULT_INTAKE_LIMITS);
    if (result.kind !== 'rows') throw new Error('Expected rows.');
    expect(result.rows).toEqual([]);
    expect(result.rowErrors.map((e) => e.rowNumber)).toEqual(
      Array.from({ length: lines.length }, (_, index) => index + 2),
    );
    const serialised = JSON.stringify(result.rowErrors);
    for (const planted of [...PLANTED, 'Example', 'tail', 'example.invalid']) {
      expect(serialised).not.toContain(planted);
    }
  });
});
