// Unit tests for explainPair (task 6.5; design 5.9; ADS-3.4, ADS-6.2, ADS-7.11, ADS-8.1 to
// ADS-8.9). Every record and identifier is invented. Expected lines, points, notes, and
// Retention_Reason texts are written as literals computed by hand from design 5.4, 5.5,
// and 5.9 with the default demonstration configuration; none is produced by calling
// explainPair. These explanations are rule output about how Comparison_Values compare;
// they are not findings that two records describe the same case.
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import { comparePair, explainPair, toComparable } from '../../../src/core/screening/index.ts';
import type {
  ExplanationLine,
  PairExplanation,
  SignalId,
  SignalOutcome,
  StoredCase,
} from '../../../src/core/types.ts';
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
import {
  NOTE_HEURISTIC,
  NOTE_MISSING,
  NOTE_SHARED,
  allLines,
  explanationProblems,
  pairOf,
  signalResults,
  type PairInput,
} from '../../support/explain.ts';
import { deepFreeze, storedCase } from '../../support/stored-case.ts';

const MINUS = '\u2212';
const L = (
  signal: SignalId,
  outcome: SignalOutcome,
  points: number,
  text: string,
): ExplanationLine => ({
  signal,
  outcome,
  points,
  text,
});

function explain(pair: PairInput) {
  const e = explainPair(pair, cfg);
  expect(explanationProblems(pair, e)).toEqual([]);
  return e;
}

