// Property-based tests for scorePairFast (task 6.7; design 5.7, 5.10, Property 30;
// ADS-2.6, ADS-5.5, ADS-5.8). Every generated value is invented: short lower-case
// texts, invented product and event words with near-spellings, dates of every
// precision, ages in all units, controlled and uncontrolled sex and reporter values,
// and blank, unknown, unreadable, and redacted values. Rows go through the real
// screenRow, mapRow, normalizeIntake, and toComparable steps; redacted values are set on
// a copy of the stored case. Configurations vary weights (always adding up to 100),
// approximate credits (including recurring fractions and values near 0 and 1),
// similarity thresholds, date tolerances, conflict days, penalties, the
// Reporting_Threshold, and the minimum coverage. fast-check prints the seed and the
// shrunk counterexample of any failure.
//
// The reference is the detailed path: comparePair, then scoreOutcomes, then
// decideListing. Equality is exact (toBe / toEqual), never within a tolerance.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { SIGNAL_IDS } from '../../src/core/config/index.ts';
import {
  SIGNAL_OUTCOME_CODES,
  comparePair,
  decideCompactListing,
  decideListing,
  decodeOutcomes,
  scoreOutcomes,
  scorePairFast,
} from '../../src/core/screening/index.ts';
import type {
  ComparableRecord,
  RecordId,
  ScreeningConfig,
  SignalId,
  SignalOutcome,
  StoredCase,
} from '../../src/core/types.ts';
import { REDACTED, cfg, configWith, record, type Edit } from '../support/compare-pair.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 500; // pure scoring property (design, Testing Strategy)
const TIMEOUT_MS = 180_000;

// ---------------------------------------------------------------------------
// Record generators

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
  'headache',
  'headach',
  'nausea',
  'rash generalised',
  'Rash, generalised',
];
const textValue = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(...ABSENT_TEXTS) },
  { weight: 4, arbitrary: fc.constantFrom(...ITEM_WORDS) },
  {
    weight: 1,
    arbitrary: fc.string({ unit: fc.constantFrom(...'abcxyz -.'.split('')), maxLength: 10 }),
  },
);

const DAY_MS = 86_400_000;
const FIRST_DAY = Date.UTC(2025, 6, 1) / DAY_MS;
const LAST_DAY = Date.UTC(2026, 11, 31) / DAY_MS;
const dayText = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const LENGTH = { year: 4, month: 7, day: 10 } as const;
const datedText = fc
  .tuple(
    fc.integer({ min: FIRST_DAY, max: LAST_DAY }),
    fc.constantFrom<keyof typeof LENGTH>('year', 'month', 'day', 'day', 'day'),
  )
  .map(([day, precision]) => dayText(day).slice(0, LENGTH[precision]));
const dateValue = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom('', 'unknown', '04/03/2026', '2026-13') },
  { weight: 2, arbitrary: fc.constantFrom('2026-02-22', '2026-02-24', '2026-02-26', '2026-02') },
  { weight: 3, arbitrary: datedText },
);
const ageValue = fc.oneof(
  fc.constantFrom('', 'unknown', 'abc'),
  fc.constantFrom('17', '18', '34', '44', '45', '70', '23', '24'),
  fc.integer({ min: 0, max: 40000 }).map(String),
);
const narrativeValue = fc.oneof(
  textValue,
  fc.constantFrom(
    'rash on arms after dose',
    'rash on arms after second dose',
    'rash arm itch',
    'rash arm pain',
    'rash arm pain sore',
  ),
  fc
    .uniqueArray(fc.constantFrom('rash', 'arm', 'itch', 'pain', 'dose', 'mild', 'leg', 'fever'), {
      minLength: 1,
      maxLength: 6,
    })
    .map((words) => words.join(' ')),
);

const rowOverrides = fc.record({
  case_reference: fc.constantFrom('SYN-0001', 'syn 0001', 'SYN-0002', '', 'unknown', '---'),
  patient_age: ageValue,
  patient_age_unit: fc.constantFrom(
    'years',
    'years',
    'months',
    'weeks',
    'days',
    'hours',
    '',
    'unknown',
  ),
  patient_sex: fc.oneof(textValue, fc.constantFrom('female', 'male', 'FEMALE', ' Male ', 'other')),
  reporter_qualification: fc.constantFrom(
    'physician',
    'consumer',
    'nurse',
    'unknown',
    '',
    'PHARMACIST',
  ),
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
  event_3_term: textValue,
  narrative: narrativeValue,
});
const COLUMNS = [
  'case_reference',
  'patient_age',
  'patient_age_unit',
  'patient_sex',
  'reporter_qualification',
  'reporter_country',
  'receipt_date',
  'suspect_1_name',
  'suspect_1_start_date',
  'suspect_2_name',
  'suspect_3_name',
  'event_1_term',
  'event_1_onset_date',
  'event_2_term',
  'event_2_onset_date',
  'event_3_term',
  'narrative',
] as const;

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
  suspect_2_name: (c) => {
    const item = c.source.suspects[1];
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
  redact: fc.oneof(
    { weight: 2, arbitrary: fc.constant([] as string[]) },
    { weight: 1, arbitrary: fc.subarray(Object.keys(REDACTORS), { maxLength: 3 }) },
  ),
});

