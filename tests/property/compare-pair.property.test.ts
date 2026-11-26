// Property-based tests for comparePair (task 6.3; design 5.3, 5.7; Correctness
// Properties 4 to 9). Every generated value is invented: short lower-case texts,
// invented product and event words with near-spellings, dates of every precision,
// ages in all four units, and blank, unknown, unreadable, and redacted values. Rows go
// through the real screenRow, mapRow, and normalizeIntake steps; redacted values are
// set directly on a copy of the stored case. fast-check prints the seed and the
// shrunk counterexample of any failure.
//
// Property 5 is covered here for its comparison part only. Its Pair_Explanation part
// (the shared-reference note) belongs to task 6.5 and is not tested here.
// Expected outcomes are computed by independent oracles written in this file (integer
// arithmetic for age groups, text truncation for partial dates, multiset counting for
// list pairing), so a hardcoded or wrong rule would fail.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { SIGNAL_IDS } from '../../src/core/config/index.ts';
import {
  ABSENT_REASON_PRECEDENCE,
  comparePair,
  compareDateValues,
  listCredit,
  pairListItems,
  type DateRule,
  type ListItem,
} from '../../src/core/screening/index.ts';
import { levenshteinSimilarity, normalizeForComparison } from '../../src/core/text/index.ts';
import type {
  AbsentReason,
  NormalizedDate,
  RecordId,
  ScreeningConfig,
  SignalOutcome,
  SignalResult,
  StoredCase,
} from '../../src/core/types.ts';
import { readDateRange } from '../../src/core/validation/dates.ts';
import {
  ID_HIGH,
  ID_LOW,
  REDACTED,
  cfg,
  configWith,
  record,
  signalOf,
  type Edit,
} from '../support/compare-pair.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)
// Each test builds and compares many records; under full-suite load this can exceed
// Vitest's 5-second default, so a longer limit is set (as in lint-rules.test.ts).
const TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------------------
// Generators

const ABSENT_TEXTS = ['', '  ', 'unknown', 'Not known', 'not reported', '---', '?'];
const ITEM_WORDS = [
  'zentravir',
  'Zentravir',
  'zentravire',
  'zentravira',
  'corvamib',
  'Corvamib!',
  'corvamid',
  'pellidone',
  'pellidon',
  'abcdefghij',
  'abcdefghik',
  'rash generalised',
  'Rash, generalised',
];
const textValue = fc.oneof(
  fc.constantFrom(...ABSENT_TEXTS),
  fc.constantFrom(...ITEM_WORDS),
  fc.string({ unit: fc.constantFrom(...'abcxyz -.'.split('')), maxLength: 10 }),
);

const DAY_MS = 86_400_000;
const FIRST_DAY = Date.UTC(2024, 0, 1) / DAY_MS;
const LAST_DAY = Date.UTC(2028, 11, 31) / DAY_MS;
const dayText = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const LENGTH = { year: 4, month: 7, day: 10 } as const;
type Precision = keyof typeof LENGTH;
const precisionArb = fc.constantFrom<Precision>('year', 'month', 'day');
const dayArb = fc.integer({ min: FIRST_DAY, max: LAST_DAY });
const offsetArb = fc.oneof(fc.integer({ min: -12, max: 12 }), fc.integer({ min: -400, max: 400 }));
const datedText = fc
  .tuple(dayArb, precisionArb)
  .map(([day, precision]) => dayText(day).slice(0, LENGTH[precision]));
const dateValue = fc.oneof(fc.constantFrom('', 'unknown', '04/03/2026', '2026-13'), datedText);

const ageValue = fc.oneof(
  fc.constantFrom('', 'unknown', 'abc'),
  fc.integer({ min: 0, max: 40000 }).map(String),
);
const unitValue = fc.constantFrom('years', 'months', 'weeks', 'days', 'hours', '', 'unknown');

