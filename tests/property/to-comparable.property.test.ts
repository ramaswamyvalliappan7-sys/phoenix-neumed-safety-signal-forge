// Property-based tests for toComparable (task 6.2; design 1a, 5.1, 5.2, 5.3, 5.7).
//
// Task 6.2 prescribes unit tests only, and the numbered design properties that use
// comparable records (Properties 4 to 9, 15, 16, 27) belong to later tasks. The four
// properties below are therefore supplementary checks of task 6.2, tagged
// "Supplementary property S6.2-n" so that they are not confused with the numbered
// design properties.
//
// Generated rows are invented: short lower-case texts, fixed invented words, dates,
// ages in all four units, and blank, unknown, punctuation-only, and unreadable values.
// Every row goes through the real screenRow, mapRow, and normalizeIntake steps.
// fast-check prints the seed and the shrunk counterexample of any failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { validateBundledConfig } from '../../src/core/config/index.ts';
import { AGE_UNIT_CONVERSIONS, toComparable } from '../../src/core/screening/index.ts';
import { normalizeForComparison } from '../../src/core/text/index.ts';
import type { AbsentReason, SignalInput } from '../../src/core/types.ts';
import { dayNumber } from '../../src/core/validation/dates.ts';
import { deepFreeze, storedCase } from '../support/stored-case.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)
const bundled = validateBundledConfig();
if (!bundled.ok) throw new Error('The bundled screening configuration must be valid.');
const cfg = bundled.config;

const ABSENT_TEXTS = ['', '  ', 'unknown', 'Not known', 'not reported', '---', '?', '...!!'];
const WORDS = [
  'Zentravir',
  'zentravire',
  'corvamib',
  'Rash generalised',
  'pruritus',
  'ΑΑΑΣ',
  'ααασ',
];
const LETTERS = 'abcxyzéñ -.,!?/'.split('');

const textValue = fc.oneof(
  fc.constantFrom(...ABSENT_TEXTS),
  fc.constantFrom(...WORDS),
  fc.string({ unit: fc.constantFrom(...LETTERS), maxLength: 12 }),
);

const pad = (n: number, width: number) => String(n).padStart(width, '0');
const dateValue = fc.oneof(
  fc.constantFrom('', 'unknown', 'not known', '04/03/2026', '2026-13', '2023-02-29', '0000', '--'),
  fc
    .tuple(
      fc.integer({ min: 1890, max: 2100 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 31 }),
      fc.constantFrom('year', 'month', 'day'),
    )
    .map(([y, m, d, precision]) =>
      precision === 'year'
        ? pad(y, 4)
        : precision === 'month'
          ? `${pad(y, 4)}-${pad(m, 2)}`
          : `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`,
    ),
);

// At most seven digits, so that no generated age matches the telephone-like privacy
// pattern (nine or more digits), which would reject the whole row.
const ageValue = fc.oneof(
  fc.constantFrom('', 'unknown', 'abc', '-3', '1e3', '34,5'),
  fc.integer({ min: 0, max: 40000 }).map(String),
  fc
    .tuple(fc.integer({ min: 0, max: 40000 }), fc.integer({ min: 0, max: 99 }))
    .map(([whole, fraction]) => `${whole}.${pad(fraction, 2)}`),
);
const unitValue = fc.constantFrom(
  'years',
  'months',
  'weeks',
  'days',
  ' MONTHS ',
  'Days',
  'hours',
  '',
  'unknown',
);

const rowOverrides = fc.record({
  case_reference: fc.oneof(textValue, fc.constantFrom('SYN-0001', 'syn 0001', 'SYN-0002')),
  patient_age: ageValue,
  patient_age_unit: unitValue,
  patient_sex: fc.oneof(textValue, fc.constantFrom('female', 'male', 'FEMALE')),
  reporter_qualification: fc.oneof(textValue, fc.constantFrom('physician', 'consumer')),
  reporter_country: fc.oneof(textValue, fc.constantFrom('ZZ', 'xa')),
  receipt_date: dateValue,
  suspect_1_name: textValue,
  suspect_1_start_date: dateValue,
  suspect_2_name: textValue,
  suspect_3_name: textValue,
  event_1_term: textValue,
  event_1_onset_date: dateValue,
  event_2_term: textValue,
  event_2_onset_date: dateValue,
  event_3_term: textValue,
  event_3_onset_date: dateValue,
  narrative: textValue,
});

const PRECEDENCE: AbsentReason[] = ['redacted', 'not-comparable', 'blank', 'stated-unknown'];
const highest = (reasons: AbsentReason[]) => PRECEDENCE.find((r) => reasons.includes(r)) ?? null;

function reasonsOf(signal: SignalInput): AbsentReason[] {
  return signal.sourceFields.flatMap((field) => (field.absent === null ? [] : [field.absent]));
}

