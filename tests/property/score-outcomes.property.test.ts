// Property-based tests for scoreOutcomes, assignBand, and decideListing (task 6.4;
// design 5.4, 5.5, 5.7; Correctness Properties 13, 14, 17, 18, 19, 20, 21).
//
// Configurations are generated valid by construction (weights from cut points of 0 to
// 100, ascending bands from 0, penalties and credits in their documented ranges) and
// checked with validateConfig. Outcomes cover all seven Signal_Outcomes, with Conflict
// only on the signals that can conflict (design 5.1). Approximate credits include
// fractional list and composite credits, values close to 0 and 1, and arbitrary
// doubles. Expected values come from a reference model written in this file from the
// design 5.4 formulas, in integer tenths. fast-check prints the seed and the shrunk
// counterexample of any failure.
//
// Properties 15 (symmetry) and 16 (determinism of whole runs) belong to task 6.6; the
// order-independence and immutability checks below are scoring-level checks only.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import {
  CONFLICT_SIGNALS,
  SIGNAL_IDS,
  SIGNAL_LABELS,
  validateConfig,
} from '../../src/core/config/index.ts';
import {
  assignBand,
  comparePair,
  decideListing,
  scoreOutcomes,
  type ScoredOutcome,
} from '../../src/core/screening/index.ts';
import type { ScreeningConfig, SignalId, SignalOutcome } from '../../src/core/types.ts';
import { ID_HIGH, ID_LOW, cfg as defaultCfg, record } from '../support/compare-pair.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 500; // pure scoring properties (design, Testing Strategy)
const TIMEOUT_MS = 120_000;
const RUN = { numRuns: NUM_RUNS };

type Mutable = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---------------------------------------------------------------------------
// Generators

const weightsArb = fc
  .array(fc.integer({ min: 0, max: 100 }), { minLength: 8, maxLength: 8 })
  .map((cuts) => {
    const points = [0, ...[...cuts].sort((a, b) => a - b), 100];
    return points.slice(1).map((point, index) => point - (points[index] ?? 0));
  });
const configCredit = fc.integer({ min: 1, max: 999 }).map((n) => n / 1000);
const bandStartsArb = fc
  .uniqueArray(fc.integer({ min: 1, max: 1000 }), { maxLength: 4 })
  .map((tenths) => [0, ...[...tenths].sort((a, b) => a - b)]);

interface Generated {
  config: ScreeningConfig;
  rtTenths: number;
  bandTenths: number[];
}

const configArb: fc.Arbitrary<Generated> = fc
  .record({
    weights: weightsArb,
    credits: fc.array(configCredit, { minLength: 6, maxLength: 6 }),
    penalties: fc.array(fc.oneof(fc.constant(0), fc.nat(100)), { minLength: 3, maxLength: 3 }),
    bandTenths: bandStartsArb,
    rtTenths: fc.integer({ min: 1, max: 1000 }),
    minCoverage: fc.oneof(
      fc.integer({ min: 0, max: 100 }),
      fc.integer({ min: 0, max: 1000 }).map((n) => n / 10),
    ),
    rules: fc.subarray([...CONFLICT_SIGNALS]),
    capPicks: fc.array(fc.nat(), { minLength: 3, maxLength: 3 }),
  })
  .map((g) => {
    const c = structuredClone(defaultCfg) as Mutable;
    SIGNAL_IDS.forEach((id, i) => (c.signals[id].weight = g.weights[i]));
    ['ageGroup', 'suspectProducts', 'eventTerms', 'onsetDate', 'otherDates', 'narrative'].forEach(
      (id, i) => (c.signals[id].approximateCredit = g.credits[i]),
    );
    CONFLICT_SIGNALS.forEach((id, i) => (c.signals[id].conflictPenalty = g.penalties[i]));
    c.bands = g.bandTenths.map((t, i) => ({
      id: `band-${i}`,
      label: `Invented band ${i}`,
      minScore: t / 10,
    }));
    c.reportingThreshold = g.rtTenths / 10;
    c.minEvidenceCoverage = g.minCoverage;
    c.criticalConflictRules = g.rules.map((signal, i) => ({
      signal,
      capBand: `band-${(g.capPicks[i] ?? 0) % g.bandTenths.length}`,
    }));
    const check = validateConfig(c);
    if (!check.ok) throw new Error(check.problems.join('\n'));
    return { config: check.config, rtTenths: g.rtTenths, bandTenths: g.bandTenths };
  });

