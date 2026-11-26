// Numerical regression tests for scoreOutcomes, assignBand, and decideListing
// (task 6.4; design 5.4, 5.5; ADS-5.1 to ADS-5.6, ADS-5.10, ADS-5.11, ADS-5.14 to
// ADS-5.16, ADS-6.1, ADS-6.2, ADS-6.12, ADS-7.1, ADS-7.11 to ADS-7.14). Every expected
// number was computed by hand and is written as a literal, in integer tenths of a point.
// Every row value is invented. Scores are heuristic demonstration scores, not
// probabilities.
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import {
  CONFLICT_RETENTION_LABEL,
  assignBand,
  comparePair,
  decideListing,
  scoreOutcomes,
  toComparable,
  type ScoredOutcome,
} from '../../../src/core/screening/index.ts';
import type { SignalId, SignalResult, StoredCase } from '../../../src/core/types.ts';
import {
  ID_HIGH,
  ID_LOW,
  REDACTED,
  cfg,
  configWith,
  record,
  signalOf,
  type Edit,
} from '../../support/compare-pair.ts';
import { contributionList, outcomes } from '../../support/score.ts';
import { deepFreeze, storedCase } from '../../support/stored-case.ts';
import { formatFindings, scanCopy } from '../../support/forbidden-wording.ts';

function pair(
  a: Record<string, string> = {},
  b: Record<string, string> = {},
  editA?: Edit,
  editB?: Edit,
  config = cfg,
): SignalResult[] {
  return comparePair(record(a, ID_LOW, editA, config), record(b, ID_HIGH, editB, config), config);
}

