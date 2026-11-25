// Property-based tests for mapRow, normalizeIntake, and duplicateReferenceWarnings
// (task 3.2; design 3, Property 45). Every generated value is synthetic: invented
// vocabularies, invented name-like strings, and arbitrary Unicode text.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { documentedHeaders, requiredHeaders } from '../../src/core/intake/columns.ts';
import { duplicateReferenceWarnings } from '../../src/core/intake/duplicate-references.ts';
import { NORMALIZATION_FAILED_TEXT } from '../../src/core/intake/findings.ts';
import { mapRow } from '../../src/core/intake/map-row.ts';
import { normalizeIntake } from '../../src/core/intake/normalize.ts';
import { screenRow } from '../../src/core/privacy/screen.ts';
import type { CaseDraft, SourceValue } from '../../src/core/types.ts';

const NUM_RUNS = 200;

const ALL_HEADERS = documentedHeaders(3);
const REQUIRED = new Set(requiredHeaders());
const OPTIONAL = ALL_HEADERS.filter((name) => !REQUIRED.has(name));
const UNKNOWN_PHRASES = ['unknown', 'not reported', 'not known'];
const FAILED_MESSAGES = new Set(Object.values(NORMALIZATION_FAILED_TEXT));

const CONTROLLED_COLUMNS = new Set([
  'report_type',
  'seriousness',
  'patient_age_unit',
  'patient_sex',
  'reporter_qualification',
  'reporter_country',
  'outcome',
]);
const DATE_COLUMN =
  /^(receipt_date|suspect_[1-3]_(start|stop)_date|event_[1-3]_onset_date|lab_[1-3]_date)$/;

// ---------- test oracles, written independently of the implementation ----------

function oracleBlank(text: string): boolean {
  return text.trim() === '';
}

function oracleUnknown(text: string): boolean {
  const t = text.trim();
  return /^[\x20-\x7e]*$/.test(t) && UNKNOWN_PHRASES.includes(t.toLowerCase());
}

function oracleDate(text: string): string | null {
  const t = text.trim();
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(t);
  if (m === null || Number(m[1]) === 0) return null;
  const year = Number(m[1]);
  const month = m[2] === undefined ? 1 : Number(m[2]);
  const day = m[3] === undefined ? 1 : Number(m[3]);
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  const real =
    d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  return real ? t : null;
}

function oracleAge(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t) || t.replace('.', '').length > 15) return null;
  return Number(t);
}

const CAMEL: Record<string, string> = {
  dose_unit: 'doseUnit',
  start_date: 'startDate',
  stop_date: 'stopDate',
  onset_date: 'onsetDate',
};
const GROUP_KEY: Record<string, 'suspects' | 'events' | 'concomitants' | 'labs'> = {
  suspect: 'suspects',
  event: 'events',
  concomitant: 'concomitants',
  lab: 'labs',
};

/** The SourceValue for a column, or undefined when the item is not in the draft. */
function sourceAt(draft: CaseDraft, column: string): SourceValue | undefined {
  const s = draft.source;
  const single: Record<string, SourceValue> = {
    case_reference: draft.caseReference,
    receipt_date: s.receiptDate,
    report_type: s.reportType,
    seriousness: s.seriousness,
    patient_age: s.patient.age,
    patient_age_unit: s.patient.ageUnit,
    patient_sex: s.patient.sex,
    patient_weight_kg: s.patient.weightKg,
    reporter_qualification: s.reporter.qualification,
    reporter_country: s.reporter.country,
    outcome: s.outcome,
    narrative: s.narrative,
  };
  if (column in single) return single[column];
  const m = /^(suspect|event|concomitant|lab)_(\d)_(.+)$/.exec(column);
  if (m === null) throw new Error('Unexpected column in test.');
  const items = s[GROUP_KEY[m[1] ?? ''] ?? 'suspects'] as unknown as Record<string, SourceValue>[];
  const item = items[Number(m[2]) - 1];
  return item?.[CAMEL[m[3] ?? ''] ?? m[3] ?? ''];
}

// ---------- generators ----------

const randomCase = (word: string) =>
  fc
    .array(fc.boolean(), { minLength: word.length, maxLength: word.length })
    .map((flags) => [...word].map((c, i) => (flags[i] ? c.toUpperCase() : c)).join(''));
const padded = (inner: fc.Arbitrary<string>) =>
  fc
    .tuple(fc.constantFrom('', ' ', '  ', '\t'), inner, fc.constantFrom('', ' ', '\u00a0'))
    .map(([a, b, c]) => a + b + c);

