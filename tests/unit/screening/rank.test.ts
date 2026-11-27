// Unit tests for rankCandidates and summarizeCandidate (task 6.6; design 5.4,
// Properties 22 and 24; ADS-7.2, ADS-7.4, ADS-7.10), and the check that no screening
// function forms groups or chains of pairs. Every value is invented. Expected orders
// and summaries are written by hand.
import { describe, expect, it } from 'vitest';
import * as screening from '../../../src/core/screening/index.ts';
import {
  CANDIDATE_SUMMARY_TOP_COUNT,
  rankCandidates,
  summarizeCandidate,
} from '../../../src/core/screening/index.ts';
import type { CandidatePair, RecordId, SignalId } from '../../../src/core/types.ts';
import { rankable, recId, recIds, screenAll, screenPair } from '../../support/candidate.ts';
import { ID_HIGH, ID_LOW, cfg, record } from '../../support/compare-pair.ts';
import { signalResults } from '../../support/explain.ts';
import { deepFreeze } from '../../support/stored-case.ts';

const TIMEOUT_MS = 120_000;
const [A, B, C, D, E] = recIds(5) as [RecordId, RecordId, RecordId, RecordId, RecordId];

function order(pairs: readonly CandidatePair[]): string[] {
  return rankCandidates(pairs).map((p) => p.pairKey);
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

describe('rankCandidates: documented order (design 5.4; ADS-7.2)', () => {
  it('sorts by Similarity_Score, highest first', () => {
    const pairs = [rankable(A, B, 400, 100), rankable(A, C, 1000, 100), rankable(A, D, 748, 100)];
    expect(order(pairs)).toEqual([`${A}|${C}`, `${A}|${D}`, `${A}|${B}`]);
  });

  it('breaks equal scores by Evidence_Coverage, highest first', () => {
    const pairs = [rankable(A, B, 400, 50), rankable(A, C, 400, 100), rankable(A, D, 400, 78)];
    expect(order(pairs)).toEqual([`${A}|${C}`, `${A}|${D}`, `${A}|${B}`]);
  });

  it('puts score before coverage: a higher score with lower coverage ranks first', () => {
    const pairs = [rankable(A, B, 401, 0), rankable(A, C, 400, 100)];
    expect(order(pairs)).toEqual([`${A}|${B}`, `${A}|${C}`]);
  });

  it('breaks equal score and coverage by the lower Record_ID, ascending', () => {
    const pairs = [rankable(C, E, 400, 100), rankable(A, E, 400, 100), rankable(B, C, 400, 100)];
    expect(order(pairs)).toEqual([`${A}|${E}`, `${B}|${C}`, `${C}|${E}`]);
  });

  it('breaks equal lower Record_IDs by the higher Record_ID, ascending', () => {
    const pairs = [rankable(A, E, 400, 100), rankable(A, C, 400, 100), rankable(A, D, 400, 100)];
    expect(order(pairs)).toEqual([`${A}|${C}`, `${A}|${D}`, `${A}|${E}`]);
  });

  it('applies all four criteria together on exact numeric ties', () => {
    const pairs = [
      rankable(B, D, 150, 100),
      rankable(A, D, 400, 50),
      rankable(B, C, 400, 100),
      rankable(A, E, 400, 100),
      rankable(A, B, 400, 100),
      rankable(C, D, 150, 100),
      rankable(A, C, 0, 0),
    ];
    expect(order(pairs)).toEqual([
      `${A}|${B}`,
      `${A}|${E}`,
      `${B}|${C}`,
      `${A}|${D}`,
      `${B}|${D}`,
      `${C}|${D}`,
      `${A}|${C}`,
    ]);
  });

  it('compares Record_IDs by UTF-16 code units, not locale', () => {
    // "B" (0x42) is before "a" (0x61) in code units; locale order would put "a" first.
    const x = rankable('rec_B' as RecordId, 'rec_z' as RecordId, 400, 100);
    const y = rankable('rec_a' as RecordId, 'rec_z' as RecordId, 400, 100);
    expect(order([y, x])).toEqual(['rec_B|rec_z', 'rec_a|rec_z']);
  });

  it('gives the same order for every one of the 120 input orders of five pairs', () => {
    const pairs = [
      rankable(A, B, 400, 100),
      rankable(A, C, 400, 100),
      rankable(B, C, 400, 50),
      rankable(C, D, 748, 100),
      rankable(D, E, 0, 100),
    ];
    const expected = [`${C}|${D}`, `${A}|${B}`, `${A}|${C}`, `${B}|${C}`, `${D}|${E}`];
    const all = permutations(pairs);
    expect(all).toHaveLength(120);
    for (const p of all) expect(order(p)).toEqual(expected);
  });

  it('returns an empty list for no pairs', () => {
    expect(rankCandidates([])).toEqual([]);
  });
});

describe('rankCandidates: metadata, immutability, and scope', () => {
  it('returns a new array of the same pair objects, with every field still attached', () => {
    const retained = rankable(A, B, 150, 100, {
      band: 'lower',
      uncappedBand: 'lower',
      conflictRetention: true,
      relationship: 'Cross_Import',
      appliedCaps: [{ signal: 'sex', capBand: 'moderate' }],
      retentionReason: {
        prePenaltyTenths: 400,
        reportingThreshold: 40,
        similarityTenths: 150,
        conflicts: [
          { signal: 'sex', penaltyPoints: 15 },
          { signal: 'ageGroup', penaltyPoints: 10 },
        ],
        text: 'invented retention text',
      },
    });
    const higher = rankable(A, C, 900, 100, { band: 'higher', relationship: 'Batch_Unknown' });
    const input = deepFreeze([retained, higher]);
    const before = JSON.stringify(input);
    const ranked = rankCandidates(input);
    expect(ranked).not.toBe(input);
    expect(ranked[0]).toBe(higher);
    expect(ranked[1]).toBe(retained);
    expect(JSON.stringify(input)).toBe(before); // input order and content unchanged
    expect(ranked[1]?.pairKey).toBe(`${A}|${B}`);
    expect(ranked[1]?.conflictRetention).toBe(true);
    expect(ranked[1]?.retentionReason?.conflicts).toEqual([
      { signal: 'sex', penaltyPoints: 15 },
      { signal: 'ageGroup', penaltyPoints: 10 },
    ]);
    expect(ranked[1]?.appliedCaps).toEqual([{ signal: 'sex', capBand: 'moderate' }]);
    expect(ranked[1]?.relationship).toBe('Cross_Import');
    expect(ranked[0]?.relationship).toBe('Batch_Unknown');
  });

  it(
    'keeps real pairs intact: signals, scores, bands, explanation, and versions are unchanged',
    () => {
      const records = [
        record({}, A),
        record({ patient_sex: 'male' }, B),
        record({ suspect_1_name: 'zentravire', case_reference: 'SYN-0002' }, C),
      ];
      const pairs = deepFreeze(screenAll(records, cfg));
      const snapshot = new Map(pairs.map((p) => [p.pairKey, JSON.stringify(p)]));
      const ranked = rankCandidates(pairs);
      expect(ranked).toHaveLength(3);
      for (const p of ranked) expect(JSON.stringify(p)).toBe(snapshot.get(p.pairKey));
    },
    TIMEOUT_MS,
  );

  it('neither adds nor removes pairs: listing is decided by decideListing, not by ranking', () => {
    const notListed = rankable(A, B, 100, 100, { listed: false });
    const listed = rankable(A, C, 500, 100);
    const ranked = rankCandidates([notListed, listed]);
    expect(ranked).toHaveLength(2);
    expect(ranked.filter((p) => p.listed)).toEqual([listed]);
  });

  it('refuses a repeated Pair_Key', () => {
    expect(() => rankCandidates([rankable(A, B, 400, 100), rankable(A, B, 300, 50)])).toThrow(
      `The Pair_Key ${A}|${B} appears more than once.`,
    );
  });

  it('refuses a pair whose Record_IDs are not in Pair_Key order', () => {
    const swapped = { ...rankable(A, B, 400, 100), lowerId: B, higherId: A };
    expect(() => rankCandidates([swapped])).toThrow(
      'does not have its Record_IDs in Pair_Key order',
    );
    const wrongKey = { ...rankable(A, B, 400, 100), pairKey: `${A}|${C}` as const };
    expect(() => rankCandidates([wrongKey])).toThrow(
      'does not have its Record_IDs in Pair_Key order',
    );
    expect(() => rankCandidates([rankable(A, A, 400, 100)])).toThrow('Pair_Key order');
  });

  it('refuses a score or coverage that is not a number', () => {
    expect(() => rankCandidates([rankable(A, B, Number.NaN, 100)])).toThrow('not a number');
    expect(() => rankCandidates([rankable(A, B, 400, Number.NaN)])).toThrow('not a number');
  });
});

/** A pair for summary tests: outcomes as given, contributions in tenths written by hand. */
function summaryInput(
  named: Parameters<typeof signalResults>[0],
  tenths: Partial<Record<SignalId, number>>,
  rest: Parameters<typeof signalResults>[1] = 'Missing',
) {
  const base = rankable(ID_LOW, ID_HIGH, 0, 0);
  return {
    pairKey: base.pairKey,
    signals: signalResults(named, rest),
    score: { ...base.score, contributionsTenths: { ...base.score.contributionsTenths, ...tenths } },
  };
}

describe('summarizeCandidate (design Property 24; ADS-7.4)', () => {
  it('shows three largest positive contributions', () => {
    expect(CANDIDATE_SUMMARY_TOP_COUNT).toBe(3);
  });

  it('worked example 1, all Exact_Match: products, events, onset date', () => {
    const s = summarizeCandidate(
      summaryInput(
        {},
        {
          caseReference: 100,
          ageGroup: 100,
          sex: 100,
          suspectProducts: 200,
          eventTerms: 200,
          onsetDate: 120,
          otherDates: 60,
          reporterContext: 60,
          narrative: 60,
        },
        'Exact_Match',
      ),
    );
    expect(s).toEqual({
      label: 'Rule output',
      pairKey: `${ID_LOW}|${ID_HIGH}`,
      largestPositive: [
        { signal: 'suspectProducts', outcome: 'Exact_Match', contributionTenths: 200 },
        { signal: 'eventTerms', outcome: 'Exact_Match', contributionTenths: 200 },
        { signal: 'onsetDate', outcome: 'Exact_Match', contributionTenths: 120 },
      ],
      conflicts: [],
    });
  });

  it('worked example 2: equal contributions are ordered by signal order', () => {
    const s = summarizeCandidate(
      summaryInput(
        {
          caseReference: 'No_Match',
          suspectProducts: ['Approximate_Match', 0.6],
          onsetDate: ['Approximate_Match', 0.6],
          narrative: ['Approximate_Match', 0.6],
        },
        {
          caseReference: 0,
          ageGroup: 100,
          sex: 100,
          suspectProducts: 120,
          eventTerms: 200,
          onsetDate: 72,
          otherDates: 60,
          reporterContext: 60,
          narrative: 36,
        },
        'Exact_Match',
      ),
    );
    expect(s.largestPositive).toEqual([
      { signal: 'eventTerms', outcome: 'Exact_Match', contributionTenths: 200 },
      { signal: 'suspectProducts', outcome: 'Approximate_Match', contributionTenths: 120 },
      { signal: 'ageGroup', outcome: 'Exact_Match', contributionTenths: 100 }, // before sex
    ]);
    expect(s.conflicts).toEqual([]);
  });

  it('worked example 3: fewer than three positives, and every Conflict in signal order', () => {
    const s = summarizeCandidate(
      summaryInput(
        {
          suspectProducts: 'Exact_Match',
          eventTerms: 'Exact_Match',
          sex: 'Conflict',
          ageGroup: 'Conflict',
        },
        { suspectProducts: 200, eventTerms: 200, ageGroup: -100, sex: -150 },
        'No_Match',
      ),
    );
    expect(s.largestPositive).toEqual([
      { signal: 'suspectProducts', outcome: 'Exact_Match', contributionTenths: 200 },
      { signal: 'eventTerms', outcome: 'Exact_Match', contributionTenths: 200 },
    ]);
    expect(s.conflicts).toEqual([
      { signal: 'ageGroup', outcome: 'Conflict', contributionTenths: -100 },
      { signal: 'sex', outcome: 'Conflict', contributionTenths: -150 },
    ]);
  });

  it('lists a Conflict whose configured penalty is 0, and no positive item when there is none', () => {
    const s = summarizeCandidate(
      summaryInput(
        { onsetDate: 'Conflict', sex: 'Conflict' },
        { onsetDate: 0, sex: -150 },
        'Missing',
      ),
    );
    expect(s.largestPositive).toEqual([]);
    expect(s.conflicts).toEqual([
      { signal: 'sex', outcome: 'Conflict', contributionTenths: -150 },
      { signal: 'onsetDate', outcome: 'Conflict', contributionTenths: 0 },
    ]);
  });

  it(
    'holds no Source_Data, Comparison_Value, or redacted text from real records',
    () => {
      const a = record(
        { narrative: 'reported by Anna Berg', reporter_qualification: 'zz Anna Berg' },
        ID_LOW,
      );
      expect(a.signals.narrative.sourceText).toEqual(['[REDACTED]']);
      const pair = deepFreeze(screenPair(a, record({}, ID_HIGH), cfg));
      const before = JSON.stringify(pair);
      const json = JSON.stringify(summarizeCandidate(pair));
      for (const text of [
        'Anna',
        'Berg',
        '[REDACTED]',
        'SYN-0001',
        'Zentravir',
        'zentravir',
        'Rash',
        'rash',
        'female',
      ]) {
        expect(json).not.toContain(text);
      }
      expect(JSON.stringify(pair)).toBe(before);
    },
    TIMEOUT_MS,
  );

  it('refuses missing, repeated, or inconsistent results', () => {
    const ok = summaryInput({}, {}, 'Missing');
    expect(() => summarizeCandidate({ ...ok, signals: ok.signals.slice(1) })).toThrow(
      'no usable result for caseReference',
    );
    expect(() =>
      summarizeCandidate({ ...ok, signals: [...ok.signals, ok.signals[0] as never] }),
    ).toThrow('unknown or repeated signal');
    expect(() => summarizeCandidate(summaryInput({ sex: 'No_Match' }, { sex: 100 }))).toThrow(
      'does not fit its outcome',
    );
    expect(() => summarizeCandidate(summaryInput({ sex: 'Exact_Match' }, { sex: -100 }))).toThrow(
      'does not fit its outcome',
    );
    expect(() => summarizeCandidate(summaryInput({}, { sex: 0.5 }))).toThrow(
      'no usable result for sex',
    );
  });
});

describe('no grouping or chaining of pairs (ADS-7.10; task 6.6 unit test)', () => {
  it('exports no function that groups, clusters, chains, links, or merges records or pairs', () => {
    const names = Object.keys(screening);
    expect(names).toContain('rankCandidates');
    const forbidden = /group|cluster|chain|link|merge|transitiv|connected|component|dedup/i;
    expect(names.filter((n) => forbidden.test(n))).toEqual([]);
  });

  it('returns flat pair lists only: each pair stands alone', () => {
    const pairs = [rankable(A, B, 900, 100), rankable(B, C, 900, 100), rankable(A, C, 900, 100)];
    const ranked = rankCandidates(pairs);
    // A-B and B-C both rank high, yet no A-B-C group or chain is produced.
    expect(ranked).toHaveLength(3);
    for (const p of ranked) {
      expect(pairs).toContain(p);
      expect(Array.isArray(p)).toBe(false);
    }
    for (const t of screening.enumeratePairs({ kind: 'full', ids: [A, B, C, D, recId(9)] })) {
      expect(t).toHaveLength(2);
    }
  });
});
