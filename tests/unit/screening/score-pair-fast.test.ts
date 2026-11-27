// Unit tests for scorePairFast, the compact fast path (task 6.7; design 5.7 and 5.10;
// ADS-2.6, ADS-5.5, ADS-5.8). Every row value is invented. Rows go through the real
// screenRow, mapRow, normalizeIntake, and toComparable steps; redacted values are set on
// a copy of the stored case.
//
// Expected numbers were computed by hand from design 5.3 to 5.5 and are written as
// literals (codes, credits in thousandths, scores in tenths). Default weights, in
// documented order: caseReference 10, ageGroup 10, sex 10, suspectProducts 20,
// eventTerms 20, onsetDate 12, otherDates 6, reporterContext 6, narrative 6; penalties
// ageGroup 10, sex 15, onsetDate 5; Reporting_Threshold 40; minimum coverage 50. With all
// nine signals Exact_Match the contributions are 100, 100, 100, 200, 200, 120, 60, 60, 60
// tenths (1000 in total). Every run also checks, inside `run`, that the fast path agrees
// with comparePair + scoreOutcomes + decideListing. Scores are heuristic demonstration
// scores, not probabilities.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import { SIGNAL_IDS } from '../../../src/core/config/index.ts';
import {
  COMPACT_SIGNAL_COUNT,
  SIGNAL_OUTCOME_CODES,
  comparePair,
  decideCompactListing,
  decideListing,
  decodeOutcome,
  decodeOutcomes,
  encodeOutcome,
  scoreOutcomes,
  scorePairFast,
} from '../../../src/core/screening/index.ts';
import type {
  CompactPairResult,
  ComparableRecord,
  RecordId,
  ScreeningConfig,
  SignalOutcome,
} from '../../../src/core/types.ts';
import {
  ID_HIGH,
  ID_LOW,
  REDACTED,
  cfg,
  configWith,
  record,
  type Edit,
} from '../../support/compare-pair.ts';
import { deepFreeze } from '../../support/stored-case.ts';

// Compact outcome codes, written independently of the implementation (design 5.7 order).
const E = 0; // Exact_Match
const A = 1; // Approximate_Match
const C = 2; // Conflict
const N = 3; // No_Match
const M = 4; // Missing
const U = 5; // Unknown_Stated
const X = 6; // Not_Comparable

type Row = Record<string, string>;

/** Scores a pair with the fast path and checks agreement with the detailed path. */
function run(
  a: Row = {},
  b: Row = {},
  config: ScreeningConfig = cfg,
  editA?: Edit,
  editB?: Edit,
): CompactPairResult {
  const ra = deepFreeze(record(a, ID_LOW, editA, config));
  const rb = deepFreeze(record(b, ID_HIGH, editB, config));
  const fast = scorePairFast([ra, rb], 0, 1, config);
  const results = comparePair(ra, rb, config);
  const score = scoreOutcomes(results, config);
  const listing = decideListing(score, results, config);
  expect(decodeOutcomes(fast)).toEqual(results.map((r) => r.outcome));
  expect(Array.from(fast.creditsThousandths)).toEqual(
    results.map((r) => Math.round(r.credit * 1000)),
  );
  expect([fast.similarityTenths, fast.prePenaltyTenths, fast.coverage]).toEqual([
    score.similarityTenths,
    score.prePenaltyTenths,
    score.coverage,
  ]);
  expect(decideCompactListing(fast, config)).toEqual({
    listed: listing.listed,
    conflictRetention: listing.conflictRetention,
    sharedReference: listing.sharedReference,
    limitedInformation: score.limitedInformation,
  });
  return fast;
}

function summary(r: CompactPairResult, config: ScreeningConfig = cfg) {
  return {
    codes: Array.from(r.outcomes),
    credits: Array.from(r.creditsThousandths),
    similarity: r.similarityTenths,
    prePenalty: r.prePenaltyTenths,
    coverage: r.coverage,
    ...decideCompactListing(r, config),
  };
}

const codesOf = (r: CompactPairResult) => Array.from(r.outcomes);
const creditsOf = (r: CompactPairResult) => Array.from(r.creditsThousandths);

const redactCase: Edit = (c) => {
  c.caseReference = { ...REDACTED };
};
const redactAll: Edit = (c) => {
  c.caseReference = { ...REDACTED };
  c.source.patient.age = { ...REDACTED };
  c.source.patient.sex = { ...REDACTED };
  c.source.receiptDate = { ...REDACTED };
  c.source.reporter.qualification = { ...REDACTED };
  c.source.reporter.country = { ...REDACTED };
  c.source.narrative = { ...REDACTED };
  const suspect = c.source.suspects[0];
  if (suspect) {
    suspect.name = { ...REDACTED };
    suspect.startDate = { ...REDACTED };
  }
  const event = c.source.events[0];
  if (event) {
    event.term = { ...REDACTED };
    event.onsetDate = { ...REDACTED };
  }
};

const BLANK_ALL: Row = {
  case_reference: '',
  patient_age: '',
  patient_sex: '',
  suspect_1_name: '',
  event_1_term: '',
  event_1_onset_date: '',
  receipt_date: '',
  suspect_1_start_date: '',
  reporter_qualification: '',
  reporter_country: '',
  narrative: '',
};
const UNKNOWN_ALL: Row = Object.fromEntries(Object.keys(BLANK_ALL).map((k) => [k, 'unknown']));