/** Two sides; often the second copies most columns of the first, so similar pairs occur. */
const pairSidesArb: fc.Arbitrary<[Side, Side]> = fc
  .tuple(sideArb, sideArb, fc.subarray([...COLUMNS]), fc.boolean())
  .map(([a, b, keep, related]) => {
    if (!related) return [a, b];
    const overrides = { ...b.overrides };
    for (const column of keep) overrides[column] = a.overrides[column] ?? '';
    return [a, { overrides, redact: b.redact }];
  });

function applyAll(redact: readonly string[]): Edit {
  return (c: StoredCase) => {
    for (const key of redact) REDACTORS[key]?.(c);
  };
}

const recordIdArb = fc.uuid({ version: 4 }).map((u) => `rec_${u}` as RecordId);

// ---------------------------------------------------------------------------
// Configuration generators

const DEFAULT_WEIGHTS = SIGNAL_IDS.map((id) => cfg.signals[id].weight);

/** Nine whole weights adding up to 100: default, random cuts, or one heavy signal. */
const weightsArb: fc.Arbitrary<number[]> = fc.oneof(
  fc.constant(DEFAULT_WEIGHTS),
  fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 8, maxLength: 8 }).map((cuts) => {
    const points = [0, ...[...cuts].sort((x, y) => x - y), 100];
    return SIGNAL_IDS.map((_, k) => (points[k + 1] ?? 0) - (points[k] ?? 0));
  }),
  fc
    .tuple(
      fc.integer({ min: 0, max: 8 }),
      fc.constantFrom(41, 53, 59, 71, 97),
      fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 7, maxLength: 7 }),
    )
    .map(([heavy, weight, cuts]) => {
      const rest = 100 - weight;
      const points = [
        0,
        ...cuts.map((c) => Math.floor((c * rest) / 100)).sort((x, y) => x - y),
        rest,
      ];
      const others = Array.from({ length: 8 }, (_, k) => (points[k + 1] ?? 0) - (points[k] ?? 0));
      others.splice(heavy, 0, weight);
      return others;
    }),
);

const creditArb = fc.oneof(
  fc.constantFrom(
    0.6,
    0.5,
    0.55,
    0.45,
    0.35,
    0.1,
    0.9,
    1 / 3,
    2 / 3,
    1 / 7,
    0.15,
    0.0005,
    0.001,
    0.999,
    0.9996,
  ),
  fc.integer({ min: 1, max: 999 }).map((k) => k / 1000),
  fc.double({ min: 0.0001, max: 0.9999, noNaN: true }),
);
const thresholdArb = fc.oneof(
  fc.constantFrom(0.5, 0.75, 0.8, 0.85, 0.875, 0.9, 0.95, 1),
  fc.double({ min: 0.01, max: 1, noNaN: true }),
);
const narrativeThresholdArb = fc.oneof(
  fc.constantFrom(0.3, 0.4, 0.5, 1 / 3, 2 / 3, 0.8, 1),
  fc.double({ min: 0.01, max: 1, noNaN: true }),
);
const reportingThresholdArb = fc.oneof(
  fc.integer({ min: 1, max: 100 }),
  fc.constantFrom(0.1, 17.7, 40, 59.7, 64.7, 74.8, 100),
  fc.double({ min: 0.01, max: 100, noNaN: true }),
);

