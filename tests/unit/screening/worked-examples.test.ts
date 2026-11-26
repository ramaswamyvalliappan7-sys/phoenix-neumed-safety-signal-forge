// Worked examples of design 5.6 (task 6.4, "Done when"). Default demonstration
// configuration. Every expected number was computed by hand from design 5.4 and 5.5
// and is written as a literal; none is computed by the scoring code. Scores are kept in
// integer tenths of a point (748 = 74.8 points). These are heuristic demonstration
// scores, not probabilities, and say nothing about whether two records describe the
// same case.
//
// Default weights, in documented order: caseReference 10, ageGroup 10, sex 10,
// suspectProducts 20, eventTerms 20, onsetDate 12, otherDates 6, reporterContext 6,
// narrative 6. Penalties: ageGroup 10, sex 15, onsetDate 5. Reporting_Threshold 40.
// Bands: lower 0, moderate 40, higher 65. Caps: sex -> moderate, ageGroup -> moderate.
// Minimum Evidence_Coverage 50.
//
// Part 1 reproduces each example from its documented outcomes and credits. Part 2
// reproduces examples 1, 2, and 3 end to end from invented synthetic rows through
// toComparable and comparePair, which shows that comparePair produces the documented
// outcomes and credits and that scoring uses them as documented.
import { describe, expect, it } from 'vitest';
import {
  assignBand,
  comparePair,
  decideListing,
  scoreOutcomes,
  type ScoredOutcome,
} from '../../../src/core/screening/index.ts';
import { ID_HIGH, ID_LOW, cfg, record } from '../../support/compare-pair.ts';
import { contributionList, outcomes } from '../../support/score.ts';

function evaluate(results: readonly ScoredOutcome[]) {
  const score = scoreOutcomes(results, cfg);
  return {
    score,
    band: assignBand(score, results, cfg),
    listing: decideListing(score, results, cfg),
  };
}

describe('design 5.6 worked examples, from documented outcomes', () => {
  it('Example 1: exact duplicate', () => {
    const { score, band, listing } = evaluate(outcomes({}, 'Exact_Match'));
    expect(contributionList(score.contributionsTenths)).toEqual([
      100, 100, 100, 200, 200, 120, 60, 60, 60,
    ]);
    expect(score).toMatchObject({
      prePenaltyTenths: 1000,
      similarityTenths: 1000,
      coverage: 100,
      limitedInformation: false,
    });
    expect(band).toEqual({ band: 'higher', uncappedBand: 'higher', appliedCaps: [] });
    expect(listing).toEqual({ listed: true, conflictRetention: false, sharedReference: true });
  });

  it('Example 2: near-duplicate, 74.8 points', () => {
    const results = outcomes({
      caseReference: 'No_Match',
      ageGroup: 'Exact_Match',
      sex: 'Exact_Match',
      suspectProducts: ['Approximate_Match', 0.6],
      eventTerms: 'Exact_Match',
      onsetDate: ['Approximate_Match', 0.6],
      otherDates: 'Exact_Match',
      reporterContext: 'Exact_Match',
      narrative: ['Approximate_Match', 0.6],
    });
    const { score, band, listing } = evaluate(results);
    // 0 + 10 + 10 + 12 + 20 + 7.2 + 6 + 6 + 3.6 = 74.8
    expect(contributionList(score.contributionsTenths)).toEqual([
      0, 100, 100, 120, 200, 72, 60, 60, 36,
    ]);
    expect(score).toMatchObject({ prePenaltyTenths: 748, similarityTenths: 748, coverage: 100 });
    expect(band.band).toBe('higher');
    expect(listing).toEqual({ listed: true, conflictRetention: false, sharedReference: false });
  });

  it('Example 3: two conflicts, retained under Conflict_Retention', () => {
    const results = outcomes(
      {
        suspectProducts: 'Exact_Match',
        eventTerms: 'Exact_Match',
        ageGroup: 'Conflict',
        sex: 'Conflict',
      },
      'No_Match',
    );
    const { score, band, listing } = evaluate(results);
    expect(contributionList(score.contributionsTenths)).toEqual([
      0, -100, -150, 200, 200, 0, 0, 0, 0,
    ]);
    // PrePenalty 40; Similarity 40 - 25 = 15; Coverage 100.
    expect(score).toMatchObject({ prePenaltyTenths: 400, similarityTenths: 150, coverage: 100 });
    expect(band).toEqual({
      band: 'lower',
      uncappedBand: 'lower',
      appliedCaps: [
        { signal: 'sex', capBand: 'moderate' },
        { signal: 'ageGroup', capBand: 'moderate' },
      ],
    });
    expect(listing).toMatchObject({
      listed: true,
      conflictRetention: true,
      sharedReference: false,
    });
    expect(listing.retentionReason).toEqual({
      prePenaltyTenths: 400,
      reportingThreshold: 40,
      similarityTenths: 150,
      conflicts: [
        { signal: 'sex', penaltyPoints: 15 },
        { signal: 'ageGroup', penaltyPoints: 10 },
      ],
      // The example sentence of design 5.4, character for character.
      text: 'Listed for review despite conflicting values. Score before conflict penalties: 40 points (Reporting threshold: 40). Score after penalties: 15 points. Conflicts: Patient sex \u221215 points; Patient age group \u221210 points.',
    });
  });

  it('Example 4: limited information, coverage exactly 50 is not flagged', () => {
    const results = outcomes({
      suspectProducts: 'Exact_Match',
      eventTerms: 'Exact_Match',
      caseReference: 'No_Match',
    });
    const { score, band, listing } = evaluate(results);
    expect(score).toMatchObject({
      prePenaltyTenths: 400,
      similarityTenths: 400,
      coverage: 50, // 20 + 20 + 10 (caseReference No_Match counts)
      limitedInformation: false,
    });
    expect(band.band).toBe('moderate');
    expect(listing).toEqual({ listed: true, conflictRetention: false, sharedReference: false });
  });

  it('Example 4 variant: blank case reference gives coverage 40 and the Limited_Information_Flag', () => {
    const results = outcomes({ suspectProducts: 'Exact_Match', eventTerms: 'Exact_Match' });
    const { score, listing } = evaluate(results);
    expect(score).toMatchObject({ prePenaltyTenths: 400, coverage: 40, limitedInformation: true });
    expect(listing.listed).toBe(true);
  });

  it('Example 5: one critical conflict caps the band', () => {
    const { score, band, listing } = evaluate(outcomes({ sex: 'Conflict' }, 'Exact_Match'));
    // PrePenalty 100 - 10 = 90; Similarity 90 - 15 = 75.
    expect(score).toMatchObject({ prePenaltyTenths: 900, similarityTenths: 750, coverage: 100 });
    expect(band).toEqual({
      band: 'moderate',
      uncappedBand: 'higher',
      appliedCaps: [{ signal: 'sex', capBand: 'moderate' }],
    });
    expect(listing).toEqual({ listed: true, conflictRetention: false, sharedReference: true });
  });

  it('Example 6: penalties exceed support, clamped to 0, not listed', () => {
    // Signals the example does not name are set to No_Match here (coverage is not
    // documented for this example).
    const results = outcomes(
      {
        suspectProducts: 'Exact_Match',
        sex: 'Conflict',
        ageGroup: 'Conflict',
        onsetDate: 'Conflict',
      },
      'No_Match',
    );
    const { score, band, listing } = evaluate(results);
    expect(contributionList(score.contributionsTenths)).toEqual([
      0, -100, -150, 200, 0, -50, 0, 0, 0,
    ]);
    // Raw sum 20 - 15 - 10 - 5 = -10 -> Similarity 0; PrePenalty 20 < 40.
    expect(score).toMatchObject({ similarityTenths: 0, prePenaltyTenths: 200 });
    expect(band.band).toBe('lower');
    expect(listing).toEqual({ listed: false, conflictRetention: false, sharedReference: false });
  });

  it('Example 6 variant: no Exact or Approximate at all gives PrePenalty 0, not listed', () => {
    const results = outcomes({ sex: 'Conflict', ageGroup: 'Conflict' }, 'No_Match');
    const { score, listing } = evaluate(results);
    expect(score).toMatchObject({ similarityTenths: 0, prePenaltyTenths: 0 });
    expect(listing.listed).toBe(false);
  });
});

