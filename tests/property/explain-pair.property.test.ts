// Property-based tests for explainPair (task 6.5; design 5.9; Correctness Properties 25
// and 5). Every generated value is invented. Expected sections, texts, points, and notes
// come from the independent oracle in tests/support/explain.ts (its own copy of the
// reviewed templates and signal names), not from explainPair. fast-check prints the
// seed and the shrunk counterexample of any failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { comparePair, explainPair } from '../../src/core/screening/index.ts';
import type {
  AbsentReason,
  CriticalConflictRule,
  PairExplanation,
  ScreeningConfig,
  SignalId,
  SignalOutcome,
  SignalResult,
} from '../../src/core/types.ts';
import { ID_HIGH, ID_LOW, cfg, configWith, record } from '../support/compare-pair.ts';
import {
  NOTE_MISSING,
  NOTE_SHARED,
  ORDER,
  SECTION,
  allLines,
  explanationProblems,
  pairOf,
} from '../support/explain.ts';
import { formatFindings, scanText } from '../support/forbidden-wording.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)
const TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------------------
// Generators

const ALL: readonly SignalOutcome[] = [
  'Exact_Match',
  'Approximate_Match',
  'Conflict',
  'No_Match',
  'Missing',
  'Unknown_Stated',
  'Not_Comparable',
];
const CAN_CONFLICT: readonly SignalId[] = ['ageGroup', 'sex', 'onsetDate'];

function allowed(id: SignalId): readonly SignalOutcome[] {
  if (id === 'caseReference') {
    return ['Exact_Match', 'No_Match', 'Missing', 'Unknown_Stated', 'Not_Comparable'];
  }
  return CAN_CONFLICT.includes(id) ? ALL : ALL.filter((o) => o !== 'Conflict');
}

const creditArb = fc.constantFrom(0.05, 0.1, 0.25, 1 / 3, 0.5, 0.6, 2 / 3, 0.75, 0.9, 0.99);
const notComparableReason = fc.constantFrom<AbsentReason>('redacted', 'not-comparable');

const ABSENT: readonly SignalOutcome[] = ['Missing', 'Unknown_Stated', 'Not_Comparable'];

function signalArb(id: SignalId, comparedOnly = false): fc.Arbitrary<SignalResult> {
  const outcomes = allowed(id).filter((o) => !comparedOnly || !ABSENT.includes(o));
  return fc
    .record({
      outcome: fc.constantFrom(...outcomes),
      credit: creditArb,
      nc: notComparableReason,
    })
    .map(({ outcome, credit, nc }) => {
      const r: SignalResult = {
        signal: id,
        outcome,
        credit: outcome === 'Exact_Match' ? 1 : outcome === 'Approximate_Match' ? credit : 0,
        method: 'exact',
        sourceA: '',
        sourceB: '',
        comparisonA: '',
        comparisonB: '',
        sourceFieldsA: [],
        sourceFieldsB: [],
      };
      if (outcome === 'Missing') r.absentReason = 'blank';
      if (outcome === 'Unknown_Stated') r.absentReason = 'stated-unknown';
      if (outcome === 'Not_Comparable') r.absentReason = nc;
      return r;
    });
}

// One run in four has no absent outcome at all, so that an empty "Not compared or missing"
// section (no missing-information note) is generated often.
const nineArb = fc.oneof(
  { weight: 3, arbitrary: fc.tuple(...ORDER.map((id) => signalArb(id))) },
  { weight: 1, arbitrary: fc.tuple(...ORDER.map((id) => signalArb(id, true))) },
);