const rowOverrides = fc.record({
  case_reference: fc.constantFrom('SYN-0001', 'syn 0001', 'SYN-0002', '', 'unknown', '---'),
  patient_age: ageValue,
  patient_age_unit: unitValue,
  patient_sex: fc.oneof(textValue, fc.constantFrom('female', 'male', 'FEMALE', ' Male ', 'other')),
  reporter_qualification: fc.constantFrom('physician', 'consumer', 'nurse', 'unknown', ''),
  reporter_country: fc.constantFrom('ZZ', 'xa', 'XB', 'QQ', '', 'unknown'),
  receipt_date: dateValue,
  suspect_1_name: textValue,
  suspect_1_start_date: dateValue,
  suspect_2_name: textValue,
  suspect_3_name: textValue,
  event_1_term: textValue,
  event_1_onset_date: dateValue,
  event_2_term: textValue,
  event_2_onset_date: dateValue,
  narrative: fc.oneof(
    textValue,
    fc.constantFrom('rash on arms after dose', 'rash on arms after second dose'),
  ),
});

const REDACTORS: Readonly<Record<string, Edit>> = {
  case_reference: (c) => {
    c.caseReference = { ...REDACTED };
  },
  patient_age: (c) => {
    c.source.patient.age = { ...REDACTED };
  },
  patient_sex: (c) => {
    c.source.patient.sex = { ...REDACTED };
  },
  reporter_country: (c) => {
    c.source.reporter.country = { ...REDACTED };
  },
  receipt_date: (c) => {
    c.source.receiptDate = { ...REDACTED };
  },
  suspect_1_name: (c) => {
    const item = c.source.suspects[0];
    if (item) item.name = { ...REDACTED };
  },
  event_1_onset_date: (c) => {
    const item = c.source.events[0];
    if (item) item.onsetDate = { ...REDACTED };
  },
  narrative: (c) => {
    c.source.narrative = { ...REDACTED };
  },
};

interface Side {
  overrides: Record<string, string>;
  redact: string[];
}
const sideArb: fc.Arbitrary<Side> = fc.record({
  overrides: rowOverrides,
  redact: fc.subarray(Object.keys(REDACTORS)),
});

function applyAll(redact: readonly string[]): Edit {
  return (c: StoredCase) => {
    for (const key of redact) REDACTORS[key]?.(c);
  };
}

function build(side: Side, id: RecordId, config: ScreeningConfig = cfg) {
  return record(side.overrides, id, applyAll(side.redact), config);
}

const configArb = fc
  .record({
    adjacent: fc.constantFrom<ScreeningConfig['adjacentAgeGroups']>('approximate', 'no_match'),
    tolerance: fc.integer({ min: 0, max: 10 }),
    conflictDays: fc.option(fc.integer({ min: 11, max: 400 }), { nil: null }),
    threshold: fc.constantFrom(0.5, 0.75, 0.85, 0.95, 1),
    credit: fc.constantFrom(0.1, 0.5, 0.6, 0.9),
    narrative: fc.constantFrom(0.3, 0.5, 0.8, 1),
  })
  .map((p) =>
    configWith((c) => {
      c.adjacentAgeGroups = p.adjacent;
      c.signals.onsetDate.toleranceDays = p.tolerance;
      c.signals.onsetDate.conflictDays = p.conflictDays;
      c.signals.otherDates.toleranceDays = p.tolerance;
      c.signals.suspectProducts.approximateThreshold = p.threshold;
      c.signals.eventTerms.approximateThreshold = p.threshold;
      for (const id of ['ageGroup', 'suspectProducts', 'eventTerms', 'onsetDate'] as const) {
        c.signals[id].approximateCredit = p.credit;
      }
      c.narrativeThreshold = p.narrative;
    }),
  );

// ---------------------------------------------------------------------------
// Oracles and shared checks

const OUTCOMES: readonly SignalOutcome[] = [
  'Exact_Match',
  'Approximate_Match',
  'Conflict',
  'No_Match',
  'Missing',
  'Unknown_Stated',
  'Not_Comparable',
];
const ABSENT_OF: Partial<Record<SignalOutcome, readonly AbsentReason[]>> = {
  Missing: ['blank'],
  Unknown_Stated: ['stated-unknown'],
  Not_Comparable: ['redacted', 'not-comparable'],
};
const CAN_CONFLICT = new Set(['ageGroup', 'sex', 'onsetDate']);