const approxCredit = fc.oneof(
  fc.double({ min: Number.EPSILON, max: 1, maxExcluded: true, noNaN: true }),
  fc.integer({ min: 1, max: 999 }).map((n) => n / 1000),
  // List credits (exact + a x approximate) / n with n usable items, below 1.
  fc
    .tuple(fc.integer({ min: 1, max: 3 }), fc.nat(3), fc.nat(3), configCredit)
    .map(([n, e, k, a]) => (Math.min(e, n) + a * Math.min(k, n - Math.min(e, n))) / n)
    .filter((c) => c > 0 && c < 1),
  fc.constantFrom(1e-12, 0.0049, 0.005, 0.05, 0.5, 0.995, 0.999999, 1 - 1e-12),
);

const NON_CONFLICT: SignalOutcome[] = ['No_Match', 'Missing', 'Unknown_Stated', 'Not_Comparable'];

function outcomeArb(signal: SignalId, supporting: boolean): fc.Arbitrary<ScoredOutcome> {
  const canConflict = (CONFLICT_SIGNALS as readonly string[]).includes(signal);
  const plain = [...NON_CONFLICT, ...(canConflict ? (['Conflict'] as SignalOutcome[]) : [])];
  const nonSupport = fc.constantFrom(...plain).map((outcome) => ({ signal, outcome, credit: 0 }));
  if (!supporting) return nonSupport;
  return fc.oneof(
    nonSupport,
    fc.constant({ signal, outcome: 'Exact_Match' as SignalOutcome, credit: 1 }),
    approxCredit.map((credit) => ({
      signal,
      outcome: 'Approximate_Match' as SignalOutcome,
      credit,
    })),
  );
}

const outcomesArb = (supporting = true): fc.Arbitrary<ScoredOutcome[]> =>
  fc.tuple(...SIGNAL_IDS.map((id) => outcomeArb(id, supporting)));

// ---------------------------------------------------------------------------
// Reference model (design 5.4), integer tenths

function refContribution(r: ScoredOutcome, config: ScreeningConfig): number {
  const w = config.signals[r.signal].weight;
  if (r.outcome === 'Exact_Match') return 10 * w;
  if (r.outcome === 'Approximate_Match') return Math.round(w * r.credit * 10);
  if (r.outcome === 'Conflict') return 0 - 10 * (config.signals[r.signal].conflictPenalty ?? NaN);
  return 0;
}

function reference(results: readonly ScoredOutcome[], config: ScreeningConfig) {
  const fcs = results.map((r) => refContribution(r, config));
  const sum = fcs.reduce((a, b) => a + b, 0);
  const pos = fcs.reduce((a, b) => a + Math.max(b, 0), 0);
  const coverage = results
    .filter((r) => ['Exact_Match', 'Approximate_Match', 'Conflict', 'No_Match'].includes(r.outcome))
    .reduce((a, r) => a + config.signals[r.signal].weight, 0);
  return {
    contributions: Object.fromEntries(results.map((r, i) => [r.signal, fcs[i]])),
    similarity: Math.min(Math.max(sum, 0), 1000),
    prePenalty: Math.min(Math.max(pos, 0), 1000),
    coverage,
  };
}

const withOutcome = (
  results: readonly ScoredOutcome[],
  index: number,
  r: Omit<ScoredOutcome, 'signal'>,
) => results.map((x, i) => (i === index ? { ...x, ...r } : x));

// ---------------------------------------------------------------------------