describe('scoreOutcomes: field contributions (design 5.4; ADS-5.1 to ADS-5.4)', () => {
  it('1. all nine signals Exact_Match under the default weights', () => {
    const s = scoreOutcomes(outcomes({}, 'Exact_Match'), cfg);
    expect(contributionList(s.contributionsTenths)).toEqual([
      100, 100, 100, 200, 200, 120, 60, 60, 60,
    ]);
    expect(s).toMatchObject({
      prePenaltyTenths: 1000,
      similarityTenths: 1000,
      coverage: 100,
      limitedInformation: false,
    });
  });

  it.each(['Missing', 'Unknown_Stated', 'Not_Comparable'] as const)(
    '2. all nine signals absent (%s): every contribution 0, coverage 0, flagged',
    (absent) => {
      const results = outcomes({}, absent);
      const s = scoreOutcomes(results, cfg);
      expect(contributionList(s.contributionsTenths)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(s).toEqual({
        contributionsTenths: s.contributionsTenths,
        prePenaltyTenths: 0,
        similarityTenths: 0,
        coverage: 0,
        limitedInformation: true,
      });
      expect(decideListing(s, results, cfg)).toEqual({
        listed: false,
        conflictRetention: false,
        sharedReference: false,
      });
      expect(assignBand(s, results, cfg)).toEqual({
        band: 'lower',
        uncappedBand: 'lower',
        appliedCaps: [],
      });
    },
  );

  it('2b. mixed absent outcomes also give zero', () => {
    const s = scoreOutcomes(
      outcomes({
        caseReference: 'Unknown_Stated',
        sex: 'Not_Comparable',
        narrative: 'Unknown_Stated',
      }),
      cfg,
    );
    expect(s).toMatchObject({ prePenaltyTenths: 0, similarityTenths: 0, coverage: 0 });
  });

  it('3. one Exact_Match (event terms), all others Missing', () => {
    const results = outcomes({ eventTerms: 'Exact_Match' });
    const s = scoreOutcomes(results, cfg);
    expect(contributionList(s.contributionsTenths)).toEqual([0, 0, 0, 0, 200, 0, 0, 0, 0]);
    expect(s).toMatchObject({
      prePenaltyTenths: 200,
      similarityTenths: 200,
      coverage: 20,
      limitedInformation: true,
    });
    expect(decideListing(s, results, cfg).listed).toBe(false); // 20 < 40
  });

  it.each([
    ['ageGroup adjacent groups, credit 0.5', 'ageGroup', 0.5, 50], // 10 x 0.5 = 5.0
    ['onsetDate within tolerance, credit 0.6', 'onsetDate', 0.6, 72], // 12 x 0.6 = 7.2
    ['suspectProducts one approximate pair of two items, credit 0.3', 'suspectProducts', 0.3, 60], // 20 x 0.3 = 6.0
    ['eventTerms (1 + 0.6) / 2 = 0.8', 'eventTerms', 0.8, 160], // 20 x 0.8 = 16.0
    ['otherDates mean (1 + 0.6) / 2 = 0.8', 'otherDates', 0.8, 48], // 6 x 0.8 = 4.8
    ['eventTerms 0.6 / 3', 'eventTerms', 0.6 / 3, 40], // 20 x 0.2 = 4.0
    ['eventTerms (2 + 0.6) / 3', 'eventTerms', 2.6 / 3, 173], // 20 x 0.8667 = 17.33 -> 17.3
  ] as const)('4. one Approximate_Match: %s', (_, signal, credit, tenths) => {
    const s = scoreOutcomes(outcomes({ [signal]: ['Approximate_Match', credit] }), cfg);
    expect(s.contributionsTenths[signal as SignalId]).toBe(tenths);
    expect(s.prePenaltyTenths).toBe(tenths);
    expect(s.similarityTenths).toBe(tenths);
  });

  it('5. one documented Conflict_Penalty (sex, 15 points)', () => {
    const results = outcomes({ sex: 'Conflict' });
    const s = scoreOutcomes(results, cfg);
    expect(s.contributionsTenths.sex).toBe(-150);
    expect(s).toMatchObject({ prePenaltyTenths: 0, similarityTenths: 0, coverage: 10 });
    expect(decideListing(s, results, cfg).listed).toBe(false);
  });

  it('6. three simultaneous conflicts: retention with every penalty in the reason', () => {
    const results = outcomes(
      { ageGroup: 'Conflict', sex: 'Conflict', onsetDate: 'Conflict' },
      'Exact_Match',
    );
    const s = scoreOutcomes(results, cfg);
    expect(contributionList(s.contributionsTenths)).toEqual([
      100, -100, -150, 200, 200, -50, 60, 60, 60,
    ]);
    // positive 10 + 20 + 20 + 6 + 6 + 6 = 68; 68 - 10 - 15 - 5 = 38
    expect(s).toMatchObject({ prePenaltyTenths: 680, similarityTenths: 380, coverage: 100 });
    const listing = decideListing(s, results, cfg);
    expect(listing).toMatchObject({ listed: true, conflictRetention: true, sharedReference: true });
    expect(listing.retentionReason?.text).toBe(
      'Listed for review despite conflicting values. Score before conflict penalties: 68 points (Reporting threshold: 40). Score after penalties: 38 points. Conflicts: Patient sex \u221215 points; Patient age group \u221210 points; Onset date \u22125 points.',
    );
    expect(assignBand(s, results, cfg)).toEqual({
      band: 'lower',
      uncappedBand: 'lower',
      appliedCaps: [
        { signal: 'sex', capBand: 'moderate' },
        { signal: 'ageGroup', capBand: 'moderate' },
      ],
    });
  });

  it('7. total positive contribution smaller than total penalties: clamped at 0, negatives kept', () => {
    const s = scoreOutcomes(outcomes({ narrative: 'Exact_Match', sex: 'Conflict' }), cfg);
    expect(s.contributionsTenths.narrative).toBe(60);
    expect(s.contributionsTenths.sex).toBe(-150);
    expect(s).toMatchObject({ prePenaltyTenths: 60, similarityTenths: 0 }); // 6 - 15 = -9 -> 0
  });
});

describe('scores at the boundaries (design 5.4, 5.5)', () => {
  it('8. minimum 0 and maximum 100 points', () => {
    expect(scoreOutcomes(outcomes({}, 'No_Match'), cfg)).toMatchObject({
      similarityTenths: 0,
      prePenaltyTenths: 0,
      coverage: 100,
    });
    expect(scoreOutcomes(outcomes({}, 'Exact_Match'), cfg)).toMatchObject({
      similarityTenths: 1000,
      prePenaltyTenths: 1000,
    });
  });

  it('8b. Reporting_Threshold boundary: 40.0 points is listed, 39.9 is not', () => {
    const at = outcomes({ suspectProducts: 'Exact_Match', eventTerms: 'Exact_Match' }, 'No_Match');
    const below = outcomes(
      { suspectProducts: 'Exact_Match', eventTerms: ['Approximate_Match', 0.995] },
      'No_Match',
    );
    const sAt = scoreOutcomes(at, cfg);
    const sBelow = scoreOutcomes(below, cfg);
    expect(sAt.prePenaltyTenths).toBe(400);
    expect(sBelow.prePenaltyTenths).toBe(399); // 20 + 20 x 0.995 = 39.9
    expect(decideListing(sAt, at, cfg).listed).toBe(true);
    expect(decideListing(sBelow, below, cfg).listed).toBe(false);
  });

  it('8c. band boundary: 65.0 points is "higher", 64.9 is "moderate"', () => {
    const base = {
      caseReference: 'Exact_Match',
      ageGroup: 'Exact_Match',
      sex: 'Exact_Match',
      suspectProducts: 'Exact_Match',
      otherDates: 'Exact_Match',
      reporterContext: 'Exact_Match',
    } as const;
    const at = outcomes({ ...base, eventTerms: ['Approximate_Match', 0.15] }, 'No_Match'); // 62 + 3.0
    const below = outcomes({ ...base, eventTerms: ['Approximate_Match', 0.145] }, 'No_Match'); // 62 + 2.9
    const sAt = scoreOutcomes(at, cfg);
    const sBelow = scoreOutcomes(below, cfg);
    expect([sAt.similarityTenths, sBelow.similarityTenths]).toEqual([650, 649]);
    expect(assignBand(sAt, at, cfg).band).toBe('higher');
    expect(assignBand(sBelow, below, cfg).band).toBe('moderate');
  });

  it('8d. retention boundary: Similarity exactly at the threshold is not Conflict_Retention', () => {
    // 10 + 20 + 20 + 6 + 6 + 6 - 10 - 15 + ... : choose positive 55, penalty 15 -> 40.0
    const results = outcomes(
      {
        sex: 'Conflict',
        suspectProducts: 'Exact_Match',
        eventTerms: 'Exact_Match',
        narrative: 'Exact_Match',
        reporterContext: 'Exact_Match',
        otherDates: ['Approximate_Match', 0.5],
      },
      'No_Match',
    );
    const s = scoreOutcomes(results, cfg); // 20 + 20 + 6 + 6 + 3 = 55; 55 - 15 = 40
    expect([s.prePenaltyTenths, s.similarityTenths]).toEqual([550, 400]);
    expect(decideListing(s, results, cfg)).toEqual({
      listed: true,
      conflictRetention: false,
      sharedReference: false,
    });
  });
});

describe('configured weights, penalties, and credits (ADS-5.1; design 5.5)', () => {
  it('9. changed weights are used exactly', () => {
    const config = configWith((c) => {
      c.signals.caseReference.weight = 0;
      c.signals.narrative.weight = 16;
    });
    const s = scoreOutcomes(outcomes({}, 'Exact_Match'), config);
    expect(contributionList(s.contributionsTenths)).toEqual([
      0, 100, 100, 200, 200, 120, 60, 60, 160,
    ]);
    expect(s.similarityTenths).toBe(1000);
  });

  it('9b. a configured penalty of 0 gives 0 points but stays a Conflict: coverage and caps still apply', () => {
    const config = configWith((c) => {
      c.signals.sex.conflictPenalty = 0;
    });
    const results = outcomes({ sex: 'Conflict' }, 'Exact_Match');
    const s = scoreOutcomes(results, config);
    expect(Object.is(s.contributionsTenths.sex, 0)).toBe(true); // never -0
    expect(s).toMatchObject({ prePenaltyTenths: 900, similarityTenths: 900, coverage: 100 });
    expect(assignBand(s, results, config)).toMatchObject({
      band: 'moderate',
      uncappedBand: 'higher',
    });
  });

  it('9c. a changed penalty (sex 30) is used exactly', () => {
    const config = configWith((c) => {
      c.signals.sex.conflictPenalty = 30;
    });
    const s = scoreOutcomes(outcomes({ sex: 'Conflict' }, 'Exact_Match'), config);
    expect(s).toMatchObject({ prePenaltyTenths: 900, similarityTenths: 600 });
  });

  it('9d. a changed approximateCredit reaches the score once, through the comparePair credit', () => {
    // Adjacent age groups (34 years: 18 to <45; 50 years: 45 to <65).
    const adjacent = { patient_age: '50' };
    const def = signalOf(pair({}, adjacent), 'ageGroup');
    expect(def).toMatchObject({ outcome: 'Approximate_Match', credit: 0.5 });
    const s1 = scoreOutcomes(pair({}, adjacent), cfg);
    expect(s1.contributionsTenths.ageGroup).toBe(50); // 10 x 0.5 = 5.0, not 10 x 0.5 x 0.5
    const config = configWith((c) => {
      c.signals.ageGroup.approximateCredit = 0.25;
    });
    const results = pair({}, adjacent, undefined, undefined, config);
    expect(signalOf(results, 'ageGroup').credit).toBe(0.25);
    expect(scoreOutcomes(results, config).contributionsTenths.ageGroup).toBe(25); // 10 x 0.25 = 2.5
  });

  it('9e. a fractional list credit is used once: one approximate product pair of one item each gives 12 points', () => {
    const results = pair({}, { suspect_1_name: 'zentravire' });
    expect(signalOf(results, 'suspectProducts')).toMatchObject({
      outcome: 'Approximate_Match',
      credit: 0.6,
    });
    expect(scoreOutcomes(results, cfg).contributionsTenths.suspectProducts).toBe(120); // 20 x 0.6, not 20 x 0.36
  });

  it('9f. a list credit already divided by the usable-item count: (1 + 0.6) / 2 = 0.8 gives 16 points', () => {
    const results = pair(
      { suspect_2_name: 'Corvamib' },
      { suspect_1_name: 'zentravir', suspect_2_name: 'corvamid' },
    );
    expect(signalOf(results, 'suspectProducts')).toMatchObject({
      outcome: 'Approximate_Match',
      credit: 0.8,
    });
    expect(scoreOutcomes(results, cfg).contributionsTenths.suspectProducts).toBe(160);
  });
});

describe('order independence, determinism, and immutability (ADS-5.7, ADS-5.8)', () => {
  it('10. the same outcomes in a different order give the same scores', () => {
    const results = outcomes(
      { sex: 'Conflict', suspectProducts: ['Approximate_Match', 0.6], eventTerms: 'Exact_Match' },
      'No_Match',
    );
    const reversed = [...results].reverse();
    const rotated = [...results.slice(4), ...results.slice(0, 4)];
    const expected = canonicalJson(scoreOutcomes(results, cfg));
    expect(canonicalJson(scoreOutcomes(reversed, cfg))).toBe(expected);
    expect(canonicalJson(scoreOutcomes(rotated, cfg))).toBe(expected);
    expect(canonicalJson(decideListing(scoreOutcomes(reversed, cfg), reversed, cfg))).toBe(
      canonicalJson(decideListing(scoreOutcomes(results, cfg), results, cfg)),
    );
  });

  it('10b. comparing (A, B) and (B, A) gives identical scores', () => {
    const a = record({}, ID_LOW);
    const b = record({ patient_sex: 'male', suspect_1_name: 'zentravire' }, ID_HIGH);
    expect(canonicalJson(scoreOutcomes(comparePair(a, b, cfg), cfg))).toBe(
      canonicalJson(scoreOutcomes(comparePair(b, a, cfg), cfg)),
    );
  });

  it('10c. inputs, configuration, and stored cases are not changed; repeated calls are identical', () => {
    const caseA = deepFreeze(storedCase());
    const caseB = deepFreeze(storedCase({ patient_sex: 'male' }));
    const beforeA = canonicalJson(caseA);
    const recA = deepFreeze({ ...toComparable(caseA, cfg), recordId: ID_LOW });
    const recB = deepFreeze({ ...toComparable(caseB, cfg), recordId: ID_HIGH });
    const results = deepFreeze(comparePair(recA, recB, cfg));
    const before = canonicalJson(results);
    const s = deepFreeze(scoreOutcomes(results, cfg));
    const first = canonicalJson([s, assignBand(s, results, cfg), decideListing(s, results, cfg)]);
    const second = canonicalJson([s, assignBand(s, results, cfg), decideListing(s, results, cfg)]);
    expect(second).toBe(first);
    expect(canonicalJson(scoreOutcomes(results, cfg))).toBe(canonicalJson(s));
    expect(canonicalJson(results)).toBe(before);
    expect(canonicalJson(caseA)).toBe(beforeA);
  });
});

describe('Exact_Match with unavailable source items (scientific-lead approvals 1 and 2)', () => {
  // These tests document, without changing the approved formula, that full points and
  // full Evidence_Coverage can occur while part of the source evidence is unavailable.
  // The incompleteEvidence flag is kept on the SignalResult for later explanations.
  it('11. list Exact_Match with credit 1 and incompleteEvidence: full weight, flag kept', () => {
    const results = pair({ suspect_2_name: 'unknown' }, {});
    const products = signalOf(results, 'suspectProducts');
    expect(products).toMatchObject({ outcome: 'Exact_Match', credit: 1, incompleteEvidence: true });
    expect(products.itemCounts).toMatchObject({ usableA: 1, excludedA: 1 });
    const s = scoreOutcomes(results, cfg);
    expect(s.contributionsTenths.suspectProducts).toBe(200);
    // Every signal compared: score 100 and coverage 100 despite the unavailable item.
    expect(s).toMatchObject({ similarityTenths: 1000, coverage: 100, limitedInformation: false });
    expect(signalOf(results, 'suspectProducts').incompleteEvidence).toBe(true);
  });

  it('12. composite Exact_Match with credit 1 and incompleteEvidence: full weight, flag kept', () => {
    const results = pair({ suspect_1_start_date: 'unknown' }, {});
    const other = signalOf(results, 'otherDates');
    expect(other).toMatchObject({ outcome: 'Exact_Match', credit: 1, incompleteEvidence: true });
    expect(other.subResults?.map((r) => r.outcome)).toEqual(['Exact_Match', 'Unknown_Stated']);
    const s = scoreOutcomes(results, cfg);
    expect(s.contributionsTenths.otherDates).toBe(60);
    expect(s).toMatchObject({ similarityTenths: 1000, coverage: 100 });
  });

  it('13. a redacted field contributes zero and is left out of coverage', () => {
    const redactSex: Edit = (c: StoredCase) => {
      c.source.patient.sex = { ...REDACTED };
    };
    const results = pair({}, {}, redactSex);
    expect(signalOf(results, 'sex')).toMatchObject({
      outcome: 'Not_Comparable',
      absentReason: 'redacted',
      credit: 0,
    });
    const s = scoreOutcomes(results, cfg);
    expect(s.contributionsTenths.sex).toBe(0);
    expect(s).toMatchObject({ similarityTenths: 900, prePenaltyTenths: 900, coverage: 90 });
  });

  it('14. onset signal with one redacted onset date and a matching readable date: full weight, flag kept', () => {
    const redactOnset1: Edit = (c) => {
      const event = c.source.events[0];
      if (event) event.onsetDate = { ...REDACTED };
    };
    const results = pair(
      { event_2_term: 'pruritus', event_2_onset_date: '2026-02-22' },
      { event_2_term: 'pruritus' },
      redactOnset1,
    );
    const onset = signalOf(results, 'onsetDate');
    expect(onset).toMatchObject({ outcome: 'Exact_Match', credit: 1, incompleteEvidence: true });
    expect(onset.sourceFieldsA[0]).toMatchObject({
      field: 'event_1_onset_date',
      absent: 'redacted',
    });
    expect(scoreOutcomes(results, cfg).contributionsTenths.onsetDate).toBe(120);
  });

  it('14b. limitation: a stated event with a blank onset date is visible in sourceFields but not flagged incomplete', () => {
    const results = pair(
      { event_2_term: 'pruritus', event_2_onset_date: '' },
      { event_2_term: 'pruritus' },
    );
    const onset = signalOf(results, 'onsetDate');
    expect(onset).toMatchObject({ outcome: 'Exact_Match', credit: 1, incompleteEvidence: false });
    expect(onset.sourceFieldsA.map((f) => [f.field, f.absent])).toEqual([
      ['event_1_onset_date', null],
      ['event_2_onset_date', 'blank'],
    ]);
    expect(scoreOutcomes(results, cfg).contributionsTenths.onsetDate).toBe(120);
  });
});

describe('low evidence and absent-only records (ADS-5.4, ADS-5.11, ADS-5.16)', () => {
  const sparse = {
    case_reference: '',
    patient_age: '',
    patient_sex: '',
    receipt_date: '',
    suspect_1_start_date: '',
    event_1_onset_date: '',
    reporter_qualification: '',
    reporter_country: '',
    narrative: '',
  };

  it('15. a low-evidence pair triggers the Limited_Information_Flag (coverage 40 < 50) and is still listed', () => {
    const results = pair(sparse, {});
    expect(results.map((r) => r.outcome)).toEqual([
      'Missing',
      'Missing',
      'Missing',
      'Exact_Match',
      'Exact_Match',
      'Missing',
      'Missing',
      'Missing',
      'Missing',
    ]);
    const s = scoreOutcomes(results, cfg);
    expect(s).toMatchObject({
      prePenaltyTenths: 400,
      similarityTenths: 400,
      coverage: 40,
      limitedInformation: true,
    });
    expect(decideListing(s, results, cfg).listed).toBe(true);
  });

  it.each([
    ['blank', ''],
    ['stated as unknown', 'unknown'],
  ])('15b. a record whose every compared field is %s acquires no positive evidence', (_, value) => {
    const all = {
      ...Object.fromEntries(Object.keys(sparse).map((k) => [k, value])),
      suspect_1_name: value,
      event_1_term: value,
      patient_age_unit: value,
    };
    const s = scoreOutcomes(pair(all, {}), cfg);
    expect(s).toMatchObject({
      prePenaltyTenths: 0,
      similarityTenths: 0,
      coverage: 0,
      limitedInformation: true,
    });
    expect(Object.values(s.contributionsTenths).every((v) => v === 0)).toBe(true);
  });
});

describe('refused inputs (no silent correction)', () => {
  const base = outcomes({}, 'Exact_Match');
  const withOne = (signal: SignalId, r: Omit<ScoredOutcome, 'signal'>) =>
    base.map((x) => (x.signal === signal ? { signal, ...r } : x));
  it.each([
    ['a missing signal', base.slice(1)],
    ['a repeated signal', [...base, base[0] as ScoredOutcome]],
    [
      'an Approximate_Match with credit 1',
      withOne('narrative', { outcome: 'Approximate_Match', credit: 1 }),
    ],
    [
      'an Approximate_Match with credit 0',
      withOne('narrative', { outcome: 'Approximate_Match', credit: 0 }),
    ],
    [
      'an Exact_Match with credit 0.5',
      withOne('narrative', { outcome: 'Exact_Match', credit: 0.5 }),
    ],
    ['a No_Match with credit 0.5', withOne('narrative', { outcome: 'No_Match', credit: 0.5 })],
    [
      'a Conflict on a signal without a penalty',
      withOne('narrative', { outcome: 'Conflict', credit: 0 }),
    ],
  ])('refuses %s', (_, results) => {
    expect(() => scoreOutcomes(results, cfg)).toThrow(RangeError);
  });
});

describe('Retention_Reason wording', () => {
  it('uses the documented label and contains no forbidden wording', () => {
    const results = outcomes(
      { ageGroup: 'Conflict', sex: 'Conflict', onsetDate: 'Conflict' },
      'Exact_Match',
    );
    const reason = decideListing(scoreOutcomes(results, cfg), results, cfg).retentionReason;
    expect(reason?.text.startsWith(`${CONFLICT_RETENTION_LABEL}.`)).toBe(true);
    const findings = scanCopy({ label: CONFLICT_RETENTION_LABEL, text: reason?.text ?? '' });
    expect(findings, formatFindings(findings)).toEqual([]);
  });
});