// Rows of design 5.6 (the same invented rows as worked-examples.test.ts).
const EXAMPLE_2_A: Row = { narrative: 'patient developed a generalised rash two days after dose' };
const EXAMPLE_2_B: Row = {
  case_reference: 'SYN-0002',
  suspect_1_name: 'zentravire',
  event_1_term: 'Rash, generalised',
  event_1_onset_date: '2026-02-24',
  narrative: 'patient developed a generalised rash later after dose',
};
const EXAMPLE_3_B: Row = {
  case_reference: 'SYN-0002',
  patient_age: '70',
  patient_sex: 'male',
  event_1_onset_date: '2026-04-23',
  receipt_date: '2026-06-01',
  suspect_1_start_date: '2026-05-01',
  reporter_qualification: 'consumer',
  reporter_country: 'XB',
  narrative: 'itching noted on both legs',
};
const EXAMPLE_4_B: Row = {
  case_reference: 'SYN-0002',
  patient_age: '',
  patient_sex: '',
  event_1_onset_date: '',
  receipt_date: '',
  suspect_1_start_date: '',
  reporter_qualification: '',
  reporter_country: '',
  narrative: '',
};
const EXAMPLE_6_B: Row = {
  ...EXAMPLE_3_B,
  event_1_term: 'headache',
  event_1_onset_date: '2026-09-30',
  receipt_date: '2026-07-01',
  suspect_1_start_date: '2026-06-01',
};

/** Rounding configuration: suspect-product weight 53; others 5, 5, 5, 10, 10, 4, 4, 4. */
const ROUNDING_CFG = configWith((c) => {
  c.signals.caseReference.weight = 5;
  c.signals.ageGroup.weight = 5;
  c.signals.sex.weight = 5;
  c.signals.suspectProducts.weight = 53;
  c.signals.eventTerms.weight = 10;
  c.signals.onsetDate.weight = 10;
  c.signals.otherDates.weight = 4;
  c.signals.reporterContext.weight = 4;
  c.signals.narrative.weight = 4;
});
const THREE_SUSPECTS: Row = { suspect_2_name: 'corvamib', suspect_3_name: 'pellidone' };