const pad2 = (n: number) => String(n).padStart(2, '0');
const dateText = fc.oneof(
  fc.integer({ min: 0, max: 9999 }).map((y) => String(y).padStart(4, '0')),
  fc
    .tuple(fc.integer({ min: 1900, max: 2030 }), fc.integer({ min: 0, max: 13 }))
    .map(([y, m]) => `${y}-${pad2(m)}`),
  fc
    .tuple(
      fc.integer({ min: 1896, max: 2030 }),
      fc.integer({ min: 0, max: 13 }),
      fc.integer({ min: 0, max: 32 }),
    )
    .map(([y, m, d]) => `${y}-${pad2(m)}-${pad2(d)}`),
  fc.constantFrom('04/03/2026', '2026/03/04', '2026-3-4', 'March 2026', '2026-03-04T10:00'),
);
const ageText = fc.oneof(
  fc.nat({ max: 120 }).map(String),
  fc.tuple(fc.nat({ max: 99 }), fc.nat({ max: 999 })).map(([a, b]) => `${a}.${b}`),
  fc.constantFrom(
    '034',
    '-1',
    '+3',
    '3,5',
    '1e2',
    'Infinity',
    '.5',
    '5.',
    '\uff13\uff14',
    '34 years',
  ),
);
const controlledText = fc
  .constantFrom(
    'spontaneous',
    'study',
    'Literature',
    'serious',
    'non-serious',
    'years',
    'Months',
    'female',
    'male',
    'physician',
    'Consumer',
    'ZZ',
    'recovered',
    'not recovered',
    'fatal',
    'Other',
  )
  .chain(randomCase);

const anyValue = fc.oneof(
  { weight: 2, arbitrary: fc.constant('') },
  { weight: 1, arbitrary: fc.constantFrom(' ', '   ', '\t') },
  { weight: 2, arbitrary: padded(fc.constantFrom(...UNKNOWN_PHRASES).chain(randomCase)) },
  { weight: 2, arbitrary: padded(dateText) },
  { weight: 2, arbitrary: padded(ageText) },
  { weight: 2, arbitrary: padded(controlledText) },
  { weight: 1, arbitrary: fc.constantFrom('Mrs Example', 'Seen by Reviewer Alpha', 'Dr. Sample') },
  { weight: 2, arbitrary: fc.string({ maxLength: 12 }) },
  { weight: 1, arbitrary: fc.string({ unit: 'grapheme', maxLength: 8 }) },
);

const rowValues = fc
  .tuple(
    fc.subarray(OPTIONAL),
    fc.record(Object.fromEntries(ALL_HEADERS.map((h) => [h, anyValue]))),
  )
  .map(([dropped, values]) => {
    const kept: Record<string, string> = {};
    for (const header of ALL_HEADERS) {
      if (!dropped.includes(header)) kept[header] = values[header] ?? '';
    }
    return kept;
  });