describe('scoring properties (design 5.4)', () => {
  // Feature: advanced-duplicate-screening, Property 13: Field contributions follow the documented formula
  // Validates: Requirements ADS-5.1, ADS-5.2, ADS-5.3, ADS-5.4, ADS-5.5
  it(
    'Property 13: Field contributions follow the documented formula',
    () => {
      fc.assert(
        fc.property(configArb, outcomesArb(), ({ config }, results) => {
          const s = scoreOutcomes(results, config);
          const ref = reference(results, config);
          expect(s.contributionsTenths).toEqual(ref.contributions);
          for (const r of results) {
            const fcT = s.contributionsTenths[r.signal];
            const w10 = 10 * config.signals[r.signal].weight;
            expect(Number.isInteger(fcT)).toBe(true);
            if (r.outcome === 'Exact_Match') expect(fcT).toBe(w10);
            else if (r.outcome === 'Approximate_Match') {
              expect(fcT).toBeGreaterThanOrEqual(0);
              expect(fcT).toBeLessThanOrEqual(w10); // never more than Exact of the same signal
              if (config.signals[r.signal].weight * r.credit * 10 >= 0.5)
                expect(fcT).toBeGreaterThan(0);
            } else if (r.outcome === 'Conflict') {
              expect(fcT).toBe(0 - 10 * (config.signals[r.signal].conflictPenalty ?? NaN)); // 0, never -0, for a penalty of 0
              expect(fcT).toBeLessThanOrEqual(0); // a Conflict never adds positive evidence
            } else expect(Object.is(fcT, 0)).toBe(true);
          }
        }),
        RUN,
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 14: Score bounds and pre-penalty bound
  // Validates: Requirements ADS-5.6, ADS-5.10, ADS-5.14, ADS-5.15
  it(
    'Property 14: Score bounds and pre-penalty bound',
    () => {
      fc.assert(
        fc.property(configArb, outcomesArb(), ({ config }, results) => {
          const s = scoreOutcomes(results, config);
          const ref = reference(results, config);
          expect(0).toBeLessThanOrEqual(s.similarityTenths);
          expect(s.similarityTenths).toBeLessThanOrEqual(s.prePenaltyTenths);
          expect(s.prePenaltyTenths).toBeLessThanOrEqual(1000);
          expect([s.similarityTenths, s.prePenaltyTenths, s.coverage]).toEqual([
            ref.similarity,
            ref.prePenalty,
            ref.coverage,
          ]);
          expect(s.coverage).toBeGreaterThanOrEqual(0);
          expect(s.coverage).toBeLessThanOrEqual(100);
        }),
        RUN,
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 17: Monotonicity
  // Validates: Requirements ADS-5.9
  it(
    'Property 17: Monotonicity',
    () => {
      fc.assert(
        fc.property(
          configArb,
          outcomesArb(),
          fc.nat(8),
          approxCredit,
          ({ config }, results, pick, extra) => {
            const s = scoreOutcomes(results, config);
            results.forEach((r, i) => {
              if (r.outcome === 'Missing') {
                const t = scoreOutcomes(
                  withOutcome(results, i, { outcome: 'Exact_Match', credit: 1 }),
                  config,
                );
                expect(t.similarityTenths).toBeGreaterThanOrEqual(s.similarityTenths);
                expect(t.prePenaltyTenths).toBeGreaterThanOrEqual(s.prePenaltyTenths);
                expect(t.prePenaltyTenths - s.prePenaltyTenths).toBe(
                  10 * config.signals[r.signal].weight,
                );
              }
            });
            // Scoring-level extension: raising an Approximate_Match credit, or making it Exact,
            // with everything else fixed, never lowers either score.
            const r = results[pick];
            if (r?.outcome === 'Approximate_Match') {
              const higher = Math.max(r.credit, extra);
              for (const change of [
                { outcome: 'Approximate_Match' as SignalOutcome, credit: higher },
                { outcome: 'Exact_Match' as SignalOutcome, credit: 1 },
              ]) {
                const t = scoreOutcomes(withOutcome(results, pick, change), config);
                expect(t.similarityTenths).toBeGreaterThanOrEqual(s.similarityTenths);
                expect(t.prePenaltyTenths).toBeGreaterThanOrEqual(s.prePenaltyTenths);
              }
            }
          },
        ),
        RUN,
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 18: No supporting evidence means zero pre-penalty score
  // Validates: Requirements ADS-5.16, ADS-7.14
  it(
    'Property 18: No supporting evidence means zero pre-penalty score',
    () => {
      fc.assert(
        fc.property(configArb, outcomesArb(false), ({ config }, results) => {
          const s = scoreOutcomes(results, config);
          expect([s.prePenaltyTenths, s.similarityTenths]).toEqual([0, 0]);
          expect(decideListing(s, results, config)).toEqual({
            listed: false,
            conflictRetention: false,
            sharedReference: false,
          });
        }),
        RUN,
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 19: Limited information flag
  // Validates: Requirements ADS-5.11
  it(
    'Property 19: Limited information flag',
    () => {
      fc.assert(
        fc.property(configArb, outcomesArb(), ({ config }, results) => {
          const s = scoreOutcomes(results, config);
          expect(s.limitedInformation).toBe(
            reference(results, config).coverage < config.minEvidenceCoverage,
          );
        }),
        RUN,
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 20: Bands, caps, and retained pairs
  // Validates: Requirements ADS-6.1, ADS-6.2, ADS-6.11, ADS-6.12
  it(
    'Property 20: Bands, caps, and retained pairs',
    () => {
      fc.assert(
        fc.property(configArb, outcomesArb(), ({ config, bandTenths }, results) => {
          const s = scoreOutcomes(results, config);
          const b = assignBand(s, results, config);
          const ids = config.bands.map((x) => x.id);
          let uncapped = 0;
          bandTenths.forEach((t, i) => {
            if (t <= s.similarityTenths) uncapped = i; // from the score after penalties
          });
          const applicable = config.criticalConflictRules.filter(
            (rule) => results.find((r) => r.signal === rule.signal)?.outcome === 'Conflict',
          );
          const final = Math.min(uncapped, ...applicable.map((rule) => ids.indexOf(rule.capBand)));
          expect(ids.filter((id) => id === b.band)).toHaveLength(1);
          expect(b.uncappedBand).toBe(ids[uncapped]);
          expect(b.band).toBe(ids[final]);
          expect(b.appliedCaps).toEqual(applicable.map((rule) => ({ ...rule })));
          // Caps never change the listing decision.
          const noRules = validateConfig({ ...structuredClone(config), criticalConflictRules: [] });
          if (!noRules.ok) throw new Error('invalid');
          expect(decideListing(s, results, noRules.config)).toEqual(
            decideListing(s, results, config),
          );
        }),
        RUN,
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 21: Listing rule and conflict retention
  // Validates: Requirements ADS-7.1, ADS-7.11, ADS-7.12, ADS-7.14
  it(
    'Property 21: Listing rule and conflict retention',
    () => {
      fc.assert(
        fc.property(configArb, outcomesArb(), ({ config, rtTenths }, results) => {
          const s = scoreOutcomes(results, config);
          const d = decideListing(s, results, config);
          const shared = results[0]?.outcome === 'Exact_Match';
          const listed = s.prePenaltyTenths >= rtTenths || shared;
          const retained =
            listed && s.similarityTenths < rtTenths && rtTenths <= s.prePenaltyTenths;
          expect(d).toMatchObject({ listed, conflictRetention: retained, sharedReference: shared });
          if (retained) {
            const conflicts = results.filter((r) => r.outcome === 'Conflict');
            const reason = d.retentionReason;
            expect(reason).toMatchObject({
              prePenaltyTenths: s.prePenaltyTenths,
              similarityTenths: s.similarityTenths,
              reportingThreshold: rtTenths / 10,
            });
            expect(
              [...(reason?.conflicts ?? [])].sort((x, y) => x.signal.localeCompare(y.signal)),
            ).toEqual(
              conflicts
                .map((r) => ({
                  signal: r.signal,
                  penaltyPoints: config.signals[r.signal].conflictPenalty,
                }))
                .sort((x, y) => x.signal.localeCompare(y.signal)),
            );
            const text = reason?.text ?? '';
            expect(text).toContain(
              `Score before conflict penalties: ${s.prePenaltyTenths / 10} points`,
            );
            expect(text).toContain(`(Reporting threshold: ${rtTenths / 10})`);
            expect(text).toContain(`Score after penalties: ${s.similarityTenths / 10} points`);
            for (const r of conflicts) expect(text).toContain(SIGNAL_LABELS[r.signal]);
          } else {
            expect(d.retentionReason).toBeUndefined();
          }
          // Missing -> Conflict never removes a listed pair (ADS-7.12).
          results.forEach((r, i) => {
            if (
              r.outcome !== 'Missing' ||
              !(CONFLICT_SIGNALS as readonly string[]).includes(r.signal)
            )
              return;
            const changed = withOutcome(results, i, { outcome: 'Conflict', credit: 0 });
            const t = scoreOutcomes(changed, config);
            expect(t.prePenaltyTenths).toBe(s.prePenaltyTenths);
            if (d.listed) expect(decideListing(t, changed, config).listed).toBe(true);
          });
        }),
        RUN,
      );
    },
    TIMEOUT_MS,
  );
});

describe('scoring-level order independence and immutability', () => {
  it(
    'the input order does not change any result; inputs are not changed; repeated calls agree',
    () => {
      fc.assert(
        fc.property(
          configArb,
          outcomesArb().chain((r) =>
            fc.tuple(fc.constant(r), fc.shuffledSubarray(r, { minLength: 9, maxLength: 9 })),
          ),
          ({ config }, [results, shuffled]) => {
            const frozen = deepFreeze(structuredClone(results));
            const cfgBefore = canonicalJson(config);
            const all = (rs: readonly ScoredOutcome[]) => {
              const s = scoreOutcomes(rs, config);
              return canonicalJson([s, assignBand(s, rs, config), decideListing(s, rs, config)]);
            };
            const first = all(frozen);
            expect(all(shuffled)).toBe(first);
            expect(all(frozen)).toBe(first);
            expect(canonicalJson(frozen)).toBe(canonicalJson(results));
            expect(canonicalJson(config)).toBe(cfgBefore);
          },
        ),
        RUN,
      );
    },
    TIMEOUT_MS,
  );
});

describe('end to end: comparePair results scored by the documented formula', () => {
  const row = fc.record({
    case_reference: fc.constantFrom('SYN-0001', 'SYN-0002', '', 'unknown'),
    patient_age: fc.constantFrom('34', '50', '70', '', 'unknown', 'abc'),
    patient_sex: fc.constantFrom('female', 'male', '', 'unknown'),
    suspect_1_name: fc.constantFrom('Zentravir', 'zentravire', 'corvamib', '', 'unknown', '---'),
    suspect_2_name: fc.constantFrom('', 'pellidone', 'unknown'),
    event_1_term: fc.constantFrom(
      'Rash generalised',
      'rash, generalised',
      'pruritus',
      '',
      'unknown',
    ),
    event_1_onset_date: fc.constantFrom(
      '2026-02-22',
      '2026-02-24',
      '2026-02',
      '2027-01-01',
      '',
      'unknown',
      '04/03/2026',
    ),
    receipt_date: fc.constantFrom('2026-03-04', '2026-03-06', '', 'unknown'),
    reporter_country: fc.constantFrom('ZZ', 'XB', '', 'unknown'),
    narrative: fc.constantFrom(
      'rash on arms after dose',
      'rash on arms after second dose',
      'itching noted',
      '',
      'unknown',
    ),
  });
  it(
    'bounds, formula, unchanged incompleteEvidence flags, and the same score for (A, B) and (B, A)',
    () => {
      fc.assert(
        fc.property(row, row, (ra, rb) => {
          const a = record(ra, ID_LOW);
          const b = record(rb, ID_HIGH);
          const results = comparePair(a, b, defaultCfg);
          const flags = results.map((r) => r.incompleteEvidence);
          const s = scoreOutcomes(results, defaultCfg);
          const ref = reference(results, defaultCfg);
          expect([s.similarityTenths, s.prePenaltyTenths, s.coverage]).toEqual([
            ref.similarity,
            ref.prePenalty,
            ref.coverage,
          ]);
          expect(s.contributionsTenths).toEqual(ref.contributions);
          expect(results.map((r) => r.incompleteEvidence)).toEqual(flags);
          expect(canonicalJson(scoreOutcomes(comparePair(b, a, defaultCfg), defaultCfg))).toBe(
            canonicalJson(s),
          );
        }),
        RUN,
      );
    },
    TIMEOUT_MS,
  );
});