describe('explainPair: sections and lines', () => {
  it('nine Exact_Match outcomes (worked example 1) give nine supporting lines and the shared-reference note', () => {
    const e = explain(pairOf(signalResults({}, 'Exact_Match')));
    expect(e).toEqual<PairExplanation>({
      label: 'Rule output',
      supporting: [
        L(
          'caseReference',
          'Exact_Match',
          10,
          'Case reference: values match after normalization (+10 points)',
        ),
        L(
          'ageGroup',
          'Exact_Match',
          10,
          'Patient age group: values match after normalization (+10 points)',
        ),
        L('sex', 'Exact_Match', 10, 'Patient sex: values match after normalization (+10 points)'),
        L(
          'suspectProducts',
          'Exact_Match',
          20,
          'Suspect products: values match after normalization (+20 points)',
        ),
        L(
          'eventTerms',
          'Exact_Match',
          20,
          'Event terms: values match after normalization (+20 points)',
        ),
        L(
          'onsetDate',
          'Exact_Match',
          12,
          'Onset date: values match after normalization (+12 points)',
        ),
        L(
          'otherDates',
          'Exact_Match',
          6,
          'Other dates: values match after normalization (+6 points)',
        ),
        L(
          'reporterContext',
          'Exact_Match',
          6,
          'Reporter context: values match after normalization (+6 points)',
        ),
        L('narrative', 'Exact_Match', 6, 'Narrative: values match after normalization (+6 points)'),
      ],
      conflicting: { conflicts: [], differences: [] },
      notCompared: [],
      notes: [
        'A shared case reference alone does not establish that two records describe the same case.',
        'Heuristic similarity score (not a probability).',
      ],
      caps: [],
    });
  });

  it('nine Missing outcomes give nine blank lines with 0 points and the missing-information note', () => {
    const e = explain(pairOf(signalResults({}, 'Missing')));
    expect(e.supporting).toEqual([]);
    expect(e.conflicting).toEqual({ conflicts: [], differences: [] });
    expect(e.notCompared.map((l) => [l.signal, l.outcome, l.points, l.text])).toEqual([
      ['caseReference', 'Missing', 0, 'Case reference: blank in at least one record (0 points)'],
      ['ageGroup', 'Missing', 0, 'Patient age group: blank in at least one record (0 points)'],
      ['sex', 'Missing', 0, 'Patient sex: blank in at least one record (0 points)'],
      [
        'suspectProducts',
        'Missing',
        0,
        'Suspect products: blank in at least one record (0 points)',
      ],
      ['eventTerms', 'Missing', 0, 'Event terms: blank in at least one record (0 points)'],
      ['onsetDate', 'Missing', 0, 'Onset date: blank in at least one record (0 points)'],
      ['otherDates', 'Missing', 0, 'Other dates: blank in at least one record (0 points)'],
      [
        'reporterContext',
        'Missing',
        0,
        'Reporter context: blank in at least one record (0 points)',
      ],
      ['narrative', 'Missing', 0, 'Narrative: blank in at least one record (0 points)'],
    ]);
    expect(e.notes).toEqual([
      'Missing information neither proves nor disproves that the two records are duplicates.',
      'Heuristic similarity score (not a probability).',
    ]);
    expect(e.retention).toBeUndefined();
  });

  it('mixed outcomes with all seven Signal_Outcomes go to their own sections with the right reasons', () => {
    const pair = pairOf(
      signalResults(
        {
          caseReference: 'No_Match',
          ageGroup: 'Conflict',
          sex: 'Unknown_Stated',
          suspectProducts: ['Approximate_Match', 0.6],
          eventTerms: 'Exact_Match',
          onsetDate: 'Not_Comparable',
          otherDates: 'Missing',
          reporterContext: 'Not_Comparable',
          narrative: ['Approximate_Match', 0.6],
        },
        'Missing',
        { onsetDate: 'redacted', reporterContext: 'not-comparable' },
      ),
    );
    // PrePenalty 12 + 20 + 3.6 = 35.6; Similarity 35.6 - 10 = 25.6; not listed.
    expect(pair.score).toMatchObject({
      prePenaltyTenths: 356,
      similarityTenths: 256,
      coverage: 66,
    });
    const e = explain(pair);
    expect(e).toEqual<PairExplanation>({
      label: 'Rule output',
      supporting: [
        L(
          'suspectProducts',
          'Approximate_Match',
          12,
          'Suspect products: values match approximately under the configured rule (+12 points)',
        ),
        L(
          'eventTerms',
          'Exact_Match',
          20,
          'Event terms: values match after normalization (+20 points)',
        ),
        L(
          'narrative',
          'Approximate_Match',
          3.6,
          'Narrative: values match approximately under the configured rule (+3.6 points)',
        ),
      ],
      conflicting: {
        conflicts: [
          L(
            'ageGroup',
            'Conflict',
            -10,
            `Patient age group: values differ and meet the conflict rule (${MINUS}10 points)`,
          ),
        ],
        differences: [
          L('caseReference', 'No_Match', 0, 'Case reference: values differ (0 points)'),
        ],
      },
      notCompared: [
        L(
          'sex',
          'Unknown_Stated',
          0,
          'Patient sex: stated as unknown in at least one record (0 points)',
        ),
        L(
          'onsetDate',
          'Not_Comparable',
          0,
          'Onset date: redacted in at least one record (0 points)',
        ),
        L('otherDates', 'Missing', 0, 'Other dates: blank in at least one record (0 points)'),
        L(
          'reporterContext',
          'Not_Comparable',
          0,
          'Reporter context: not comparable under the configured rules (0 points)',
        ),
      ],
      notes: [NOTE_MISSING, NOTE_HEURISTIC],
      caps: [{ signal: 'ageGroup', capBand: 'moderate' }],
    });
    const signals = allLines(e).map((x) => x.line.signal);
    expect([...signals].sort()).toEqual([
      'ageGroup',
      'caseReference',
      'eventTerms',
      'narrative',
      'onsetDate',
      'otherDates',
      'reporterContext',
      'sex',
      'suspectProducts',
    ]);
  });

  it('uses the documented name of each of the nine signals', () => {
    const e = explain(pairOf(signalResults({}, 'No_Match')));
    const names: Record<SignalId, string> = {
      caseReference: 'Case reference',
      ageGroup: 'Patient age group',
      sex: 'Patient sex',
      suspectProducts: 'Suspect products',
      eventTerms: 'Event terms',
      onsetDate: 'Onset date',
      otherDates: 'Other dates',
      reporterContext: 'Reporter context',
      narrative: 'Narrative',
    };
    for (const line of e.conflicting.differences) {
      expect(line.text).toBe(`${names[line.signal]}: values differ (0 points)`);
    }
    expect(e.conflicting.differences).toHaveLength(9);
  });

  it('worked example 2: exact and approximate lines show the task 6.4 contributions, including fractions', () => {
    const pair = pairOf(
      signalResults({
        caseReference: 'No_Match',
        ageGroup: 'Exact_Match',
        sex: 'Exact_Match',
        suspectProducts: ['Approximate_Match', 0.6],
        eventTerms: 'Exact_Match',
        onsetDate: ['Approximate_Match', 0.6],
        otherDates: 'Exact_Match',
        reporterContext: 'Exact_Match',
        narrative: ['Approximate_Match', 0.6],
      }),
    );
    expect(pair.score).toMatchObject({
      prePenaltyTenths: 748,
      similarityTenths: 748,
      coverage: 100,
    });
    const e = explain(pair);
    expect(e.supporting.map((l) => [l.signal, l.points, l.text])).toEqual([
      ['ageGroup', 10, 'Patient age group: values match after normalization (+10 points)'],
      ['sex', 10, 'Patient sex: values match after normalization (+10 points)'],
      [
        'suspectProducts',
        12,
        'Suspect products: values match approximately under the configured rule (+12 points)',
      ],
      ['eventTerms', 20, 'Event terms: values match after normalization (+20 points)'],
      [
        'onsetDate',
        7.2,
        'Onset date: values match approximately under the configured rule (+7.2 points)',
      ],
      ['otherDates', 6, 'Other dates: values match after normalization (+6 points)'],
      ['reporterContext', 6, 'Reporter context: values match after normalization (+6 points)'],
      [
        'narrative',
        3.6,
        'Narrative: values match approximately under the configured rule (+3.6 points)',
      ],
    ]);
    expect(e.conflicting.differences).toEqual([
      L('caseReference', 'No_Match', 0, 'Case reference: values differ (0 points)'),
    ]);
    expect(e.notes).toEqual([NOTE_HEURISTIC]);
    expect(e.caps).toEqual([]);
  });

  it('a list approximate credit of 2/3 x 0.6 shows the rounded task 6.4 contribution', () => {
    // 20 x 0.4 = 8 points; 6 x (1/3) = 2 points: both whole after rounding to tenths.
    const pair = pairOf(
      signalResults(
        { suspectProducts: ['Approximate_Match', 0.4], otherDates: ['Approximate_Match', 1 / 3] },
        'No_Match',
      ),
    );
    expect(pair.score.contributionsTenths.suspectProducts).toBe(80);
    expect(pair.score.contributionsTenths.otherDates).toBe(20);
    const e = explain(pair);
    expect(e.supporting.map((l) => [l.points, l.text])).toEqual([
      [8, 'Suspect products: values match approximately under the configured rule (+8 points)'],
      [2, 'Other dates: values match approximately under the configured rule (+2 points)'],
    ]);
  });

  it('worked example 3: Conflicts show negative penalties, No_Match shows 0, Retention_Reason and caps pass through', () => {
    const pair = pairOf(
      signalResults(
        {
          suspectProducts: 'Exact_Match',
          eventTerms: 'Exact_Match',
          ageGroup: 'Conflict',
          sex: 'Conflict',
        },
        'No_Match',
      ),
    );
    expect(pair.score).toMatchObject({
      prePenaltyTenths: 400,
      similarityTenths: 150,
      coverage: 100,
    });
    const e = explain(pair);
    expect(e).toEqual<PairExplanation>({
      label: 'Rule output',
      supporting: [
        L(
          'suspectProducts',
          'Exact_Match',
          20,
          'Suspect products: values match after normalization (+20 points)',
        ),
        L(
          'eventTerms',
          'Exact_Match',
          20,
          'Event terms: values match after normalization (+20 points)',
        ),
      ],
      conflicting: {
        conflicts: [
          L(
            'ageGroup',
            'Conflict',
            -10,
            `Patient age group: values differ and meet the conflict rule (${MINUS}10 points)`,
          ),
          L(
            'sex',
            'Conflict',
            -15,
            `Patient sex: values differ and meet the conflict rule (${MINUS}15 points)`,
          ),
        ],
        differences: [
          L('caseReference', 'No_Match', 0, 'Case reference: values differ (0 points)'),
          L('onsetDate', 'No_Match', 0, 'Onset date: values differ (0 points)'),
          L('otherDates', 'No_Match', 0, 'Other dates: values differ (0 points)'),
          L('reporterContext', 'No_Match', 0, 'Reporter context: values differ (0 points)'),
          L('narrative', 'No_Match', 0, 'Narrative: values differ (0 points)'),
        ],
      },
      notCompared: [],
      notes: ['Heuristic similarity score (not a probability).'],
      retention: {
        prePenaltyTenths: 400,
        reportingThreshold: 40,
        similarityTenths: 150,
        conflicts: [
          { signal: 'sex', penaltyPoints: 15 },
          { signal: 'ageGroup', penaltyPoints: 10 },
        ],
        text: 'Listed for review despite conflicting values. Score before conflict penalties: 40 points (Reporting threshold: 40). Score after penalties: 15 points. Conflicts: Patient sex \u221215 points; Patient age group \u221210 points.',
      },
      // Both caps apply; neither lowers the band below "lower" (design 5.6).
      caps: [
        { signal: 'sex', capBand: 'moderate' },
        { signal: 'ageGroup', capBand: 'moderate' },
      ],
    });
    for (const line of e.conflicting.differences) expect(Object.is(line.points, 0)).toBe(true);
  });

  it('worked example 4: limited information lists six blank signals and the missing-information note', () => {
    const pair = pairOf(
      signalResults({
        suspectProducts: 'Exact_Match',
        eventTerms: 'Exact_Match',
        caseReference: 'No_Match',
      }),
    );
    expect(pair.score).toMatchObject({
      prePenaltyTenths: 400,
      similarityTenths: 400,
      coverage: 50,
    });
    const e = explain(pair);
    expect(e.supporting.map((l) => l.signal)).toEqual(['suspectProducts', 'eventTerms']);
    expect(e.conflicting.differences.map((l) => l.signal)).toEqual(['caseReference']);
    expect(e.notCompared.map((l) => l.signal)).toEqual([
      'ageGroup',
      'sex',
      'onsetDate',
      'otherDates',
      'reporterContext',
      'narrative',
    ]);
    expect(e.notes).toEqual([NOTE_MISSING, NOTE_HEURISTIC]);
  });

  it('worked example 5: the applied cap is carried and the uncapped band is not substituted', () => {
    const pair = pairOf(signalResults({ sex: 'Conflict' }, 'Exact_Match'));
    expect(pair).toMatchObject({
      band: 'moderate',
      uncappedBand: 'higher',
      conflictRetention: false,
    });
    const e = explain(pair);
    expect(e.caps).toEqual([{ signal: 'sex', capBand: 'moderate' }]);
    expect(e.retention).toBeUndefined();
    expect('retention' in e).toBe(false);
    expect(Object.keys(e).sort()).toEqual([
      'caps',
      'conflicting',
      'label',
      'notCompared',
      'notes',
      'supporting',
    ]);
    expect(JSON.stringify(e)).not.toContain('higher');
    expect(e.conflicting.conflicts).toEqual([
      L(
        'sex',
        'Conflict',
        -15,
        `Patient sex: values differ and meet the conflict rule (${MINUS}15 points)`,
      ),
    ]);
    expect(e.notes).toEqual([NOTE_SHARED, NOTE_HEURISTIC]);
  });

  it('worked example 6: penalties exceed support, the pair is not retained and has no Retention_Reason', () => {
    const pair = pairOf(
      signalResults(
        {
          suspectProducts: 'Exact_Match',
          sex: 'Conflict',
          ageGroup: 'Conflict',
          onsetDate: 'Conflict',
        },
        'No_Match',
      ),
    );
    expect(pair.score).toMatchObject({ similarityTenths: 0, prePenaltyTenths: 200 });
    expect(pair.listed).toBe(false);
    const e = explain(pair);
    expect(e.conflicting.conflicts.map((l) => [l.signal, l.points])).toEqual([
      ['ageGroup', -10],
      ['sex', -15],
      ['onsetDate', -5],
    ]);
    expect(e.conflicting.conflicts[2]?.text).toBe(
      `Onset date: values differ and meet the conflict rule (${MINUS}5 points)`,
    );
    expect(e.retention).toBeUndefined();
    expect(e.caps).toEqual([
      { signal: 'sex', capBand: 'moderate' },
      { signal: 'ageGroup', capBand: 'moderate' },
    ]);
  });

  it('distinguishes blank, stated as unknown, redacted, and not comparable for the same signal', () => {
    const textOf = (
      outcome: SignalOutcome,
      reason: 'blank' | 'stated-unknown' | 'redacted' | 'not-comparable',
    ) =>
      explain(pairOf(signalResults({ onsetDate: outcome }, 'Exact_Match', { onsetDate: reason })))
        .notCompared[0]?.text;
    expect([
      textOf('Missing', 'blank'),
      textOf('Unknown_Stated', 'stated-unknown'),
      textOf('Not_Comparable', 'redacted'),
      textOf('Not_Comparable', 'not-comparable'),
    ]).toEqual([
      'Onset date: blank in at least one record (0 points)',
      'Onset date: stated as unknown in at least one record (0 points)',
      'Onset date: redacted in at least one record (0 points)',
      'Onset date: not comparable under the configured rules (0 points)',
    ]);
  });
});