const RULES: readonly CriticalConflictRule[] = [
  { signal: 'sex', capBand: 'moderate' },
  { signal: 'ageGroup', capBand: 'moderate' },
  { signal: 'onsetDate', capBand: 'lower' },
];
const configArb: fc.Arbitrary<ScreeningConfig> = fc
  .record({
    rt: fc.integer({ min: 1, max: 100 }),
    penalties: fc.tuple(
      fc.integer({ min: 0, max: 30 }),
      fc.integer({ min: 0, max: 30 }),
      fc.integer({ min: 0, max: 30 }),
    ),
    rules: fc.subarray([...RULES]),
  })
  .map(({ rt, penalties: [age, sex, onset], rules }) =>
    configWith((c) => {
      c.reportingThreshold = rt;
      c.signals.ageGroup.conflictPenalty = age;
      c.signals.sex.conflictPenalty = sex;
      c.signals.onsetDate.conflictPenalty = onset;
      c.criticalConflictRules = rules.map((r) => ({ ...r }));
    }),
  );

function scanAll(e: PairExplanation): string {
  const texts = [
    e.label,
    ...allLines(e).map((x) => x.line.text),
    ...e.notes,
    ...(e.retention ? [e.retention.text] : []),
  ];
  return formatFindings(texts.flatMap((text, i) => scanText(String(i), text)));
}

// ---------------------------------------------------------------------------