describe('Property 45', () => {
  // Feature: advanced-duplicate-screening, Property 45: Source data, normalization, blank and unknown values are preserved
  // Validates: INT-3.4, INT-3.5, INT-3.7, INT-3.8
  it('Source data, normalization, blank and unknown values are preserved', () => {
    fc.assert(
      fc.property(rowValues, fc.integer({ min: 2, max: 501 }), (values, rowNumber) => {
        const screened = screenRow(values);
        const result = mapRow(screened, rowNumber);

        if (screened.status === 'rejected') {
          // Screening comes first: a strong match yields no draft and no value.
          expect(result).toEqual({
            kind: 'privacy-rejected',
            rowNumber,
            matches: screened.matches,
          });
          return;
        }
        if (result.kind !== 'case') throw new Error(`Expected a case, got ${result.kind}.`);
        const draft = result.draft;
        expect(draft.rowNumber).toBe(rowNumber);

        // 1. Each Source_Data text equals the screened input; flags are distinguishable.
        for (const column of ALL_HEADERS) {
          const sv = sourceAt(draft, column);
          const input = screened.values[column];
          if (input === undefined) {
            if (sv !== undefined)
              expect(sv).toEqual({
                text: '',
                blank: true,
                explicitUnknown: false,
                redacted: false,
              });
            continue;
          }
          if (sv === undefined) {
            // An item that is not in the draft has no content.
            expect(oracleBlank(input.value)).toBe(true);
            continue;
          }
          expect(sv.text).toBe(input.value);
          expect(sv.redacted).toBe(input.redacted);
          expect(sv.blank).toBe(!input.redacted && oracleBlank(input.value));
          expect(sv.explicitUnknown).toBe(!input.redacted && oracleUnknown(input.value));
          expect(sv.blank && sv.explicitUnknown).toBe(false);
        }

        // 2. Normalizations are listed apart from the source and never replace it.
        const before = structuredClone(draft);
        const out = normalizeIntake(draft);
        expect(draft).toEqual(before);
        expect(normalizeIntake(draft)).toEqual(out);

        const normalizedFields = new Set<string>();
        for (const n of out.normalizations) {
          const sv = sourceAt(draft, n.field);
          expect(sv).toBeDefined();
          if (sv === undefined) continue;
          expect(normalizedFields.has(n.field)).toBe(false);
          normalizedFields.add(n.field);
          expect(n.sourceText).toBe(sv.text);
          expect(sv.blank || sv.explicitUnknown || sv.redacted).toBe(false);
          if (n.field === 'patient_age') {
            expect(n.normalized).toBe(oracleAge(sv.text));
            expect(n.method).toBe('decimal-number');
          } else if (DATE_COLUMN.test(n.field)) {
            expect(n.normalized).toBe(oracleDate(sv.text));
            const precision = ['year', 'month', 'day'][(String(n.normalized).length - 4) / 3];
            expect(n.method).toBe(`iso-date-${precision}`);
          } else {
            expect(CONTROLLED_COLUMNS.has(n.field)).toBe(true);
            expect(n.normalized).toBe(sv.text.trim().toLowerCase());
          }
        }

        // 3. A failed normalization keeps the source and records a Finding with no value.
        const failedFields = new Set<string>();
        for (const f of out.findings) {
          const sv = sourceAt(draft, f.field);
          expect(sv).toBeDefined();
          if (sv === undefined) continue;
          failedFields.add(f.field);
          expect(normalizedFields.has(f.field)).toBe(false);
          expect(sv.blank || sv.explicitUnknown || sv.redacted).toBe(false);
          expect(f.ruleId).toBe('NORMALIZATION-FAILED');
          expect(f.source).toBe('Rule output');
          expect(f.rowNumber).toBe(rowNumber);
          expect(FAILED_MESSAGES.has(f.message)).toBe(true);
          const ref = draft.caseReference;
          expect(f.caseReference).toBe(ref.redacted || ref.blank ? null : ref.text);
          if (f.field === 'patient_age') expect(oracleAge(sv.text)).toBeNull();
          else expect(oracleDate(sv.text)).toBeNull();
        }

        // 4. Every value that should be normalized has a Normalization or a Finding.
        for (const column of ALL_HEADERS) {
          const kind =
            column === 'patient_age'
              ? 'number'
              : DATE_COLUMN.test(column)
                ? 'date'
                : CONTROLLED_COLUMNS.has(column)
                  ? 'controlled'
                  : null;
          const sv = sourceAt(draft, column);
          if (kind === null || sv === undefined) continue;
          const eligible = !sv.blank && !sv.explicitUnknown && !sv.redacted;
          expect(normalizedFields.has(column) || failedFields.has(column)).toBe(eligible);
        }

        // 5. Blank and explicit-unknown flags survive storage (structured round trip).
        expect(JSON.parse(JSON.stringify(draft))).toEqual(draft);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('duplicate Case_References (supporting property for task 3.2)', () => {
  // Supporting property for task 3.2: the repeated-reference part of Property 43
  // (Import accounting and record identity); the full property is task 9.1.
  // Validates: INT-1.8
  it('a Warning is recorded on each row whose stated reference repeats, and every draft is kept', () => {
    const reference = fc.constantFrom(
      'SYN-0001',
      'SYN-0002',
      ' SYN-0001',
      'syn-0001',
      'DEMO-2026-0007',
      '',
      ' ',
      'unknown',
      'Not known',
      'Mrs Example',
    );
    fc.assert(
      fc.property(fc.array(reference, { maxLength: 12 }), (references) => {
        const rows = references.map((ref, index) => {
          const result = mapRow(screenRow({ case_reference: ref, ...requiredRest }), index + 2);
          if (result.kind !== 'case') throw new Error('Expected a case.');
          return { rowNumber: index + 2, draft: result.draft };
        });
        const before = structuredClone(rows);
        const findings = duplicateReferenceWarnings(rows);
        expect(rows).toEqual(before);

        const key = (ref: string) =>
          oracleBlank(ref) || oracleUnknown(ref) || ref === 'Mrs Example' ? null : ref.trim();
        const expectedRows = references
          .map((ref, index) => ({ k: key(ref), row: index + 2 }))
          .filter(({ k }) => k !== null && references.filter((r) => key(r) === k).length > 1)
          .map(({ row }) => row);
        expect(findings.map((f) => f.rowNumber)).toEqual(expectedRows);
        for (const f of findings) {
          expect(f.ruleId).toBe('IMPORT-DUP-REFERENCE');
          expect(f.severity).toBe('Warning');
          expect(f.message).not.toContain('Example');
          expect(f.message).not.toContain('SYN');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

const requiredRest: Record<string, string> = Object.fromEntries(
  requiredHeaders()
    .filter((h) => h !== 'case_reference')
    .map((h) => [h, '']),
);