function checkShape(r: SignalResult, sub = false): void {
  expect(OUTCOMES).toContain(r.outcome);
  if (r.outcome === 'Exact_Match') expect(r.credit).toBe(1);
  else if (r.outcome === 'Approximate_Match') {
    expect(r.credit).toBeGreaterThan(0);
    expect(r.credit).toBeLessThan(1);
  } else expect(r.credit).toBe(0);
  const absent = ABSENT_OF[r.outcome];
  if (absent) expect(absent).toContain(r.absentReason);
  else expect(r.absentReason).toBeUndefined();
  if (r.outcome === 'Conflict') {
    expect(sub).toBe(false);
    expect(CAN_CONFLICT.has(r.signal)).toBe(true);
  }
  if (r.signal === 'caseReference') expect(r.outcome).not.toBe('Approximate_Match');
  for (const value of [
    r.comparisonA,
    r.comparisonB,
    ...(r.items ?? []).flatMap((i) => [i.a, i.b]),
  ]) {
    expect(value ?? '').not.toContain('redacted'); // the placeholder carries no information
  }
  for (const s of r.subResults ?? []) checkShape(s, true);
}

const highest = (reasons: readonly (AbsentReason | null)[]) =>
  ABSENT_REASON_PRECEDENCE.find((reason) => reasons.includes(reason)) ?? null;

function dateOracle(a: NormalizedDate, b: NormalizedDate, rule: DateRule): SignalOutcome {
  if (a.text === b.text) return 'Exact_Match';
  if (a.precision === 'day' && b.precision === 'day') {
    const difference = Math.abs(a.earliest - b.earliest);
    if (difference <= rule.toleranceDays) return 'Approximate_Match';
    if (rule.conflictDays !== null && difference > rule.conflictDays) return 'Conflict';
    return 'No_Match';
  }
  const [coarse, fine] = LENGTH[a.precision] <= LENGTH[b.precision] ? [a, b] : [b, a];
  const shared = LENGTH[coarse.precision];
  if (shared < LENGTH[fine.precision] && fine.text.slice(0, shared) === coarse.text) {
    return 'Approximate_Match';
  }
  const gap = Math.max(a.earliest - b.latest, b.earliest - a.latest);
  return gap > rule.toleranceDays ? 'No_Match' : 'Not_Comparable';
}

function readDate(text: string): NormalizedDate {
  const range = readDateRange(text);
  if (range === null) throw new Error('unreadable generated date');
  return { ...range };
}

/** Number of exact pairs possible: the size of the multiset intersection. */
function multisetOverlap(a: readonly string[], b: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const value of b) counts.set(value, (counts.get(value) ?? 0) + 1);
  let overlap = 0;
  for (const value of a) {
    const left = counts.get(value) ?? 0;
    if (left > 0) {
      overlap += 1;
      counts.set(value, left - 1);
    }
  }
  return overlap;
}

// ---------------------------------------------------------------------------