describe('toComparable supplementary properties (task 6.2)', () => {
  // Feature: advanced-duplicate-screening, Supplementary property S6.2-1: toComparable is deterministic and changes no Source_Data or Normalized_Value
  // Validates: Requirements ADS-4.2, ADS-5.8
  it('S6.2-1: is deterministic and leaves the stored case and configuration unchanged', () => {
    fc.assert(
      fc.property(rowOverrides, (overrides) => {
        const c = storedCase(overrides);
        const caseBefore = canonicalJson(c);
        const configBefore = canonicalJson(cfg);
        const frozen = deepFreeze(structuredClone(c));
        const first = toComparable(frozen, cfg);
        const second = toComparable(frozen, cfg);
        expect(canonicalJson(first)).toBe(canonicalJson(second));
        expect(canonicalJson(frozen)).toBe(caseBefore);
        expect(canonicalJson(cfg)).toBe(configBefore);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: advanced-duplicate-screening, Supplementary property S6.2-2: Absent values carry no Comparison_Value and follow the documented precedence
  // Validates: Requirements ADS-3.13, ADS-4.1, ADS-4.2
  it('S6.2-2: absent fields have empty Comparison_Values, usable ones never do, and signal reasons follow the precedence', () => {
    fc.assert(
      fc.property(rowOverrides, (overrides) => {
        const { signals } = toComparable(storedCase(overrides), cfg);
        for (const [id, signal] of Object.entries(signals)) {
          for (const field of signal.sourceFields) {
            if (field.absent !== null) expect(field.comparisonValue).toBe('');
            else expect(field.comparisonValue).not.toBe('');
            if (field.absent === null && field.date === undefined && id !== 'ageGroup') {
              expect(field.comparisonValue).toBe(normalizeForComparison(field.sourceText));
            }
          }
          const usable = signal.sourceFields.filter((field) => field.absent === null);
          if (signal.absent !== null) {
            expect(signal.comparisonValue.every((value) => value === '')).toBe(true);
            expect(signal.ageGroupIndex ?? null).toBeNull();
          }
          if (id === 'suspectProducts' || id === 'eventTerms') {
            expect(signal.sourceText).toEqual(usable.map((field) => field.sourceText));
            expect(signal.comparisonValue).toEqual(usable.map((field) => field.comparisonValue));
          }
          if (id === 'suspectProducts' || id === 'eventTerms' || id === 'onsetDate') {
            const stated = reasonsOf(signal).filter((reason) => reason !== 'blank');
            const expected =
              usable.length > 0 ? null : stated.length === 0 ? 'blank' : highest(stated);
            expect(signal.absent).toBe(expected);
          } else if (id !== 'ageGroup') {
            expect(signal.absent).toBe(usable.length > 0 ? null : highest(reasonsOf(signal)));
          } else if (reasonsOf(signal).length > 0) {
            expect(signal.absent).toBe(highest(reasonsOf(signal)));
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: advanced-duplicate-screening, Supplementary property S6.2-3: The derived age group is the configured group whose bounds contain the age in years
  // Validates: Requirements ADS-3.5
  it('S6.2-3: the derived age group contains the age converted to years', () => {
    fc.assert(
      fc.property(ageValue, unitValue, (age, unit) => {
        const signal = toComparable(storedCase({ patient_age: age, patient_age_unit: unit }), cfg)
          .signals.ageGroup;
        if (signal.absent !== null) {
          expect(signal.age).toBeUndefined();
          return;
        }
        const key = unit.trim().toLowerCase() as keyof typeof AGE_UNIT_CONVERSIONS;
        const years = Number(age) / AGE_UNIT_CONVERSIONS[key].divisor;
        expect(signal.age?.ageYears).toBe(years);
        const index = signal.ageGroupIndex ?? -1;
        const group = cfg.ageGroups[index];
        expect(group?.id).toBe(signal.age?.groupId);
        const nearBoundary = cfg.ageGroups.some(
          (g) =>
            Math.abs(years - g.minYears) < 1e-9 ||
            (g.maxYearsExclusive !== null && Math.abs(years - g.maxYearsExclusive) < 1e-9),
        );
        if (!nearBoundary && group !== undefined) {
          expect(years).toBeGreaterThanOrEqual(group.minYears);
          if (group.maxYearsExclusive !== null) expect(years).toBeLessThan(group.maxYearsExclusive);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: advanced-duplicate-screening, Supplementary property S6.2-4: Dates keep their stated precision and the earliest onset date is chosen
  // Validates: Requirements ADS-3.10
  it('S6.2-4: date ranges match the stated precision and the onset date has the earliest possible day', () => {
    fc.assert(
      fc.property(rowOverrides, (overrides) => {
        const { signals } = toComparable(storedCase(overrides), cfg);
        const dateFields = [...signals.otherDates.sourceFields, ...signals.onsetDate.sourceFields];
        for (const field of dateFields) {
          const date = field.date;
          if (field.absent !== null) {
            expect(date).toBeUndefined();
            continue;
          }
          expect(date).toBeDefined();
          if (date === undefined) continue;
          const [y = 0, m, d] = date.text.split('-').map(Number);
          expect(date.text).toBe(field.sourceText.trim());
          expect(date.earliest).toBe(dayNumber(y, m ?? 1, d ?? 1));
          const length = date.latest - date.earliest + 1;
          if (date.precision === 'day') expect(length).toBe(1);
          if (date.precision === 'month') expect([28, 29, 30, 31]).toContain(length);
          if (date.precision === 'year') expect([365, 366]).toContain(length);
        }
        const usable = signals.onsetDate.sourceFields.flatMap((f) => (f.date ? [f.date] : []));
        if (usable.length > 0) {
          const chosen = signals.onsetDate.dates?.[0];
          expect(chosen?.earliest).toBe(Math.min(...usable.map((date) => date.earliest)));
        } else {
          expect(signals.onsetDate.dates).toEqual([]);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