describe('explainPair: fixed notes', () => {
  it.each<[SignalOutcome, boolean]>([
    ['Exact_Match', true],
    ['No_Match', false],
    ['Missing', false],
    ['Unknown_Stated', false],
    ['Not_Comparable', false],
  ])('case reference %s: shared-reference note present = %s', (outcome, present) => {
    const e = explain(pairOf(signalResults({ caseReference: outcome }, 'No_Match')));
    expect(e.notes.filter((n) => n === NOTE_SHARED)).toHaveLength(present ? 1 : 0);
    expect(e.notes.filter((n) => n === NOTE_HEURISTIC)).toHaveLength(1);
    expect(e.notes.at(-1)).toBe(NOTE_HEURISTIC);
  });

  it('missing-information note appears exactly when "Not compared or missing" is not empty', () => {
    const none = explain(pairOf(signalResults({}, 'No_Match')));
    expect(none.notCompared).toEqual([]);
    expect(none.notes).toEqual([NOTE_HEURISTIC]);
    for (const outcome of ['Missing', 'Unknown_Stated', 'Not_Comparable'] as const) {
      const one = explain(pairOf(signalResults({ narrative: outcome }, 'No_Match')));
      expect(one.notes.filter((n) => n === NOTE_MISSING)).toHaveLength(1);
    }
  });
});