const configArb: fc.Arbitrary<ScreeningConfig> = fc
  .record({
    weights: weightsArb,
    credits: fc.array(creditArb, { minLength: 6, maxLength: 6 }),
    productThreshold: thresholdArb,
    eventThreshold: thresholdArb,
    narrative: narrativeThresholdArb,
    adjacent: fc.constantFrom<ScreeningConfig['adjacentAgeGroups']>('approximate', 'no_match'),
    onsetTolerance: fc.integer({ min: 0, max: 10 }),
    otherTolerance: fc.integer({ min: 0, max: 10 }),
    conflictExtra: fc.option(fc.integer({ min: 1, max: 400 }), { nil: null }),
    penalties: fc.array(fc.integer({ min: 0, max: 60 }), { minLength: 3, maxLength: 3 }),
    reportingThreshold: reportingThresholdArb,
    minCoverage: fc.integer({ min: 0, max: 100 }),
  })
  .map((p) =>
    configWith((c) => {
      SIGNAL_IDS.forEach((id, k) => {
        c.signals[id].weight = p.weights[k] ?? 0;
      });
      const [age, products, events, onset, other, narrative] = p.credits as [
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      c.signals.ageGroup.approximateCredit = age;
      c.signals.suspectProducts.approximateCredit = products;
      c.signals.eventTerms.approximateCredit = events;
      c.signals.onsetDate.approximateCredit = onset;
      c.signals.otherDates.approximateCredit = other;
      c.signals.narrative.approximateCredit = narrative;
      c.signals.suspectProducts.approximateThreshold = p.productThreshold;
      c.signals.eventTerms.approximateThreshold = p.eventThreshold;
      c.narrativeThreshold = p.narrative;
      c.adjacentAgeGroups = p.adjacent;
      c.signals.onsetDate.toleranceDays = p.onsetTolerance;
      c.signals.onsetDate.conflictDays =
        p.conflictExtra === null ? null : p.onsetTolerance + p.conflictExtra;
      c.signals.otherDates.toleranceDays = p.otherTolerance;
      const [pa, ps, po] = p.penalties as [number, number, number];
      c.signals.ageGroup.conflictPenalty = pa;
      c.signals.sex.conflictPenalty = ps;
      c.signals.onsetDate.conflictPenalty = po;
      c.reportingThreshold = p.reportingThreshold;
      c.minEvidenceCoverage = p.minCoverage;
    }),
  );
const anyConfigArb = fc.oneof(
  { weight: 1, arbitrary: fc.constant(cfg) },
  { weight: 4, arbitrary: configArb },
);

/** Where the two records sit in the run's array, with decoy records around them. */
const layoutArb = fc.constantFrom('ab', 'ba', 'xab', 'axb', 'bxa', 'xbxa');

// ---------------------------------------------------------------------------
// The shared check: fast path against comparePair + scoreOutcomes + decideListing.

interface Counters {
  outcomes: Map<SignalOutcome, number>;
  listed: number;
  notListed: number;
  retention: number;
  shared: number;
  limited: number;
  fractional: number; // approximate credits that are not a whole number of thousandths
  shortcutWouldDiffer: number; // runs where scoring from thousandths would change a score
}
function newCounters(): Counters {
  return {
    outcomes: new Map(),
    listed: 0,
    notListed: 0,
    retention: 0,
    shared: 0,
    limited: 0,
    fractional: 0,
    shortcutWouldDiffer: 0,
  };
}

/** Score a shortcut would give from creditsThousandths (NOT the implementation's method). */
function scoreFromThousandths(
  outcomes: readonly SignalOutcome[],
  thousandths: readonly number[],
  config: ScreeningConfig,
): number {
  let sum = 0;
  SIGNAL_IDS.forEach((id: SignalId, k) => {
    const o = outcomes[k];
    const w = config.signals[id].weight;
    if (o === 'Exact_Match') sum += w * 10;
    else if (o === 'Approximate_Match') sum += Math.round((w * (thousandths[k] ?? 0)) / 100);
    else if (o === 'Conflict') sum -= (config.signals[id].conflictPenalty ?? 0) * 10;
  });
  return Math.min(Math.max(sum, 0), 1000);
}

function checkAgreement(
  a: ComparableRecord,
  b: ComparableRecord,
  decoy: ComparableRecord,
  layout: string,
  config: ScreeningConfig,
  counters: Counters,
): void {
  const records = Object.freeze([...layout].map((ch) => (ch === 'a' ? a : ch === 'b' ? b : decoy)));
  const i = layout.indexOf('a');
  const j = layout.indexOf('b');
  const before = canonicalJson(records);

  const fast = scorePairFast(records, i, j, config);

  // Detailed reference path.
  const results = comparePair(a, b, config);
  const score = scoreOutcomes(results, config);
  const listing = decideListing(score, results, config);

  // Positions.
  expect([fast.lowerIndex, fast.higherIndex]).toEqual([Math.min(i, j), Math.max(i, j)]);

  // 1, 2. Nine identical outcomes, in SIGNAL_IDS order, with the documented codes.
  expect(results.map((r) => r.signal)).toEqual([...SIGNAL_IDS]);
  expect(fast.outcomes).toBeInstanceOf(Uint8Array);
  expect(fast.outcomes.length).toBe(9);
  const decoded = decodeOutcomes(fast);
  expect(decoded).toEqual(results.map((r) => r.outcome));
  results.forEach((r, k) => {
    expect(fast.outcomes[k]).toBe(SIGNAL_OUTCOME_CODES.indexOf(r.outcome));
  });

  // 3. Credits in thousandths: Math.round(credit x 1000), within half a thousandth.
  expect(fast.creditsThousandths).toBeInstanceOf(Uint16Array);
  expect(fast.creditsThousandths.length).toBe(9);
  results.forEach((r, k) => {
    const t = fast.creditsThousandths[k] ?? -1;
    expect(t).toBe(Math.round(r.credit * 1000));
    expect(Math.abs(t / 1000 - r.credit)).toBeLessThanOrEqual(0.0005 + 1e-12);
    if (r.outcome === 'Exact_Match') expect(t).toBe(1000);
    if (r.outcome !== 'Exact_Match' && r.outcome !== 'Approximate_Match') expect(t).toBe(0);
    if (r.outcome === 'Approximate_Match' && r.credit * 1000 !== t) counters.fractional += 1;
  });

  // 4 to 7. Exact scores, coverage, and shared reference.
  expect(fast.prePenaltyTenths).toBe(score.prePenaltyTenths);
  expect(fast.similarityTenths).toBe(score.similarityTenths);
  expect(fast.coverage).toBe(score.coverage);
  expect(fast.sharedReference).toBe(listing.sharedReference);
  // Contribution totals: the detailed contributions add up to the same clamped scores.
  const contributions = SIGNAL_IDS.map((id) => score.contributionsTenths[id]);
  const sum = contributions.reduce((s, v) => s + v, 0);
  const positive = contributions.reduce((s, v) => s + Math.max(v, 0), 0);
  expect(fast.similarityTenths).toBe(Math.min(Math.max(sum, 0), 1000));
  expect(fast.prePenaltyTenths).toBe(Math.min(Math.max(positive, 0), 1000));

  // 8, 9. Identical listing and Conflict_Retention decisions (and the coverage flag).
  const compact = decideCompactListing(fast, config);
  expect(compact).toEqual({
    listed: listing.listed,
    conflictRetention: listing.conflictRetention,
    sharedReference: listing.sharedReference,
    limitedInformation: score.limitedInformation,
  });

  // 10. No unexplained rounding: scores never come from the stored thousandths.
  if (
    scoreFromThousandths(decoded, Array.from(fast.creditsThousandths), config) !==
    score.similarityTenths
  ) {
    counters.shortcutWouldDiffer += 1;
  }

  // 11. Symmetry under reversed positions.
  expect(scorePairFast(records, j, i, config)).toEqual(fast);

  // 12. Determinism, isolation of typed arrays, and unchanged inputs.
  const again = scorePairFast(records, i, j, config);
  expect(again).toEqual(fast);
  expect(again.outcomes.buffer).not.toBe(fast.outcomes.buffer);
  expect(again.creditsThousandths.buffer).not.toBe(fast.creditsThousandths.buffer);
  expect(canonicalJson(records)).toBe(before);

  for (const o of decoded) counters.outcomes.set(o, (counters.outcomes.get(o) ?? 0) + 1);
  if (listing.listed) counters.listed += 1;
  else counters.notListed += 1;
  if (listing.conflictRetention) counters.retention += 1;
  if (listing.sharedReference) counters.shared += 1;
  if (score.limitedInformation) counters.limited += 1;
}

const DECOY_ID: RecordId = 'rec_00000000-0000-4000-8000-000000000000';

describe('Property 30: Fast path and detailed path agree', () => {
  // Feature: advanced-duplicate-screening, Property 30: Fast path and detailed path agree
  // Validates: ADS-2.6, ADS-5.5, ADS-5.8
  it(
    'P30: for generated record pairs and valid configurations, scorePairFast gives the same outcomes, credits, Similarity_Score, Pre_Penalty_Score, Evidence_Coverage, shared reference, listing, and Conflict_Retention as the detailed path',
    () => {
      const counters = newCounters();
      fc.assert(
        fc.property(
          pairSidesArb,
          fc.uniqueArray(recordIdArb, { minLength: 2, maxLength: 2 }),
          anyConfigArb,
          layoutArb,
          ([sideA, sideB], [idA, idB], config, layout) => {
            const a = deepFreeze(
              record(sideA.overrides, idA as RecordId, applyAll(sideA.redact), config),
            );
            const b = deepFreeze(
              record(sideB.overrides, idB as RecordId, applyAll(sideB.redact), config),
            );
            const decoy = deepFreeze(record({}, DECOY_ID, undefined, config));
            checkAgreement(a, b, decoy, layout, config, counters);
          },
        ),
        { numRuns: NUM_RUNS },
      );
      // The generated pairs covered every Signal_Outcome and every listing branch.
      for (const o of SIGNAL_OUTCOME_CODES)
        expect(counters.outcomes.get(o) ?? 0).toBeGreaterThan(0);
      expect(counters.listed).toBeGreaterThan(0);
      expect(counters.notListed).toBeGreaterThan(0);
      expect(counters.retention).toBeGreaterThan(0);
      expect(counters.shared).toBeGreaterThan(0);
      expect(counters.limited).toBeGreaterThan(0);
      expect(counters.fractional).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 30: Fast path and detailed path agree
  // (credit-rounding boundaries). Validates: ADS-2.6, ADS-5.5, ADS-5.8
  it(
    'P30 (rounding boundaries): heavy list and composite weights with recurring credits give exactly the detailed scores, including where rounding credits to thousandths first would not',
    () => {
      const counters = newCounters();
      const LIST = ['Zentravir', 'zentravire', 'corvamib', 'corvamid', 'pellidone', 'nausea', ''];
      const listArb = fc.array(fc.constantFrom(...LIST), { minLength: 3, maxLength: 3 });
      const boundaryConfigArb = fc
        .record({
          heavy: fc.constantFrom<SignalId>(
            'suspectProducts',
            'eventTerms',
            'otherDates',
            'reporterContext',
          ),
          weight: fc.constantFrom(41, 53, 59, 67, 71, 83, 97),
          credit: fc.constantFrom(0.6, 0.55, 0.45, 0.35, 1 / 3, 2 / 3, 0.15, 0.0005, 0.0015, 0.999),
          rt: reportingThresholdArb,
        })
        .map((p) =>
          configWith((c) => {
            const others = SIGNAL_IDS.filter((id) => id !== p.heavy);
            const rest = 100 - p.weight;
            others.forEach((id, k) => {
              const share = Math.floor(rest / others.length);
              c.signals[id].weight = k === 0 ? rest - share * (others.length - 1) : share;
            });
            c.signals[p.heavy].weight = p.weight;
            for (const id of ['suspectProducts', 'eventTerms', 'otherDates'] as const) {
              c.signals[id].approximateCredit = p.credit;
            }
            c.reportingThreshold = p.rt;
          }),
        );
      fc.assert(
        fc.property(
          listArb,
          listArb,
          listArb,
          listArb,
          fc.constantFrom('2026-02-20', '2026-02-22', '2026-03-30', ''),
          fc.constantFrom('physician', 'consumer', ''),
          boundaryConfigArb,
          fc.boolean(),
          layoutArb,
          (pa, pb, ea, eb, start, qualification, config, sameReference, layout) => {
            const row = (products: string[], events: string[]) => ({
              suspect_1_name: products[0] ?? '',
              suspect_2_name: products[1] ?? '',
              suspect_3_name: products[2] ?? '',
              event_1_term: events[0] ?? '',
              event_2_term: events[1] ?? '',
              event_3_term: events[2] ?? '',
            });
            const a = deepFreeze(record(row(pa, ea), 'rec_a' as RecordId, undefined, config));
            const b = deepFreeze(
              record(
                {
                  ...row(pb, eb),
                  suspect_1_start_date: start,
                  reporter_qualification: qualification,
                  case_reference: sameReference ? 'SYN-0001' : 'SYN-0002',
                },
                'rec_b' as RecordId,
                undefined,
                config,
              ),
            );
            const decoy = deepFreeze(record({}, DECOY_ID, undefined, config));
            checkAgreement(a, b, decoy, layout, config, counters);
          },
        ),
        { numRuns: NUM_RUNS },
      );
      // Scoring from thousandths would have changed a score in some generated pairs; the
      // fast path still agreed exactly with the detailed path in every one of them.
      expect(counters.shortcutWouldDiffer).toBeGreaterThan(0);
      expect(counters.listed).toBeGreaterThan(0);
      expect(counters.notListed).toBeGreaterThan(0);
      expect(counters.fractional).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