describe('scorePairFast: outcome categories (tests 1 to 3)', () => {
  it('1. nine Exact_Match outcomes give 100 points, full coverage, and a shared reference', () => {
    expect(summary(run())).toEqual({
      codes: [E, E, E, E, E, E, E, E, E],
      credits: [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
      similarity: 1000,
      prePenalty: 1000,
      coverage: 100,
      listed: true,
      conflictRetention: false,
      sharedReference: true,
      limitedInformation: false,
    });
  });

  it('2a. nine blank signals give nine Missing outcomes, no points, and no listing', () => {
    expect(summary(run({}, BLANK_ALL))).toEqual({
      codes: [M, M, M, M, M, M, M, M, M],
      credits: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      similarity: 0,
      prePenalty: 0,
      coverage: 0,
      listed: false,
      conflictRetention: false,
      sharedReference: false,
      limitedInformation: true,
    });
  });

  it('2b. nine values stated as unknown give nine Unknown_Stated outcomes', () => {
    const r = run({}, UNKNOWN_ALL);
    expect(codesOf(r)).toEqual([U, U, U, U, U, U, U, U, U]);
    expect([r.similarityTenths, r.prePenaltyTenths, r.coverage]).toEqual([0, 0, 0]);
  });

  it('2c. nine redacted signals give nine Not_Comparable outcomes, never matching evidence', () => {
    const r = run({}, {}, cfg, undefined, redactAll);
    expect(codesOf(r)).toEqual([X, X, X, X, X, X, X, X, X]);
    expect(creditsOf(r)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect([r.similarityTenths, r.prePenaltyTenths, r.coverage, r.sharedReference]).toEqual([
      0,
      0,
      0,
      false,
    ]);
  });

  it('2d. absent-information precedence: redacted before blank before unknown', () => {
    // A: case reference redacted; B: blank. Redacted wins: Not_Comparable.
    expect(codesOf(run({}, { case_reference: '' }, cfg, redactCase))[0]).toBe(X);
    // A: blank sex; B: unknown sex. Blank wins: Missing.
    expect(codesOf(run({ patient_sex: '' }, { patient_sex: 'unknown' }))[2]).toBe(M);
  });

  it('3. one pair with all seven Signal_Outcomes', () => {
    const r = run(
      {},
      {
        patient_age: '70', // 18 to <45 against 65 and over: Conflict
        patient_sex: '', // Missing
        suspect_1_name: 'zentravire', // Levenshtein 0.9: Approximate_Match
        event_1_term: 'headache', // No_Match
        event_1_onset_date: 'unknown', // Unknown_Stated
        receipt_date: '04/03/2026', // not readable
        suspect_1_start_date: '', // blank -> otherDates Not_Comparable
      },
    );
    // 100 - 100 + 0 + 120 + 0 + 0 + 0 + 60 + 60 = 240; positive terms 340;
    // coverage 10 + 10 + 20 + 20 + 6 + 6 = 72.
    expect(summary(r)).toEqual({
      codes: [E, C, M, A, N, U, X, E, E],
      credits: [1000, 0, 0, 600, 0, 0, 0, 1000, 1000],
      similarity: 240,
      prePenalty: 340,
      coverage: 72,
      listed: true, // shared case reference
      conflictRetention: false, // PrePenalty 34 < 40
      sharedReference: true,
      limitedInformation: false,
    });
    expect(new Set(codesOf(r)).size).toBe(7);
  });
});

describe('scorePairFast: case reference, age group, and sex (tests 4 to 7)', () => {
  it('4. an exact case reference with conflicting age group and sex', () => {
    // 100 - 100 - 150 + 200 + 200 + 120 + 60 + 60 + 60 = 550; positive 800.
    expect(summary(run({}, { patient_age: '70', patient_sex: 'male' }))).toMatchObject({
      codes: [E, C, C, E, E, E, E, E, E],
      similarity: 550,
      prePenalty: 800,
      coverage: 100,
      sharedReference: true,
      listed: true,
      conflictRetention: false,
    });
  });

  it('5. different case references with every other signal matching', () => {
    expect(summary(run({}, { case_reference: 'SYN-0002' }))).toMatchObject({
      codes: [N, E, E, E, E, E, E, E, E],
      credits: [0, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
      similarity: 900,
      prePenalty: 900,
      coverage: 100,
      sharedReference: false,
      listed: true,
    });
  });

  it('6. age-group boundaries, adjacent groups, and the no_match setting', () => {
    // 17 (12 to <18) and 18 (18 to <45) are adjacent: credit 0.5, 5 points.
    expect(summary(run({ patient_age: '17' }, { patient_age: '18' }))).toMatchObject({
      codes: [E, A, E, E, E, E, E, E, E],
      credits: [1000, 500, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
      similarity: 950,
      prePenalty: 950,
    });
    // 44 and 45 are adjacent; 17 and 45 are two groups apart: Conflict (-10).
    expect(codesOf(run({ patient_age: '44' }, { patient_age: '45' }))[1]).toBe(A);
    expect(summary(run({ patient_age: '17' }, { patient_age: '45' }))).toMatchObject({
      similarity: 800,
      prePenalty: 900,
    });
    // 23 months (under 2 years) and 24 months (2 years) are adjacent groups.
    const months = { patient_age_unit: 'months' };
    expect(
      codesOf(run({ ...months, patient_age: '23' }, { ...months, patient_age: '24' }))[1],
    ).toBe(A);
    const noMatch = configWith((c) => (c.adjacentAgeGroups = 'no_match'));
    expect(
      summary(run({ patient_age: '17' }, { patient_age: '18' }, noMatch), noMatch),
    ).toMatchObject({ similarity: 900, prePenalty: 900, coverage: 100 });
    expect(codesOf(run({ patient_age: '17' }, { patient_age: '18' }, noMatch))[1]).toBe(N);
  });

  it('7. controlled sex values: different stated values conflict; other values are not comparable', () => {
    expect(summary(run({}, { patient_sex: 'male' }))).toMatchObject({
      similarity: 750,
      prePenalty: 900,
    });
    expect(codesOf(run({}, { patient_sex: 'male' }))[2]).toBe(C);
    expect(codesOf(run({}, { patient_sex: 'FEMALE' }))[2]).toBe(E);
    const outside = run({}, { patient_sex: 'other' });
    expect(codesOf(outside)[2]).toBe(X);
    expect([outside.similarityTenths, outside.coverage]).toEqual([900, 90]);
  });
});

describe('scorePairFast: list signals (tests 8 to 11)', () => {
  it('8. one-to-one product pairing: one item cannot match two items', () => {
    // A: Zentravir twice; B: Zentravir once. 1 exact pair / max(2, 1) = 0.5 -> 10 points.
    const r = run({ suspect_2_name: 'Zentravir' }, {});
    expect(codesOf(r)[3]).toBe(A);
    expect(creditsOf(r)[3]).toBe(500);
    expect(r.similarityTenths).toBe(900);
  });

  it('9. approximate product spelling at and below the 0.85 threshold', () => {
    // zentravire: distance 1 of 10 -> 0.9: credit 0.6, 12 points.
    const near = run({}, { suspect_1_name: 'zentravire' });
    expect([codesOf(near)[3], creditsOf(near)[3], near.similarityTenths]).toEqual([A, 600, 920]);
    // zentravirxx: 9 of 11 -> 0.818: No_Match.
    const far = run({}, { suspect_1_name: 'zentravirxx' });
    expect([codesOf(far)[3], creditsOf(far)[3], far.similarityTenths, far.coverage]).toEqual([
      N,
      0,
      800,
      100,
    ]);
  });

  it('10. unavailable product positions are left out of the denominator and never match', () => {
    const redactThird: Edit = (c) => {
      const s = c.source.suspects[2];
      if (s) s.name = { ...REDACTED };
    };
    // A: Zentravir, unknown, redacted; B: Zentravir. Usable 1 and 1: Exact_Match.
    const r = run({ suspect_2_name: 'unknown', suspect_3_name: 'pellidone' }, {}, cfg, redactThird);
    expect([codesOf(r)[3], creditsOf(r)[3], r.similarityTenths]).toEqual([E, 1000, 1000]);
    // A: Zentravir, Corvamib, unknown; B: Zentravir. 1 / max(2, 1) = 0.5.
    const half = run({ suspect_2_name: 'Corvamib', suspect_3_name: 'unknown' }, {});
    expect([codesOf(half)[3], creditsOf(half)[3], half.similarityTenths]).toEqual([A, 500, 900]);
  });

  it('11. event terms with exact, approximate, and unmatched items', () => {
    // exact "rash generalised", approximate headache/headach (7/8 = 0.875), and
    // nausea/dizziness unmatched: (1 + 0.6) / 3 = 0.5333 -> 533 thousandths;
    // round(20 x 0.5333 x 10) = round(106.67) = 107 tenths.
    const r = run(
      { event_2_term: 'headache', event_3_term: 'nausea' },
      { event_1_term: 'rash, generalised', event_2_term: 'headach', event_3_term: 'dizziness' },
    );
    expect([codesOf(r)[4], creditsOf(r)[4]]).toEqual([A, 533]);
    expect([r.similarityTenths, r.prePenaltyTenths]).toEqual([907, 907]);
  });
});

describe('scorePairFast: narrative and dates (tests 12 to 17)', () => {
  it('12. narrative Jaccard overlap exactly at and just below the 0.5 threshold', () => {
    // 2 shared words of 4: 0.5 -> Approximate, 0.6 x 6 = 3.6 points.
    const at = run({ narrative: 'rash arm itch' }, { narrative: 'rash arm pain' });
    expect([codesOf(at)[8], creditsOf(at)[8], at.similarityTenths]).toEqual([A, 600, 976]);
    // 2 of 5: 0.4 -> No_Match.
    const below = run({ narrative: 'rash arm itch' }, { narrative: 'rash arm pain sore' });
    expect([codesOf(below)[8], below.similarityTenths]).toEqual([N, 940]);
  });

  it('13. complete onset dates within and beyond tolerance and the conflict rule', () => {
    const at = (date: string) => run({}, { event_1_onset_date: date });
    // 3 days: Approximate, 0.6 x 12 = 7.2 points.
    expect([codesOf(at('2026-02-25'))[5], at('2026-02-25').similarityTenths]).toEqual([A, 952]);
    expect([codesOf(at('2026-02-26'))[5], at('2026-02-26').similarityTenths]).toEqual([N, 880]);
    // 180 days: No_Match; 181 days: Conflict (-5).
    expect([codesOf(at('2026-08-21'))[5], at('2026-08-21').similarityTenths]).toEqual([N, 880]);
    expect(summary(at('2026-08-22'))).toMatchObject({ similarity: 830, prePenalty: 880 });
    expect(codesOf(at('2026-08-22'))[5]).toBe(C);
  });

  it('14. partial onset dates are compared at the shared precision and never conflict', () => {
    const r = (a: string, b: string) => run({ event_1_onset_date: a }, { event_1_onset_date: b });
    expect([
      codesOf(r('2026-02', '2026-02-22'))[5],
      r('2026-02', '2026-02-22').similarityTenths,
    ]).toEqual([A, 952]);
    expect(codesOf(r('2026-02', '2026-02'))[5]).toBe(E);
    expect(codesOf(r('2026', '2026-05'))[5]).toBe(A);
    // February ends 2 days before 2026-03-02: could be within 3 days or not.
    const unresolved = r('2026-02', '2026-03-02');
    expect([codesOf(unresolved)[5], unresolved.similarityTenths, unresolved.coverage]).toEqual([
      X,
      880,
      88,
    ]);
    const apart = r('2026-02', '2026-03-10');
    expect([codesOf(apart)[5], apart.coverage]).toEqual([N, 100]);
    expect(codesOf(r('2025', '2026-08-30'))[5]).toBe(N);
  });

  it('15. mixed readable and redacted onset positions: earliest readable date only', () => {
    const redactFirstOnset: Edit = (c) => {
      const e = c.source.events[0];
      if (e) e.onsetDate = { ...REDACTED };
    };
    // A: onset 1 redacted, onset 2 readable 2026-02-22; B: 2026-02-22. Onset Exact; the
    // events are 1 exact of 2 usable (0.5, 10 points).
    const r = run(
      { event_2_term: 'headache', event_2_onset_date: '2026-02-22' },
      {},
      cfg,
      redactFirstOnset,
    );
    expect([codesOf(r)[5], codesOf(r)[4], r.similarityTenths]).toEqual([E, A, 900]);
    const none = run({}, {}, cfg, redactFirstOnset);
    expect([codesOf(none)[5], none.similarityTenths, none.coverage]).toEqual([X, 880, 88]);
  });

  it('16. other dates: composite credit and sub-attribute availability', () => {
    // receipt same, start date 2 days apart: (1 + 0.6) / 2 = 0.8 -> 4.8 points.
    const r = run({}, { suspect_1_start_date: '2026-02-22' });
    expect([codesOf(r)[6], creditsOf(r)[6], r.similarityTenths]).toEqual([A, 800, 988]);
    const oneLeft = run({}, { receipt_date: '' });
    expect([codesOf(oneLeft)[6], creditsOf(oneLeft)[6], oneLeft.similarityTenths]).toEqual([
      E,
      1000,
      1000,
    ]);
    const none = run({}, { receipt_date: '', suspect_1_start_date: '' });
    expect([codesOf(none)[6], none.similarityTenths, none.coverage]).toEqual([M, 940, 94]);
    const blankBeforeUnknown = run({}, { receipt_date: 'unknown', suspect_1_start_date: '' });
    expect(codesOf(blankBeforeUnknown)[6]).toBe(M);
  });

  it('17. reporter context: composite credit and sub-attribute availability', () => {
    const r = run({}, { reporter_qualification: 'consumer' });
    expect([codesOf(r)[7], creditsOf(r)[7], r.similarityTenths]).toEqual([A, 500, 970]);
    const oneLeft = run({}, { reporter_qualification: '' });
    expect([codesOf(oneLeft)[7], oneLeft.similarityTenths]).toEqual([E, 1000]);
    const none = run({}, { reporter_qualification: '', reporter_country: '' });
    expect([codesOf(none)[7], none.similarityTenths, none.coverage]).toEqual([M, 940, 94]);
  });
});

describe('scorePairFast: scores, coverage, and listing (tests 18 to 22)', () => {
  it('18. non-default weights applied to the near-duplicate rows of Example 2', () => {
    const weights = configWith((c) => {
      c.signals.caseReference.weight = 5;
      c.signals.ageGroup.weight = 15;
      c.signals.sex.weight = 5;
      c.signals.suspectProducts.weight = 25;
      c.signals.eventTerms.weight = 15;
      c.signals.onsetDate.weight = 10;
      c.signals.otherDates.weight = 10;
      c.signals.reporterContext.weight = 5;
      c.signals.narrative.weight = 10;
    });
    // 0 + 150 + 50 + 150 + 150 + 60 + 100 + 50 + 60 = 770.
    expect(summary(run(EXAMPLE_2_A, EXAMPLE_2_B, weights), weights)).toMatchObject({
      codes: [N, E, E, A, E, A, E, E, A],
      similarity: 770,
      prePenalty: 770,
      coverage: 100,
    });
  });

  it('19. negative contributions are clamped at 0 and never lower the pre-penalty score', () => {
    // Example 6: 0 - 100 - 150 + 200 + 0 - 50 + 0 + 0 + 0 = -100 -> 0; PrePenalty 20.
    expect(summary(run({}, EXAMPLE_6_B))).toEqual({
      codes: [N, C, C, E, N, C, N, N, N],
      credits: [0, 0, 0, 1000, 0, 0, 0, 0, 0],
      similarity: 0,
      prePenalty: 200,
      coverage: 100,
      listed: false,
      conflictRetention: false,
      sharedReference: false,
      limitedInformation: false,
    });
    // A penalty of 100 points on sex: 900 - 1000 -> 0, but PrePenalty 90 keeps it listed.
    const heavy = configWith((c) => (c.signals.sex.conflictPenalty = 100));
    expect(summary(run({}, { patient_sex: 'male' }, heavy), heavy)).toMatchObject({
      similarity: 0,
      prePenalty: 900,
      listed: true,
      conflictRetention: true,
    });
  });

  it('20. Evidence_Coverage counts compared signals only (Example 4)', () => {
    // 20 + 20 + 10 (caseReference No_Match counts) = 50: not limited.
    expect(summary(run({}, EXAMPLE_4_B))).toMatchObject({
      codes: [N, M, M, E, E, M, M, M, M],
      similarity: 400,
      prePenalty: 400,
      coverage: 50,
      limitedInformation: false,
      listed: true,
    });
    expect(summary(run({}, { ...EXAMPLE_4_B, case_reference: '' }))).toMatchObject({
      coverage: 40,
      limitedInformation: true,
      listed: true,
    });
  });

  it('21. a shared case reference is listed below the Reporting_Threshold', () => {
    const r = run({}, { ...BLANK_ALL, case_reference: 'SYN-0001' });
    expect(summary(r)).toEqual({
      codes: [E, M, M, M, M, M, M, M, M],
      credits: [1000, 0, 0, 0, 0, 0, 0, 0, 0],
      similarity: 100,
      prePenalty: 100,
      coverage: 10,
      listed: true,
      conflictRetention: false,
      sharedReference: true,
      limitedInformation: true,
    });
  });

  it('22. Conflict_Retention when the score after penalties is below the threshold (Example 3)', () => {
    expect(summary(run({}, EXAMPLE_3_B))).toEqual({
      codes: [N, C, C, E, E, N, N, N, N],
      credits: [0, 0, 0, 1000, 1000, 0, 0, 0, 0],
      similarity: 150,
      prePenalty: 400,
      coverage: 100,
      listed: true,
      conflictRetention: true,
      sharedReference: false,
      limitedInformation: false,
    });
  });
});

describe('scorePairFast: numerical boundaries (tests 23 to 25)', () => {
  it('23a. a recurring credit of 1/3 is not rounded to thousandths before scoring', () => {
    // round(53 x 1/3 x 10) = round(176.67) = 177 tenths. From 0.333 it would be
    // round(176.49) = 176. Others: 50 + 50 + 50 + 100 + 100 + 40 + 40 + 40 = 470.
    const r = run(THREE_SUSPECTS, {}, ROUNDING_CFG);
    expect([codesOf(r)[3], creditsOf(r)[3]]).toEqual([A, 333]);
    expect([r.similarityTenths, r.prePenaltyTenths]).toEqual([647, 647]);
    expect(Math.round((53 * creditsOf(r)[3]!) / 100)).toBe(176); // the rounding a shortcut would give
  });

  it('23b. a recurring credit of 2/3 is not rounded to thousandths before scoring', () => {
    // round(53 x 2/3 x 10) = round(353.33) = 353; from 0.667 it would be round(353.51) = 354.
    const r = run(THREE_SUSPECTS, { suspect_2_name: 'corvamib' }, ROUNDING_CFG);
    expect([codesOf(r)[3], creditsOf(r)[3]]).toEqual([A, 667]);
    expect(r.similarityTenths).toBe(470 + 353);
    expect(Math.round((53 * creditsOf(r)[3]!) / 100)).toBe(354);
  });

  it('23c. a contribution of exactly x.5 tenths rounds half up, as in scoreOutcomes', () => {
    const tie = configWith((c) => {
      c.signals.eventTerms.weight = 3;
      c.signals.eventTerms.approximateCredit = 0.5;
      c.signals.narrative.weight = 23;
    });
    // events: 1 approximate (headache/headach) of 2 usable: 0.5 x 1 / 2 = 0.25;
    // 3 x 0.25 x 10 = 7.5 -> 8. Others: 100 + 100 + 100 + 200 + 120 + 60 + 60 + 230 = 970.
    const r = run(
      { event_1_term: 'headache', event_2_term: 'nausea' },
      { event_1_term: 'headach' },
      tie,
    );
    expect([codesOf(r)[4], creditsOf(r)[4], r.similarityTenths]).toEqual([A, 250, 978]);
  });

  it('23d. a very small approximate credit is stored as 0 thousandths but keeps its outcome code', () => {
    const tiny = configWith((c) => (c.signals.suspectProducts.approximateCredit = 0.001));
    // 0.001 x 1 / 3 = 0.00033: 0 thousandths, round(20 x 0.00033 x 10) = 0 tenths.
    const r = run(
      { suspect_1_name: 'zentravire', suspect_2_name: 'corvamib', suspect_3_name: 'pellidone' },
      {},
      tiny,
    );
    expect([codesOf(r)[3], creditsOf(r)[3], r.similarityTenths, r.coverage]).toEqual([
      A,
      0,
      800,
      100,
    ]);
  });

  it('23e. an approximate credit just below 1 is stored as 1000 thousandths but stays Approximate_Match', () => {
    const nearOne = configWith((c) => (c.signals.narrative.approximateCredit = 0.9996));
    // round(6 x 0.9996 x 10) = round(59.976) = 60.
    const r = run({ narrative: 'rash arm itch' }, { narrative: 'rash arm pain' }, nearOne);
    expect([codesOf(r)[8], creditsOf(r)[8], r.similarityTenths]).toEqual([A, 1000, 1000]);
  });

  it('24. distinct adjacent values around configured thresholds', () => {
    const threshold = (t: number) =>
      configWith((c) => (c.signals.suspectProducts.approximateThreshold = t));
    // zentravire has similarity 0.9 exactly.
    expect(codesOf(run({}, { suspect_1_name: 'zentravire' }, threshold(0.9)))[3]).toBe(A);
    expect(codesOf(run({}, { suspect_1_name: 'zentravire' }, threshold(0.91)))[3]).toBe(N);
    const narrative = (t: number) => configWith((c) => (c.narrativeThreshold = t));
    expect(
      codesOf(
        run({ narrative: 'rash arm itch' }, { narrative: 'rash arm pain' }, narrative(0.51)),
      )[8],
    ).toBe(N);
    // Score 59.7 points (647 - 50 for a different case reference) against RT 59.7 and 59.8.
    const rt = (value: number) =>
      configWith((c) => {
        Object.assign(c, structuredClone(ROUNDING_CFG));
        c.reportingThreshold = value;
      });
    const b = { case_reference: 'SYN-0002' };
    const at = run(THREE_SUSPECTS, b, rt(59.7));
    expect([at.similarityTenths, decideCompactListing(at, rt(59.7)).listed]).toEqual([597, true]);
    const above = run(THREE_SUSPECTS, b, rt(59.8));
    expect(decideCompactListing(above, rt(59.8)).listed).toBe(false);
    // Tolerance 0: one day apart is No_Match; identical dates are Exact.
    const exactDays = configWith((c) => (c.signals.onsetDate.toleranceDays = 0));
    expect(codesOf(run({}, { event_1_onset_date: '2026-02-23' }, exactDays))[5]).toBe(N);
  });

  it('25. other valid configurations: conflict rule off and changed penalties', () => {
    const off = configWith((c) => (c.signals.onsetDate.conflictDays = null));
    expect(codesOf(run({}, { event_1_onset_date: '2026-12-30' }, off))[5]).toBe(N);
    const penalties = configWith((c) => {
      c.signals.ageGroup.conflictPenalty = 0;
      c.signals.onsetDate.conflictPenalty = 7;
    });
    // age Conflict with penalty 0, onset Conflict -7: 1000 - 100 - 120 - 70 = 710; positive 780.
    const r = run({}, { patient_age: '70', event_1_onset_date: '2026-12-30' }, penalties);
    expect(summary(r, penalties)).toMatchObject({
      codes: [E, C, E, E, E, C, E, E, E],
      similarity: 710,
      prePenalty: 780,
    });
  });
});

describe('scorePairFast: encoding, indices, and invariants (tests 26 to 30)', () => {
  it('26. outcome codes encode and decode the seven Signal_Outcomes reversibly', () => {
    const table: [SignalOutcome, number][] = [
      ['Exact_Match', 0],
      ['Approximate_Match', 1],
      ['Conflict', 2],
      ['No_Match', 3],
      ['Missing', 4],
      ['Unknown_Stated', 5],
      ['Not_Comparable', 6],
    ];
    expect([...SIGNAL_OUTCOME_CODES]).toEqual(table.map(([o]) => o));
    for (const [outcome, code] of table) {
      expect(encodeOutcome(outcome)).toBe(code);
      expect(decodeOutcome(code)).toBe(outcome);
    }
    for (const bad of [7, -1, 1.5, Number.NaN, 255])
      expect(() => decodeOutcome(bad)).toThrow(RangeError);
    expect(() => encodeOutcome('Probable_Match' as SignalOutcome)).toThrow(RangeError);
    expect(() => decodeOutcomes({ outcomes: new Uint8Array(8) })).toThrow(RangeError);
    expect(() => decodeOutcomes({ outcomes: Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 9) })).toThrow(
      RangeError,
    );
  });

  it('27. typed arrays have nine entries in SIGNAL_IDS order and valid numeric bounds', () => {
    const r = run({}, { suspect_1_name: 'zentravire', patient_sex: 'male' });
    expect(COMPACT_SIGNAL_COUNT).toBe(9);
    expect(SIGNAL_IDS).toEqual([
      'caseReference',
      'ageGroup',
      'sex',
      'suspectProducts',
      'eventTerms',
      'onsetDate',
      'otherDates',
      'reporterContext',
      'narrative',
    ]);
    expect(r.outcomes).toBeInstanceOf(Uint8Array);
    expect(r.creditsThousandths).toBeInstanceOf(Uint16Array);
    expect([r.outcomes.length, r.creditsThousandths.length]).toEqual([9, 9]);
    expect(codesOf(r).every((c) => c >= 0 && c <= 6)).toBe(true);
    expect(creditsOf(r).every((c) => c >= 0 && c <= 1000)).toBe(true);
    for (const v of [r.similarityTenths, r.prePenaltyTenths]) {
      expect(Number.isInteger(v) && v >= 0 && v <= 1000).toBe(true);
    }
    expect(Number.isInteger(r.coverage) && r.coverage >= 0 && r.coverage <= 100).toBe(true);
    expect(Object.keys(r).sort()).toEqual([
      'coverage',
      'creditsThousandths',
      'higherIndex',
      'lowerIndex',
      'outcomes',
      'prePenaltyTenths',
      'sharedReference',
      'similarityTenths',
    ]);
  });

  const ID_DECOY_1: RecordId = 'rec_00000000-0000-4000-8000-000000000001';
  const ID_DECOY_2: RecordId = 'rec_00000000-0000-4000-8000-00000000000f';

  function decoys() {
    const a = deepFreeze(record({}, ID_LOW));
    const b = deepFreeze(record({ patient_sex: 'male', suspect_1_name: 'zentravire' }, ID_HIGH));
    const d1 = deepFreeze(record({ ...BLANK_ALL }, ID_DECOY_1));
    const d2 = deepFreeze(record({ case_reference: 'SYN-0009', patient_age: '3' }, ID_DECOY_2));
    return { a, b, d1, d2 };
  }

  it('28. positions are attributed to the right records and are not Record_IDs', () => {
    const { a, b, d1, d2 } = decoys();
    const alone = scorePairFast([a, b], 0, 1, cfg);
    // Higher Record_ID at position 1, lower at position 3: indices follow positions.
    const records = [d1, b, d2, a, d1];
    const placed = scorePairFast(records, 1, 3, cfg);
    expect([placed.lowerIndex, placed.higherIndex]).toEqual([1, 3]);
    expect(records[placed.lowerIndex]?.recordId).toBe(ID_HIGH);
    expect({ ...placed, lowerIndex: 0, higherIndex: 1 }).toEqual(alone);
    // A different pair of the same array gives that pair's own result.
    const other = scorePairFast(records, 0, 2, cfg);
    expect(other).not.toEqual(placed);
    expect(codesOf(other)).toEqual(codesOf(scorePairFast([d1, d2], 0, 1, cfg)));
  });

  it('29. reversed argument order gives an identical result', () => {
    const { a, b, d1 } = decoys();
    const records = [b, d1, a];
    expect(scorePairFast(records, 2, 0, cfg)).toEqual(scorePairFast(records, 0, 2, cfg));
    expect(scorePairFast([b, a], 0, 1, cfg)).toEqual(scorePairFast([a, b], 0, 1, cfg));
  });

  it('30. repeated calls are identical, inputs are unchanged, and typed arrays are not shared', () => {
    const { a, b } = decoys();
    const records = Object.freeze([a, b]);
    const before = canonicalJson([a, b]);
    const config = deepFreeze(structuredClone(cfg));
    const first = scorePairFast(records, 0, 1, config);
    const second = scorePairFast(records, 0, 1, config);
    expect(second).toEqual(first);
    expect(second.outcomes.buffer).not.toBe(first.outcomes.buffer);
    expect(second.creditsThousandths.buffer).not.toBe(first.creditsThousandths.buffer);
    expect(first.outcomes.buffer).not.toBe(first.creditsThousandths.buffer);
    first.outcomes[0] = 6;
    first.creditsThousandths[0] = 0;
    expect([second.outcomes[0], second.creditsThousandths[0]]).toEqual([E, 1000]);
    expect(scorePairFast(records, 0, 1, config)).toEqual(second);
    expect(canonicalJson([a, b])).toBe(before);
  });

  it('refuses invalid positions, the same record twice, missing records, and malformed configurations', () => {
    const { a, b } = decoys();
    const records = [a, b];
    expect(() => scorePairFast(records, 0, 0, cfg)).toThrow(/never compared with itself/);
    expect(() => scorePairFast(records, 0, 2, cfg)).toThrow(RangeError);
    expect(() => scorePairFast(records, -1, 1, cfg)).toThrow(RangeError);
    expect(() => scorePairFast(records, 0.5, 1, cfg)).toThrow(RangeError);
    expect(() => scorePairFast(records, Number.NaN, 1, cfg)).toThrow(RangeError);
    expect(() => scorePairFast([], 0, 1, cfg)).toThrow(RangeError);
    expect(() => scorePairFast('x' as unknown as ComparableRecord[], 0, 1, cfg)).toThrow(TypeError);
    const sparse = [a, undefined] as unknown as ComparableRecord[];
    expect(() => scorePairFast(sparse, 0, 1, cfg)).toThrow(
      /no usable comparable record at position 1/,
    );
    const noSignal = [
      a,
      { ...b, signals: { ...b.signals, narrative: undefined } },
    ] as unknown as ComparableRecord[];
    expect(() => scorePairFast(noSignal, 0, 1, cfg)).toThrow(TypeError);
    const sameId = [a, { ...b, recordId: ID_LOW }];
    expect(() => scorePairFast(sameId, 0, 1, cfg)).toThrow(/same Record_ID/);
    const noWeight = structuredClone(cfg) as unknown as { signals: Record<string, unknown> };
    noWeight.signals.narrative = {};
    expect(() => scorePairFast(records, 0, 1, noWeight as unknown as ScreeningConfig)).toThrow(
      /usable weight/,
    );
    const noPenalty = structuredClone(cfg);
    delete noPenalty.signals.sex.conflictPenalty;
    const conflicting = [a, deepFreeze(record({ patient_sex: 'male' }, ID_HIGH))];
    expect(() => scorePairFast(conflicting, 0, 1, noPenalty)).toThrow(/conflict penalty/);
    const noCredit = structuredClone(cfg);
    delete noCredit.signals.suspectProducts.approximateThreshold;
    expect(() => scorePairFast(records, 0, 1, noCredit)).toThrow(/approximateThreshold/);
  });
});

describe('scorePairFast: privacy and boundaries (tests 31 and 32)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('31. returns no text, no Source_Data, and no Comparison_Value; errors contain no Source_Data', () => {
    const narrative = 'distinctive invented narrative wording qwzx';
    const a = deepFreeze(record({ narrative, suspect_1_name: 'Zentravir' }, ID_LOW));
    const b = deepFreeze(record({ narrative: 'other words' }, ID_HIGH, redactCase));
    const r = scorePairFast([a, b], 0, 1, cfg);
    for (const value of Object.values(r)) {
      expect(['number', 'boolean'].includes(typeof value) || ArrayBuffer.isView(value)).toBe(true);
    }
    const flat = JSON.stringify({
      ...r,
      outcomes: Array.from(r.outcomes),
      creditsThousandths: Array.from(r.creditsThousandths),
    });
    for (const text of ['qwzx', 'zentravir', 'REDACTED', 'SYN', 'female', 'rec_']) {
      expect(flat.toLowerCase()).not.toContain(text.toLowerCase());
    }
    const messages: string[] = [];
    const attempts = [
      () => scorePairFast([a, b], 1, 1, cfg),
      () => scorePairFast([a, { ...b, recordId: ID_LOW }], 0, 1, cfg),
      () => scorePairFast([a, b], 0, 1, { ...cfg, signals: {} } as unknown as ScreeningConfig),
    ];
    for (const attempt of attempts) {
      try {
        attempt();
      } catch (error) {
        messages.push(String((error as Error).message));
      }
    }
    expect(messages).toHaveLength(3);
    for (const m of messages) {
      expect(m).not.toContain('qwzx');
      expect(m).not.toContain('rec_');
      expect(m.toLowerCase()).not.toContain('zentravir');
    }
  });

  it('32. writes nothing to the console and calls no network function', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      run({}, EXAMPLE_3_B);
      run({}, BLANK_ALL);
    } finally {
      vi.unstubAllGlobals();
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('32b. the fast-path module uses no clock, randomness, storage, network, worker, or console', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const source = readFileSync(path.join(root, 'src/core/screening/fast.ts'), 'utf8');
    const code = source
      .split('\n')
      .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
      .join('\n');
    for (const forbidden of [
      'console.',
      'fetch(',
      'XMLHttpRequest',
      'indexedDB',
      'localStorage',
      'sessionStorage',
      'Date',
      'Math.random',
      'crypto',
      'postMessage',
      'performance.',
      'setTimeout',
    ]) {
      expect(code).not.toContain(forbidden);
    }
    expect(source).not.toMatch(/from '\.\.\/\.\.\/(ui|storage|services|workers)/);
  });
});

describe('scorePairFast: design 5.6 worked examples end to end (test 33)', () => {
  it('Example 1: identical rows give 100 points', () => {
    expect(summary(run())).toMatchObject({ similarity: 1000, prePenalty: 1000, coverage: 100 });
  });

  it('Example 2: near-duplicate rows give 74.8 points', () => {
    // 0 + 10 + 10 + 12 + 20 + 7.2 + 6 + 6 + 3.6 = 74.8
    expect(summary(run(EXAMPLE_2_A, EXAMPLE_2_B))).toEqual({
      codes: [N, E, E, A, E, A, E, E, A],
      credits: [0, 1000, 1000, 600, 1000, 600, 1000, 1000, 600],
      similarity: 748,
      prePenalty: 748,
      coverage: 100,
      listed: true,
      conflictRetention: false,
      sharedReference: false,
      limitedInformation: false,
    });
  });

  it('Example 3: two conflicts, retained at 15 points (PrePenalty 40)', () => {
    expect(summary(run({}, EXAMPLE_3_B))).toMatchObject({
      similarity: 150,
      prePenalty: 400,
      listed: true,
      conflictRetention: true,
    });
  });

  it('Example 4: limited information, coverage 50 is not flagged', () => {
    expect(summary(run({}, EXAMPLE_4_B))).toMatchObject({
      prePenalty: 400,
      coverage: 50,
      limitedInformation: false,
    });
  });

  it('Example 5: one critical conflict; the Conflict code is kept for the band cap', () => {
    const r = run({}, { patient_sex: 'male' });
    expect(summary(r)).toMatchObject({
      similarity: 750,
      prePenalty: 900,
      listed: true,
      sharedReference: true,
    });
    expect(codesOf(r)[2]).toBe(C);
  });

  it('Example 6: penalties exceed support, clamped to 0, not listed', () => {
    expect(summary(run({}, EXAMPLE_6_B))).toMatchObject({
      similarity: 0,
      prePenalty: 200,
      listed: false,
    });
  });
});

describe('scorePairFast: 500-record full scope (smoke test)', () => {
  // 500 invented records, 124,750 distinct unordered pairs (design 5.10). Built from a
  // few invented variants with distinct Record_IDs whose order differs from the array
  // order. Every pair is scored by the fast path and checked against the detailed path.
  // This is a correctness smoke test, not a performance benchmark (task 14.3).
  const TIMEOUT_MS = 300_000;
  it(
    'scores all 124,750 pairs of a 500-record run, agreeing with the detailed path on every pair',
    () => {
      const variants: Row[] = [
        {},
        { suspect_1_name: 'zentravire' },
        { patient_sex: 'male' },
        { patient_age: '70', case_reference: 'SYN-0002' },
        {
          event_1_onset_date: '2026-02-24',
          narrative: 'generalised rash after starting zentravir',
        },
        { ...EXAMPLE_3_B },
        { ...EXAMPLE_4_B },
        { ...EXAMPLE_6_B },
        { event_2_term: 'headache', event_3_term: 'nausea', suspect_2_name: 'corvamib' },
        { ...BLANK_ALL },
        { case_reference: 'SYN-0003', narrative: 'rash arm itch', receipt_date: '2026-03' },
      ];
      const built = variants.map((v) => deepFreeze(record(v)));
      const records: ComparableRecord[] = Array.from({ length: 500 }, (_, n) => {
        const id = `rec_00000000-0000-4000-8000-${String((n * 7919) % 500).padStart(12, '0')}`;
        return deepFreeze({
          ...(built[n % built.length] as ComparableRecord),
          recordId: id as RecordId,
        });
      });
      expect(new Set(records.map((r) => r.recordId)).size).toBe(500);
      let evaluated = 0;
      let listed = 0;
      let retained = 0;
      let mismatches = 0;
      for (let i = 0; i < records.length; i += 1) {
        for (let j = i + 1; j < records.length; j += 1) {
          const fast = scorePairFast(records, i, j, cfg);
          const compact = decideCompactListing(fast, cfg);
          const results = comparePair(
            records[i] as ComparableRecord,
            records[j] as ComparableRecord,
            cfg,
          );
          const score = scoreOutcomes(results, cfg);
          const listing = decideListing(score, results, cfg);
          evaluated += 1;
          if (compact.listed) listed += 1;
          if (compact.conflictRetention) retained += 1;
          const same =
            fast.lowerIndex === i &&
            fast.higherIndex === j &&
            fast.similarityTenths === score.similarityTenths &&
            fast.prePenaltyTenths === score.prePenaltyTenths &&
            fast.coverage === score.coverage &&
            compact.listed === listing.listed &&
            compact.conflictRetention === listing.conflictRetention &&
            compact.sharedReference === listing.sharedReference &&
            compact.limitedInformation === score.limitedInformation &&
            results.every(
              (r, k) =>
                fast.outcomes[k] === SIGNAL_OUTCOME_CODES.indexOf(r.outcome) &&
                fast.creditsThousandths[k] === Math.round(r.credit * 1000),
            );
          if (!same) mismatches += 1;
        }
      }
      expect(evaluated).toBe((500 * 499) / 2);
      expect(evaluated).toBe(124_750);
      expect(mismatches).toBe(0);
      expect(listed).toBeGreaterThan(0);
      expect(listed).toBeLessThan(evaluated);
      expect(retained).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