describe('explainPair: points formatting', () => {
  it('a configured Conflict_Penalty of 0 shows "0 points", never a negative zero', () => {
    const config = configWith((c) => {
      c.signals.sex.conflictPenalty = 0;
    });
    const pair = pairOf(signalResults({ sex: 'Conflict' }, 'No_Match'), config);
    const e = explainPair(pair, config);
    expect(explanationProblems(pair, e)).toEqual([]);
    const line = e.conflicting.conflicts[0];
    expect(line?.text).toBe('Patient sex: values differ and meet the conflict rule (0 points)');
    expect(Object.is(line?.points, 0)).toBe(true);
  });

  it('a contribution of -0 tenths is shown as 0', () => {
    const pair = pairOf(signalResults({}, 'No_Match'));
    const withNegativeZero: PairInput = {
      ...pair,
      score: {
        ...pair.score,
        contributionsTenths: { ...pair.score.contributionsTenths, narrative: -0 },
      },
    };
    const line = explainPair(withNegativeZero, cfg).conflicting.differences.at(-1);
    expect(Object.is(line?.points, 0)).toBe(true);
    expect(line?.text).toBe('Narrative: values differ (0 points)');
  });
});

describe('explainPair: end to end from invented records', () => {
  const run = (a: ReturnType<typeof record>, b: ReturnType<typeof record>) => {
    const results = comparePair(a, b, cfg);
    const pair = pairOf(results);
    return { results, pair, e: explain(pair) };
  };

  it('an Exact_Match with incomplete underlying evidence does not claim complete information', () => {
    const redactSecond: Edit = (c) => {
      const item = c.source.suspects[1];
      if (item) item.name = { ...REDACTED };
    };
    const { results, e } = run(
      record({ suspect_2_name: 'pellidone' }, ID_LOW, redactSecond),
      record({}, ID_HIGH),
    );
    const products = signalOf(results, 'suspectProducts');
    expect(products).toMatchObject({ outcome: 'Exact_Match', credit: 1, incompleteEvidence: true });
    const line = e.supporting.find((l) => l.signal === 'suspectProducts');
    expect(line?.text).toBe('Suspect products: values match after normalization (+20 points)');
    const all = JSON.stringify(e).toLowerCase();
    for (const word of [
      'complete',
      'all values',
      'identical',
      'every',
      'pellidone',
      '[redacted]',
    ]) {
      expect(all).not.toContain(word);
    }
  });

  it('all values redacted in one record: nine redacted lines, 0 points, no text leaked', () => {
    const redactAll: Edit = (c) => {
      c.caseReference = { ...REDACTED };
      c.source.receiptDate = { ...REDACTED };
      c.source.patient.age = { ...REDACTED };
      c.source.patient.sex = { ...REDACTED };
      c.source.reporter.qualification = { ...REDACTED };
      c.source.reporter.country = { ...REDACTED };
      for (const s of c.source.suspects) {
        s.name = { ...REDACTED };
        s.startDate = { ...REDACTED };
      }
      for (const ev of c.source.events) {
        ev.term = { ...REDACTED };
        ev.onsetDate = { ...REDACTED };
      }
      c.source.narrative = { ...REDACTED };
    };
    const { pair, e } = run(record({}, ID_LOW, redactAll), record({}, ID_HIGH));
    expect(e.supporting).toEqual([]);
    expect(e.notCompared.map((l) => [l.outcome, l.points])).toEqual(
      Array(9).fill(['Not_Comparable', 0]),
    );
    expect(
      e.notCompared.every((l) => l.text.endsWith(': redacted in at least one record (0 points)')),
    ).toBe(true);
    expect(pair.score.prePenaltyTenths).toBe(0);
    const all = JSON.stringify(e);
    for (const text of [
      '[REDACTED]',
      'SYN-0001',
      'syn 0001',
      'Zentravir',
      'zentravir',
      'Rash generalised',
      'rash generalised',
      'female',
      'physician',
      'ZZ',
      '2026',
      'developed',
    ]) {
      expect(all).not.toContain(text);
    }
  });

  it('gives the same explanation whatever the argument order', () => {
    const a = record({}, ID_LOW);
    const b = record(
      { case_reference: 'SYN-0002', patient_sex: 'male', event_1_onset_date: '' },
      ID_HIGH,
    );
    const forward = run(a, b).e;
    const backward = run(b, a).e;
    expect(canonicalJson(backward)).toBe(canonicalJson(forward));
    expect(forward.conflicting.conflicts.map((l) => l.signal)).toEqual(['sex']);
    expect(forward.notCompared.map((l) => l.text)).toEqual([
      'Onset date: blank in at least one record (0 points)',
    ]);
  });

  it('changes no StoredCase, ComparableRecord, SignalResult, pair, or configuration', () => {
    const caseA: StoredCase = deepFreeze(structuredClone(storedCase()));
    const caseB: StoredCase = deepFreeze(
      structuredClone(storedCase({ patient_sex: 'male', narrative: '' })),
    );
    const config = deepFreeze(structuredClone(cfg));
    const before = canonicalJson([caseA, caseB, config]);
    const a = deepFreeze({ ...toComparable(caseA, config), recordId: ID_LOW });
    const b = deepFreeze({ ...toComparable(caseB, config), recordId: ID_HIGH });
    const pair = deepFreeze(pairOf(comparePair(a, b, config), config));
    const pairBefore = canonicalJson(pair);
    const e = explainPair(pair, config);
    expect(explanationProblems(pair, e)).toEqual([]);
    expect(canonicalJson(pair)).toBe(pairBefore);
    expect(canonicalJson([caseA, caseB, config])).toBe(before);
  });
});