describe('comparePair correctness properties (task 6.3)', () => {
  // Feature: advanced-duplicate-screening, Property 4: Every signal receives exactly one outcome
  // Validates: Requirements ADS-3.1, ADS-3.2, ADS-3.13
  it(
    'P4: nine results, one valid outcome each; redacted or unreadable values give Not_Comparable',
    () => {
      fc.assert(
        fc.property(sideArb, sideArb, configArb, (sideA, sideB, config) => {
          const a = build(sideA, ID_LOW, config);
          const b = build(sideB, ID_HIGH, config);
          const results = comparePair(a, b, config);
          expect(results.map((r) => r.signal)).toEqual([...SIGNAL_IDS]);
          for (const r of results) checkShape(r);

          const either = (key: string) => sideA.redact.includes(key) || sideB.redact.includes(key);
          if (either('case_reference')) expect(results[0]?.outcome).toBe('Not_Comparable');
          if (either('patient_age'))
            expect(signalOf(results, 'ageGroup').outcome).toBe('Not_Comparable');
          if (either('patient_sex'))
            expect(signalOf(results, 'sex').outcome).toBe('Not_Comparable');
          if (either('narrative'))
            expect(signalOf(results, 'narrative').outcome).toBe('Not_Comparable');
          if (either('receipt_date')) {
            expect(signalOf(results, 'otherDates').subResults?.[0]?.outcome).toBe('Not_Comparable');
          }
          if (either('reporter_country')) {
            expect(signalOf(results, 'reporterContext').subResults?.[1]?.outcome).toBe(
              'Not_Comparable',
            );
          }
          // Single-value signals: the absent outcome follows the precedence of both sides,
          // and a redacted or unreadable value on either side gives Not_Comparable.
          for (const id of ['caseReference', 'ageGroup', 'sex', 'narrative'] as const) {
            const reasons = [a.signals[id].absent, b.signals[id].absent];
            const r = signalOf(results, id);
            if (reasons.includes('redacted') || reasons.includes('not-comparable')) {
              expect(r.outcome).toBe('Not_Comparable');
            }
            if (id === 'caseReference' || id === 'narrative') {
              const reason = highest(reasons);
              if (reason !== null) expect(r.absentReason).toBe(reason);
            }
          }
          // Deterministic, and independent of argument order (inputs ordered by Record_ID).
          expect(canonicalJson(comparePair(b, a, config))).toBe(canonicalJson(results));
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 5: Shared case reference is supporting evidence only
  // Validates: Requirements ADS-3.3, ADS-3.4
  // Comparison part only; the Pair_Explanation note is completed in task 6.5.
  it(
    'P5: identical references give Exact_Match and leave the other eight signals unchanged',
    () => {
      const refPairs = fc.constantFrom(
        ['SYN-0001', 'SYN-0001'],
        ['SYN-0001', 'syn 0001'],
        ['Syn.0042', 'syn-0042'],
      );
      fc.assert(
        fc.property(sideArb, sideArb, refPairs, (sideA, sideB, [refA = '', refB = '']) => {
          const keep = (side: Side, ref: string): Side => ({
            overrides: { ...side.overrides, case_reference: ref },
            redact: side.redact.filter((key) => key !== 'case_reference'),
          });
          const a = build(keep(sideA, refA), ID_LOW);
          const shared = comparePair(a, build(keep(sideB, refB), ID_HIGH), cfg);
          const other = comparePair(a, build(keep(sideB, 'SYN-9999'), ID_HIGH), cfg);
          expect(shared).toHaveLength(9);
          expect(shared[0]).toMatchObject({
            signal: 'caseReference',
            outcome: 'Exact_Match',
            credit: 1,
          });
          expect(other[0]?.outcome).toBe('No_Match');
          expect(canonicalJson(shared.slice(1))).toBe(canonicalJson(other.slice(1)));
        }),
        { numRuns: NUM_RUNS },
      );
      // Without identical usable references the outcome is never Exact_Match.
      fc.assert(
        fc.property(sideArb, sideArb, (sideA, sideB) => {
          const a = build(sideA, ID_LOW);
          const b = build(sideB, ID_HIGH);
          const r = comparePair(a, b, cfg)[0];
          const same =
            a.signals.caseReference.absent === null &&
            b.signals.caseReference.absent === null &&
            a.signals.caseReference.comparisonValue[0] ===
              b.signals.caseReference.comparisonValue[0];
          expect(r?.outcome === 'Exact_Match').toBe(same);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 6: Age group derivation and comparison follow the configuration
  // Validates: Requirements ADS-3.5, ADS-3.6
  it(
    'P6: the derived group contains the age in years and the outcome follows group distance',
    () => {
      // Source units per year as an exact fraction (design 5.2): months 12, weeks 52.1775, days 365.25.
      const PER_YEAR = {
        years: [1n, 1n],
        months: [12n, 1n],
        weeks: [521775n, 10000n],
        days: [1461n, 4n],
      } as const;
      const MAX_AGE = { years: 130, months: 1600, weeks: 7000, days: 48000 } as const;
      type Unit = keyof typeof PER_YEAR;
      const ageArb = fc
        .constantFrom<Unit>('years', 'months', 'weeks', 'days')
        .chain((unit) => fc.tuple(fc.integer({ min: 0, max: MAX_AGE[unit] }), fc.constant(unit)));
      const boundsArb = fc
        .uniqueArray(fc.integer({ min: 1, max: 120 }), { maxLength: 6 })
        .map((values) => [0, ...values.sort((x, y) => x - y)]);
      const adjacentArb = fc.constantFrom<ScreeningConfig['adjacentAgeGroups']>(
        'approximate',
        'no_match',
      );
      const expectedIndex = (age: number, unit: Unit, starts: readonly number[]) => {
        const [num, den] = PER_YEAR[unit];
        let index = 0;
        starts.forEach((start, i) => {
          if (BigInt(age) * den >= BigInt(start) * num) index = i; // years >= start
        });
        return index;
      };
      fc.assert(
        fc.property(
          ageArb,
          ageArb,
          boundsArb,
          adjacentArb,
          ([ageA, unitA], [ageB, unitB], starts, adjacent) => {
            const config = configWith((c) => {
              c.adjacentAgeGroups = adjacent;
              c.ageGroups = starts.map((start, i) => ({
                id: `g${i}`,
                label: `invented group ${i}`,
                minYears: start,
                maxYearsExclusive: starts[i + 1] ?? null,
              }));
            });
            const a = record(
              { patient_age: String(ageA), patient_age_unit: unitA },
              ID_LOW,
              undefined,
              config,
            );
            const b = record(
              { patient_age: String(ageB), patient_age_unit: unitB },
              ID_HIGH,
              undefined,
              config,
            );
            const ia = expectedIndex(ageA, unitA, starts);
            const ib = expectedIndex(ageB, unitB, starts);
            expect(a.signals.ageGroup.age?.groupId).toBe(`g${ia}`);
            expect(b.signals.ageGroup.age?.groupId).toBe(`g${ib}`);
            const r = signalOf(comparePair(a, b, config), 'ageGroup');
            const steps = Math.abs(ia - ib);
            const expected =
              steps === 0
                ? 'Exact_Match'
                : steps >= 2
                  ? 'Conflict'
                  : adjacent === 'approximate'
                    ? 'Approximate_Match'
                    : 'No_Match';
            expect(r.outcome).toBe(expected);
            expect(r.credit).toBe(
              expected === 'Exact_Match'
                ? 1
                : expected === 'Approximate_Match'
                  ? config.signals.ageGroup.approximateCredit
                  : 0,
            );
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 7: Different stated sex values conflict
  // Validates: Requirements ADS-3.7
  it(
    'P7: equal stated sex values match exactly and different ones conflict',
    () => {
      const writtenArb = fc.tuple(
        fc.constantFrom('female', 'male'),
        fc.constantFrom(
          (s: string) => s,
          (s: string) => s.toUpperCase(),
          (s: string) => ` ${s} `,
          (s: string) => s.charAt(0).toUpperCase() + s.slice(1),
        ),
      );
      fc.assert(
        fc.property(
          writtenArb,
          writtenArb,
          sideArb,
          configArb,
          ([sa, fa], [sb, fb], side, config) => {
            const rest: Side = {
              overrides: side.overrides,
              redact: side.redact.filter((key) => key !== 'patient_sex'),
            };
            const a = build(
              { ...rest, overrides: { ...rest.overrides, patient_sex: fa(sa) } },
              ID_LOW,
              config,
            );
            const b = build(
              { ...rest, overrides: { ...rest.overrides, patient_sex: fb(sb) } },
              ID_HIGH,
              config,
            );
            const r = signalOf(comparePair(a, b, config), 'sex');
            expect(r.outcome).toBe(sa === sb ? 'Exact_Match' : 'Conflict');
            expect(r.credit).toBe(sa === sb ? 1 : 0);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 8: List pairing accounts for every item once
  // Validates: Requirements ADS-3.8, ADS-4.6
  it(
    'P8: every usable item is in exactly one pairing and the list credit follows the formula',
    () => {
      const listArb = fc
        .array(fc.constantFrom(...ITEM_WORDS), { maxLength: 6 })
        .map((words): ListItem[] =>
          words.map((word, i) => ({
            field: `item_${i + 1}`,
            sourceText: word,
            comparisonValue: normalizeForComparison(word),
          })),
        );
      const thresholdArb = fc.constantFrom(0.5, 0.75, 0.85, 0.9, 1);
      const creditArb = fc.constantFrom(0.1, 0.5, 0.6, 0.9);
      // Direct check of the pairing, with lists longer than the three intake positions.
      fc.assert(
        fc.property(listArb, listArb, thresholdArb, creditArb, (a, b, threshold, credit) => {
          const pairings = pairListItems(a, b, threshold);
          const fieldsA = pairings.flatMap((p) => (p.fieldA === undefined ? [] : [p.fieldA]));
          const fieldsB = pairings.flatMap((p) => (p.fieldB === undefined ? [] : [p.fieldB]));
          expect([...fieldsA].sort()).toEqual(a.map((i) => i.field).sort());
          expect([...fieldsB].sort()).toEqual(b.map((i) => i.field).sort());
          for (const p of pairings) {
            if (p.outcome === 'exact') expect(p.a).toBe(p.b);
            if (p.outcome === 'approximate') {
              expect(p.a).not.toBe(p.b);
              const similarity = levenshteinSimilarity(p.a ?? '', p.b ?? '');
              expect(similarity).toBeGreaterThanOrEqual(threshold);
              expect(p.similarity).toBe(similarity);
            }
            if (p.outcome === 'no-counterpart')
              expect((p.a === undefined) !== (p.b === undefined)).toBe(true);
          }
          const exact = pairings.filter((p) => p.outcome === 'exact').length;
          const approximate = pairings.filter((p) => p.outcome === 'approximate').length;
          expect(exact).toBe(
            multisetOverlap(
              a.map((i) => i.comparisonValue),
              b.map((i) => i.comparisonValue),
            ),
          );
          // No two items left without a counterpart could still have been paired.
          const leftA = pairings.filter((p) => p.outcome === 'no-counterpart' && p.a !== undefined);
          const leftB = pairings.filter((p) => p.outcome === 'no-counterpart' && p.b !== undefined);
          for (const x of leftA) {
            for (const y of leftB) {
              expect(levenshteinSimilarity(x.a ?? '', y.b ?? '')).toBeLessThan(threshold);
            }
          }
          const expected =
            a.length === 0 || b.length === 0
              ? 0
              : (exact + credit * approximate) / Math.max(a.length, b.length);
          expect(listCredit(pairings, a.length, b.length, credit)).toBe(expected);
          expect(pairListItems(a, b, threshold)).toEqual(pairings);
        }),
        { numRuns: NUM_RUNS },
      );

      // Through comparePair: unavailable positions never pair and never change the
      // denominator (scientific-lead approval 2, task 6.3).
      const slotArb = fc.constantFrom(...ITEM_WORDS, 'unknown', '---', '', 'REDACT');
      const slotsArb = fc.tuple(slotArb, slotArb, slotArb);
      fc.assert(
        fc.property(
          fc.constantFrom('suspect', 'event'),
          slotsArb,
          slotsArb,
          (prefix, slotsA, slotsB) => {
            const column = (k: number) =>
              `${prefix}_${k}_${prefix === 'suspect' ? 'name' : 'term'}`;
            const id = prefix === 'suspect' ? 'suspectProducts' : 'eventTerms';
            const build3 = (
              slots: readonly string[],
              recordId: RecordId,
              blankUnavailable: boolean,
            ) => {
              const overrides: Record<string, string> = {};
              const unavailable = (s: string) => s === 'REDACT' || s === 'unknown' || s === '---';
              slots.forEach((s, i) => {
                overrides[column(i + 1)] =
                  blankUnavailable && unavailable(s) ? '' : s === 'REDACT' ? 'placeholder' : s;
              });
              const edit: Edit = (c) => {
                if (blankUnavailable) return;
                slots.forEach((s, i) => {
                  if (s !== 'REDACT') return;
                  const item = prefix === 'suspect' ? c.source.suspects[i] : c.source.events[i];
                  if (item && 'name' in item) item.name = { ...REDACTED };
                  if (item && 'term' in item) item.term = { ...REDACTED };
                });
              };
              return record(overrides, recordId, edit);
            };
            const a = build3(slotsA, ID_LOW, false);
            const b = build3(slotsB, ID_HIGH, false);
            const r = signalOf(comparePair(a, b, cfg), id);
            const usableA = a.signals[id].sourceFields
              .filter((f) => f.absent === null)
              .map((f) => f.field);
            const usableB = b.signals[id].sourceFields
              .filter((f) => f.absent === null)
              .map((f) => f.field);
            const items = r.items ?? [];
            // No pairing at all when either side has no usable item (zero positive credit).
            const comparable = usableA.length > 0 && usableB.length > 0;
            expect(items.flatMap((p) => (p.fieldA ? [p.fieldA] : [])).sort()).toEqual(
              comparable ? [...usableA].sort() : [],
            );
            expect(items.flatMap((p) => (p.fieldB ? [p.fieldB] : [])).sort()).toEqual(
              comparable ? [...usableB].sort() : [],
            );
            const stated = (fields: typeof a.signals.eventTerms.sourceFields) =>
              fields.some((f) => f.absent !== null && f.absent !== 'blank');
            expect(r.incompleteEvidence).toBe(
              stated(a.signals[id].sourceFields) || stated(b.signals[id].sourceFields),
            );
            if (usableA.length === 0 || usableB.length === 0) {
              expect(r.credit).toBe(0);
              expect(items).toEqual([]);
              return;
            }
            const exact = items.filter((p) => p.outcome === 'exact').length;
            const approximate = items.filter((p) => p.outcome === 'approximate').length;
            const credit = cfg.signals[id].approximateCredit ?? 0;
            const formula =
              (exact + credit * approximate) / Math.max(usableA.length, usableB.length);
            expect(r.credit).toBe(formula >= 1 ? 1 : formula);
            // Negative control: blanking the unavailable positions changes nothing.
            const blanked = signalOf(
              comparePair(build3(slotsA, ID_LOW, true), build3(slotsB, ID_HIGH, true), cfg),
              id,
            );
            expect(blanked.items).toEqual(r.items);
            expect(blanked.credit).toBe(r.credit);
            expect(blanked.outcome).toBe(r.outcome);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 9: Date comparison respects tolerance and precision
  // Validates: Requirements ADS-3.9, ADS-3.10
  it(
    'P9: complete dates follow tolerance and conflict days; partial dates never conflict',
    () => {
      const ruleArb = fc.record({
        toleranceDays: fc.integer({ min: 0, max: 10 }),
        conflictDays: fc.option(fc.integer({ min: 11, max: 400 }), { nil: null }),
      });
      // Two complete dates.
      fc.assert(
        fc.property(dayArb, offsetArb, ruleArb, (day, offset, rule) => {
          const a = readDate(dayText(day));
          const b = readDate(dayText(day + offset));
          const d = Math.abs(offset);
          const expected =
            d === 0
              ? 'Exact_Match'
              : d <= rule.toleranceDays
                ? 'Approximate_Match'
                : rule.conflictDays !== null && d > rule.conflictDays
                  ? 'Conflict'
                  : 'No_Match';
          expect(compareDateValues(a, b, rule)).toBe(expected);
          expect(compareDateValues(b, a, rule)).toBe(expected);
        }),
        { numRuns: NUM_RUNS },
      );
      // Any precision: decided at the coarser shared precision; partial dates never conflict.
      fc.assert(
        fc.property(
          dayArb,
          offsetArb,
          precisionArb,
          precisionArb,
          ruleArb,
          (day, offset, pa, pb, rule) => {
            const a = readDate(dayText(day).slice(0, LENGTH[pa]));
            const b = readDate(dayText(day + offset).slice(0, LENGTH[pb]));
            const outcome = compareDateValues(a, b, rule);
            expect(outcome).toBe(dateOracle(a, b, rule));
            expect(compareDateValues(b, a, rule)).toBe(outcome);
            if (pa !== 'day' || pb !== 'day') expect(outcome).not.toBe('Conflict');
          },
        ),
        { numRuns: NUM_RUNS },
      );
      // Through comparePair for the onset date, with a generated configuration.
      fc.assert(
        fc.property(datedText, datedText, configArb, (textA, textB, config) => {
          const a = record({ event_1_onset_date: textA }, ID_LOW, undefined, config);
          const b = record({ event_1_onset_date: textB }, ID_HIGH, undefined, config);
          const r = signalOf(comparePair(a, b, config), 'onsetDate');
          const rule: DateRule = {
            toleranceDays: config.signals.onsetDate.toleranceDays ?? -1,
            conflictDays: config.signals.onsetDate.conflictDays ?? null,
          };
          const expected = dateOracle(readDate(textA), readDate(textB), rule);
          expect(r.outcome).toBe(expected);
          const credit = config.signals.onsetDate.approximateCredit;
          expect(r.credit).toBe(
            expected === 'Exact_Match' ? 1 : expected === 'Approximate_Match' ? credit : 0,
          );
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );
});