describe('design 5.6 worked examples, end to end from synthetic rows', () => {
  function endToEnd(a: Record<string, string>, b: Record<string, string>) {
    const results = comparePair(record(a, ID_LOW), record(b, ID_HIGH), cfg);
    return { results, ...evaluate(results) };
  }

  it('Example 1: two identical invented rows', () => {
    const { results, score, band, listing } = endToEnd({}, {});
    expect(results.map((r) => r.outcome)).toEqual(Array(9).fill('Exact_Match'));
    expect(score).toMatchObject({ similarityTenths: 1000, prePenaltyTenths: 1000, coverage: 100 });
    expect(band.band).toBe('higher');
    expect(listing.listed).toBe(true);
  });

  it('Example 2: near-duplicate rows give 74.8 points', () => {
    const { results, score, band } = endToEnd(
      { narrative: 'patient developed a generalised rash two days after dose' },
      {
        case_reference: 'SYN-0002',
        suspect_1_name: 'zentravire',
        event_1_term: 'Rash, generalised',
        event_1_onset_date: '2026-02-24',
        narrative: 'patient developed a generalised rash later after dose',
      },
    );
    expect(results.map((r) => [r.outcome, r.credit])).toEqual([
      ['No_Match', 0],
      ['Exact_Match', 1],
      ['Exact_Match', 1],
      ['Approximate_Match', 0.6],
      ['Exact_Match', 1],
      ['Approximate_Match', 0.6],
      ['Exact_Match', 1],
      ['Exact_Match', 1],
      ['Approximate_Match', 0.6],
    ]);
    expect(results[8]?.similarity).toBe(0.7); // Jaccard 7 shared words of 10
    expect(contributionList(score.contributionsTenths)).toEqual([
      0, 100, 100, 120, 200, 72, 60, 60, 36,
    ]);
    expect(score).toMatchObject({ similarityTenths: 748, prePenaltyTenths: 748, coverage: 100 });
    expect(band.band).toBe('higher');
  });

  it('Example 3: misleading rows with two conflicts are retained at 15 points', () => {
    const { results, score, band, listing } = endToEnd(
      {},
      {
        case_reference: 'SYN-0002',
        patient_age: '70',
        patient_sex: 'male',
        event_1_onset_date: '2026-04-23', // 60 days after 2026-02-22
        receipt_date: '2026-06-01',
        suspect_1_start_date: '2026-05-01',
        reporter_qualification: 'consumer',
        reporter_country: 'XB',
        narrative: 'itching noted on both legs',
      },
    );
    expect(results.map((r) => r.outcome)).toEqual([
      'No_Match',
      'Conflict',
      'Conflict',
      'Exact_Match',
      'Exact_Match',
      'No_Match',
      'No_Match',
      'No_Match',
      'No_Match',
    ]);
    expect(score).toMatchObject({ prePenaltyTenths: 400, similarityTenths: 150, coverage: 100 });
    expect(band.band).toBe('lower');
    expect(listing).toMatchObject({ listed: true, conflictRetention: true });
  });
});