describe('explainPair: immutability and determinism', () => {
  const retained = () =>
    pairOf(
      signalResults(
        {
          suspectProducts: 'Exact_Match',
          eventTerms: 'Exact_Match',
          ageGroup: 'Conflict',
          sex: 'Conflict',
        },
        'No_Match',
      ),
    );

  it('accepts deeply frozen input, leaves it unchanged, and shares no object with it', () => {
    const pair = deepFreeze(retained());
    const config = deepFreeze(structuredClone(cfg));
    const before = canonicalJson([pair, config]);
    const e = explainPair(pair, config);
    expect(canonicalJson([pair, config])).toBe(before);
    expect(e.caps[0]).not.toBe(pair.appliedCaps[0]);
    expect(e.retention).not.toBe(pair.retentionReason);
    expect(e.retention?.conflicts).not.toBe(pair.retentionReason?.conflicts);
    expect(e.caps).not.toBe(pair.appliedCaps);
  });

  it('gives byte-for-byte identical output for identical input', () => {
    const first = canonicalJson(explainPair(retained(), cfg));
    const second = canonicalJson(explainPair(retained(), cfg));
    expect(second).toBe(first);
    expect(JSON.stringify(explainPair(retained(), cfg))).toBe(
      JSON.stringify(explainPair(retained(), cfg)),
    );
  });
});