describe('explainPair correctness properties (task 6.5)', () => {
  // Feature: advanced-duplicate-screening, Property 25: Pair explanation completeness
  // Validates: Requirements ADS-8.1, ADS-8.2, ADS-8.3, ADS-8.4, ADS-8.5, ADS-8.8
  it(
    'P25: every signal appears once, in the section of its outcome, with its reason; the missing-information note appears exactly when needed',
    () => {
      const seen = { retained: 0, capped: 0, shared: 0, emptyNotCompared: 0 };
      fc.assert(
        fc.property(nineArb, configArb, (signals, config) => {
          const pair = pairOf(signals, config);
          if (pair.conflictRetention) seen.retained += 1;
          if (pair.appliedCaps.length > 0) seen.capped += 1;
          if (pair.sharedReference) seen.shared += 1;
          const e = explainPair(pair, config);
          expect(explanationProblems(pair, e)).toEqual([]);

          const lines = allLines(e);
          expect(lines).toHaveLength(9);
          expect(new Set(lines.map((x) => x.line.signal)).size).toBe(9);
          for (const { section, line } of lines) {
            expect(section).toBe(SECTION[line.outcome]);
            const r = signals.find((s) => s.signal === line.signal);
            if (section === 'notCompared') {
              expect(line.points).toBe(0);
              const phrase: Record<AbsentReason, string> = {
                blank: ': blank in at least one record',
                'stated-unknown': ': stated as unknown in at least one record',
                redacted: ': redacted in at least one record',
                'not-comparable': ': not comparable under the configured rules',
              };
              expect(line.text).toContain(phrase[r?.absentReason as AbsentReason]);
            }
            if (section === 'differences') expect(Object.is(line.points, 0)).toBe(true);
            if (section === 'conflicts') expect(line.points).toBeLessThanOrEqual(0);
            if (section === 'supporting') expect(line.points).toBeGreaterThanOrEqual(0);
          }
          expect(e.notes.includes(NOTE_MISSING)).toBe(e.notCompared.length > 0);
          expect(e.notes.filter((n) => n === NOTE_MISSING).length).toBeLessThanOrEqual(1);
          expect('retention' in e).toBe(pair.conflictRetention);
          if (e.notCompared.length === 0) seen.emptyNotCompared += 1;
          const findings = scanAll(e);
          expect(findings, findings).toBe('');
        }),
        { numRuns: NUM_RUNS },
      );
      // The generators reach the retention, cap, shared-reference, and no-missing branches.
      expect(
        Object.values(seen).every((count) => count > 0),
        JSON.stringify(seen),
      ).toBe(true);
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 5: Shared case reference is supporting evidence only
  // Validates: Requirements ADS-3.3, ADS-3.4
  // Explanation-note part (task 6.5); the comparison part is in compare-pair.property.test.ts.
  it(
    'P5 (explanation): the shared-reference note appears exactly for an Exact_Match case reference and changes no other line',
    () => {
      const REF_OUTCOMES: readonly SignalOutcome[] = [
        'Exact_Match',
        'No_Match',
        'Missing',
        'Unknown_Stated',
        'Not_Comparable',
      ];
      const reasonOf: Partial<Record<SignalOutcome, AbsentReason>> = {
        Missing: 'blank',
        Unknown_Stated: 'stated-unknown',
        Not_Comparable: 'redacted',
      };
      fc.assert(
        fc.property(nineArb, (signals) => {
          const others: string[] = [];
          for (const outcome of REF_OUTCOMES) {
            const ref: SignalResult = {
              ...(signals[0] as SignalResult),
              outcome,
              credit: outcome === 'Exact_Match' ? 1 : 0,
            };
            delete ref.absentReason;
            const reason = reasonOf[outcome];
            if (reason !== undefined) ref.absentReason = reason;
            const pair = pairOf([ref, ...signals.slice(1)]);
            const e = explainPair(pair, cfg);
            expect(explanationProblems(pair, e)).toEqual([]);
            expect(e.notes.filter((n) => n === NOTE_SHARED)).toHaveLength(
              outcome === 'Exact_Match' ? 1 : 0,
            );
            const refLine = allLines(e).find((x) => x.line.signal === 'caseReference');
            if (outcome === 'Exact_Match') {
              expect(refLine).toEqual({
                section: 'supporting',
                line: {
                  signal: 'caseReference',
                  outcome: 'Exact_Match',
                  points: 10,
                  text: 'Case reference: values match after normalization (+10 points)',
                },
              });
            }
            others.push(
              canonicalJson(allLines(e).filter((x) => x.line.signal !== 'caseReference')),
            );
            const findings = scanAll(e);
            expect(findings, findings).toBe('');
          }
          // The other eight signals keep their section, points, and text.
          expect(new Set(others).size).toBe(1);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 5: Shared case reference is supporting evidence only
  // Validates: Requirements ADS-3.3, ADS-3.4
  it(
    'P5 (explanation, end to end): the note appears exactly when the Case_Reference Comparison_Values are identical',
    () => {
      // Comparison_Value of each invented reference, written by hand (design 5.2);
      // null for a blank or stated-unknown reference.
      const REFS: Readonly<Record<string, string | null>> = {
        'SYN-0001': 'syn 0001',
        'syn 0001': 'syn 0001',
        'Syn.0001': 'syn 0001',
        'SYN-0002': 'syn 0002',
        '': null,
        unknown: null,
      };
      const side = fc.record({
        case_reference: fc.constantFrom(...Object.keys(REFS)),
        patient_sex: fc.constantFrom('female', 'male', 'unknown', ''),
        suspect_1_name: fc.constantFrom('Zentravir', 'zentravire', 'corvamib', ''),
        event_1_onset_date: fc.constantFrom(
          '2026-02-22',
          '2026-02-24',
          '2026-09-30',
          '2026-02',
          '',
        ),
        narrative: fc.constantFrom('', 'rash on arms after dose', 'rash on arms after second dose'),
      });
      fc.assert(
        fc.property(side, side, (sideA, sideB) => {
          const a = record(sideA, ID_LOW);
          const b = record(sideB, ID_HIGH);
          const pair = pairOf(comparePair(a, b, cfg));
          const e = explainPair(pair, cfg);
          expect(explanationProblems(pair, e)).toEqual([]);
          const refA = REFS[sideA.case_reference];
          const same = refA !== null && refA === REFS[sideB.case_reference];
          expect(e.notes.includes(NOTE_SHARED)).toBe(same);
          // A different reference for B changes no other line.
          const other = pairOf(
            comparePair(a, record({ ...sideB, case_reference: 'SYN-9999' }, ID_HIGH), cfg),
          );
          const rest = (x: PairExplanation) =>
            canonicalJson(allLines(x).filter((l) => l.line.signal !== 'caseReference'));
          expect(rest(explainPair(other, cfg))).toBe(rest(e));
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );
});