describe('explainPair: refuses inconsistent input', () => {
  const base = () =>
    pairOf(signalResults({ suspectProducts: 'Exact_Match', sex: 'Conflict' }, 'No_Match'));
  const retainedPair = () =>
    pairOf(
      signalResults(
        {
          suspectProducts: 'Exact_Match',
          eventTerms: 'Exact_Match',
          ageGroup: 'Conflict',
          sex: 'Conflict',
        },
        'No_Match',
      ),
    );
  const contribution = (p: PairInput, id: SignalId, tenths: number): PairInput => ({
    ...p,
    score: { ...p.score, contributionsTenths: { ...p.score.contributionsTenths, [id]: tenths } },
  });
  it.each<[string, () => PairInput]>([
    ['a missing signal', () => ({ ...base(), signals: base().signals.slice(1) })],
    ['a repeated signal', () => ({ ...base(), signals: [...base().signals, base().signals[8]!] })],
    ['a Conflict with a positive contribution', () => contribution(base(), 'sex', 150)],
    ['a No_Match with a negative contribution', () => contribution(base(), 'narrative', -10)],
    [
      'an Exact_Match with a negative contribution',
      () => contribution(base(), 'suspectProducts', -200),
    ],
    ['a missing contribution', () => contribution(base(), 'narrative', Number.NaN)],
    ['a fractional number of tenths', () => contribution(base(), 'suspectProducts', 199.5)],
    [
      'a Missing outcome without an absent reason',
      () => {
        const p = pairOf(signalResults({ narrative: 'Missing' }, 'No_Match'));
        const signals = p.signals.map((r) => {
          const copy = { ...r };
          if (copy.signal === 'narrative') delete copy.absentReason;
          return copy;
        });
        return { ...p, signals };
      },
    ],
    [
      'a Missing outcome with the reason "redacted"',
      () => pairOf(signalResults({ narrative: 'Missing' }, 'No_Match', { narrative: 'redacted' })),
    ],
    [
      'a No_Match with an absent reason',
      () => {
        const p = base();
        return {
          ...p,
          signals: p.signals.map((r) =>
            r.signal === 'narrative' ? { ...r, absentReason: 'blank' as const } : r,
          ),
        };
      },
    ],
    [
      'sharedReference that does not fit the case reference',
      () => ({ ...base(), sharedReference: true }),
    ],
    ['an omitted cap', () => ({ ...base(), appliedCaps: [] })],
    [
      'an extra cap',
      () => ({
        ...base(),
        appliedCaps: [...base().appliedCaps, { signal: 'ageGroup', capBand: 'moderate' }],
      }),
    ],
    [
      'a missing Retention_Reason under Conflict_Retention',
      () => {
        const p = retainedPair();
        delete p.retentionReason;
        return p;
      },
    ],
    [
      'a Retention_Reason without Conflict_Retention',
      () => ({ ...retainedPair(), conflictRetention: false }),
    ],
    [
      'a Retention_Reason with a wrong penalty',
      () => {
        const p = retainedPair();
        const r = p.retentionReason!;
        return {
          ...p,
          retentionReason: {
            ...r,
            conflicts: [
              { signal: 'sex', penaltyPoints: 5 },
              { signal: 'ageGroup', penaltyPoints: 10 },
            ],
          },
        };
      },
    ],
    [
      'a Retention_Reason with another score',
      () => {
        const p = retainedPair();
        return { ...p, retentionReason: { ...p.retentionReason!, similarityTenths: 160 } };
      },
    ],
  ])('refuses %s', (_, make) => {
    expect(() => explainPair(make(), cfg)).toThrow(RangeError);
  });
});

describe('the explanation oracle detects faulty explanations (negative controls)', () => {
  const pair = pairOf(
    signalResults(
      {
        caseReference: 'Exact_Match',
        suspectProducts: 'Exact_Match',
        sex: 'Conflict',
        narrative: 'Missing',
      },
      'No_Match',
    ),
  );
  const good = () => structuredClone(explainPair(pair, cfg));
  it('accepts the correct explanation', () => {
    expect(explanationProblems(pair, good())).toEqual([]);
  });
  it.each<[string, (e: PairExplanation) => void]>([
    ['a missing signal', (e) => void e.conflicting.differences.pop()],
    ['a duplicated signal', (e) => void e.supporting.push({ ...e.supporting[0]! })],
    [
      'a signal in the wrong section',
      (e) => {
        const line = e.conflicting.conflicts.pop()!;
        e.conflicting.differences.push(line);
      },
    ],
    ['an omitted shared-reference note', (e) => void e.notes.shift()],
    ['an omitted missing-information note', (e) => void e.notes.splice(1, 1)],
    ['an omitted heuristic-score note', (e) => void e.notes.pop()],
    ['a positive conflict penalty', (e) => void (e.conflicting.conflicts[0]!.points = 15)],
    [
      'a wrong penalty sign in the text',
      (e) =>
        void (e.conflicting.conflicts[0]!.text =
          'Patient sex: values differ and meet the conflict rule (+15 points)'),
    ],
    [
      'leaked redacted text',
      (e) => void (e.notCompared[0]!.text = 'Narrative: [REDACTED] (0 points)'),
    ],
    ['a wrong label', (e) => void ((e as { label: string }).label = 'AI suggestion')],
    ['an omitted cap', (e) => void (e.caps = [])],
    [
      'a manufactured Retention_Reason',
      (e) =>
        void (e.retention = {
          prePenaltyTenths: 0,
          reportingThreshold: 40,
          similarityTenths: 0,
          conflicts: [],
          text: 'x',
        }),
    ],
    ['lines out of order', (e) => void e.conflicting.differences.reverse()],
  ])('reports %s', (_, mutate) => {
    const e = good();
    mutate(e);
    expect(explanationProblems(pair, e).length).toBeGreaterThan(0);
  });
});
