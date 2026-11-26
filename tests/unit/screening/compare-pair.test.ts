// Unit tests for comparePair (task 6.3; design 5.1, 5.3, 5.7; ADS-3.1 to ADS-3.3,
// ADS-3.6 to ADS-3.10, ADS-3.13, ADS-4.6). Every value is invented. These tests
// check rule output only; they say nothing about whether two records describe the
// same case or patient, and the rules are unvalidated demonstration heuristics.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import { SIGNAL_IDS } from '../../../src/core/config/index.ts';
import { comparePair, compareDateValues, toComparable } from '../../../src/core/screening/index.ts';
import type { SignalId, SignalResult } from '../../../src/core/types.ts';
import { readDateRange } from '../../../src/core/validation/dates.ts';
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
import { deepFreeze, storedCase } from '../../support/stored-case.ts';

interface Options {
  editA?: Edit | undefined;
  editB?: Edit | undefined;
  config?: typeof cfg;
}

function compare(
  a: Readonly<Record<string, string>> = {},
  b: Readonly<Record<string, string>> = {},
  options: Options = {},
): SignalResult[] {
  const config = options.config ?? cfg;
  return comparePair(
    record(a, ID_LOW, options.editA, config),
    record(b, ID_HIGH, options.editB, config),
    config,
  );
}

function one(
  id: SignalId,
  a: Readonly<Record<string, string>> = {},
  b: Readonly<Record<string, string>> = {},
  options: Options = {},
): SignalResult {
  return signalOf(compare(a, b, options), id);
}

function date(text: string) {
  const range = readDateRange(text);
  if (range === null) throw new Error('unreadable test date');
  return range;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('comparePair: structure, order, determinism (design 5.7)', () => {
  it('returns nine results, one per signal in the documented order, for an identical pair', () => {
    const results = compare();
    expect(results.map((r) => r.signal)).toEqual([...SIGNAL_IDS]);
    for (const r of results) {
      expect(r.outcome).toBe('Exact_Match');
      expect(r.credit).toBe(1);
      expect(r.absentReason).toBeUndefined();
    }
  });

  it('orders the records by Record_ID, so argument order does not change the results', () => {
    const low = record({ suspect_1_name: 'Corvamib' }, ID_LOW);
    const high = record({ suspect_1_name: 'Zentravir' }, ID_HIGH);
    const forward = comparePair(low, high, cfg);
    const backward = comparePair(high, low, cfg);
    expect(canonicalJson(backward)).toBe(canonicalJson(forward));
    expect(signalOf(forward, 'suspectProducts').sourceA).toBe('Corvamib');
    expect(signalOf(forward, 'suspectProducts').sourceB).toBe('Zentravir');
  });

  it('is deterministic and changes neither the records, the stored cases, nor the configuration', () => {
    const caseA = deepFreeze(structuredClone(storedCase({ patient_sex: 'male' })));
    const caseB = deepFreeze(structuredClone(storedCase({ patient_age: '70' })));
    const caseBefore = canonicalJson([caseA, caseB]);
    const a = deepFreeze({ ...toComparable(caseA, cfg), recordId: ID_LOW });
    const b = deepFreeze({ ...toComparable(caseB, cfg), recordId: ID_HIGH });
    const recordsBefore = canonicalJson([a, b]);
    const configBefore = canonicalJson(cfg);
    const first = comparePair(a, b, cfg);
    const second = comparePair(a, b, cfg);
    expect(canonicalJson(first)).toBe(canonicalJson(second));
    expect(canonicalJson([a, b])).toBe(recordsBefore);
    expect(canonicalJson([caseA, caseB])).toBe(caseBefore);
    expect(canonicalJson(cfg)).toBe(configBefore);
  });

  it('returns new objects: changing a result does not change the comparable records', () => {
    const a = record({}, ID_LOW);
    const b = record({}, ID_HIGH);
    const before = canonicalJson([a, b]);
    const results = comparePair(a, b, cfg);
    for (const r of results) {
      for (const field of [...r.sourceFieldsA, ...r.sourceFieldsB]) {
        field.sourceText = 'changed';
        if (field.date) field.date.earliest = -1;
      }
    }
    expect(canonicalJson([a, b])).toBe(before);
  });

  it('writes nothing to the console and never returns redacted pre-screening text', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    // "Anna Berg" (invented) matches the weak personal-name-like pattern, so the
    // privacy screener stores the Redacted_Placeholder instead of the text.
    const a = record({
      narrative: 'reported by Anna Berg',
      reporter_qualification: 'zz Anna Berg',
    });
    expect(a.signals.narrative.sourceText).toEqual(['[REDACTED]']);
    const results = comparePair(a, record({}, ID_HIGH), cfg);
    const json = JSON.stringify(results);
    expect(json).not.toContain('Anna');
    expect(json).not.toContain('Berg');
    expect(signalOf(results, 'narrative').outcome).toBe('Not_Comparable');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('refuses a configuration without a required setting, with a message that holds no case data', () => {
    const broken = structuredClone(cfg);
    delete broken.signals.onsetDate.toleranceDays;
    expect(() => comparePair(record(), record({}, ID_HIGH), broken)).toThrow(
      'The screening configuration has no usable toleranceDays for onsetDate.',
    );
  });
});

describe('comparePair: absent-information precedence (design 5.3; Conflicts C4; ADS-3.13)', () => {
  const redactRef: Edit = (c) => {
    c.caseReference = { ...REDACTED };
  };
  it.each([
    ['redacted against stated', { editA: redactRef }, {}, 'Not_Comparable', 'redacted'],
    [
      'redacted against blank',
      { editA: redactRef },
      { case_reference: '' },
      'Not_Comparable',
      'redacted',
    ],
    ['blank against stated', {}, { case_reference: '' }, 'Missing', 'blank'],
    [
      'blank against unknown',
      { a: { case_reference: 'unknown' } },
      { case_reference: '' },
      'Missing',
      'blank',
    ],
    [
      'unknown against stated',
      {},
      { case_reference: 'not known' },
      'Unknown_Stated',
      'stated-unknown',
    ],
    [
      'punctuation only against stated',
      {},
      { case_reference: '---' },
      'Not_Comparable',
      'not-comparable',
    ],
  ] as const)('caseReference: %s', (_, optionsA, b, outcome, reason) => {
    const a = 'a' in optionsA ? optionsA.a : {};
    const editA = 'editA' in optionsA ? optionsA.editA : undefined;
    const r = one('caseReference', a, b, { editA });
    expect(r.outcome).toBe(outcome);
    expect(r.absentReason).toBe(reason);
    expect(r.credit).toBe(0);
  });

  it('two redacted values are never a match: the placeholder carries no information', () => {
    const results = compare(
      {},
      {},
      {
        editA: (c) => {
          c.caseReference = { ...REDACTED };
          c.source.narrative = { ...REDACTED };
          c.source.patient.sex = { ...REDACTED };
        },
        editB: (c) => {
          c.caseReference = { ...REDACTED };
          c.source.narrative = { ...REDACTED };
          c.source.patient.sex = { ...REDACTED };
        },
      },
    );
    for (const id of ['caseReference', 'narrative', 'sex'] as const) {
      const r = signalOf(results, id);
      expect(r.outcome).toBe('Not_Comparable');
      expect(r.credit).toBe(0);
      expect(r.comparisonA).toBe('');
      expect(r.comparisonB).toBe('');
      expect(r.sourceA).toBe('[REDACTED]');
    }
  });

  it('two Explicit_Unknown_Values are Unknown_Stated, never a match', () => {
    const r = one('narrative', { narrative: 'unknown' }, { narrative: 'Unknown' });
    expect(r.outcome).toBe('Unknown_Stated');
    expect(r.credit).toBe(0);
  });
});

describe('comparePair: caseReference, exact only (design 5.3; ADS-3.3)', () => {
  it('gives Exact_Match for references identical after normalization', () => {
    const r = one('caseReference', { case_reference: 'SYN-0001' }, { case_reference: 'syn 0001' });
    expect(r).toMatchObject({ outcome: 'Exact_Match', credit: 1, method: 'exact' });
    expect(r.comparisonA).toBe('syn 0001');
  });

  it('gives No_Match for references that differ by one character (never approximate)', () => {
    const r = one('caseReference', { case_reference: 'SYN-0001' }, { case_reference: 'SYN-0002' });
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0 });
  });

  it('still compares the other eight signals independently when references are identical', () => {
    const b = { patient_sex: 'male', suspect_1_name: 'Corvamib', narrative: 'itching only' };
    const shared = compare({}, b);
    const different = compare({}, { ...b, case_reference: 'SYN-0999' });
    expect(signalOf(shared, 'caseReference').outcome).toBe('Exact_Match');
    expect(signalOf(different, 'caseReference').outcome).toBe('No_Match');
    expect(shared.slice(1)).toEqual(different.slice(1));
    expect(signalOf(shared, 'sex').outcome).toBe('Conflict');
    expect(signalOf(shared, 'suspectProducts').outcome).toBe('No_Match');
  });
});

describe('comparePair: ageGroup (design 5.3, 5.5; ADS-3.5, ADS-3.6)', () => {
  it.each([
    ['same group', '34', 'years', '40', 'years', 'Exact_Match', 1],
    ['adjacent groups (approximate)', '34', 'years', '50', 'years', 'Approximate_Match', 0.5],
    ['two steps apart', '34', 'years', '70', 'years', 'Conflict', 0],
    ['five steps apart', '1', 'years', '70', 'years', 'Conflict', 0],
    ['18 months and 1 year (same group)', '18', 'months', '1', 'years', 'Exact_Match', 1],
    ['24 months and 1 year (adjacent)', '24', 'months', '1', 'years', 'Approximate_Match', 0.5],
    ['730 days and 104 weeks', '730', 'days', '104', 'weeks', 'Exact_Match', 1],
  ] as const)('%s', (_, ageA, unitA, ageB, unitB, outcome, credit) => {
    const r = one(
      'ageGroup',
      { patient_age: ageA, patient_age_unit: unitA },
      { patient_age: ageB, patient_age_unit: unitB },
    );
    expect(r).toMatchObject({ outcome, credit, method: 'age-group' });
  });

  it('shows the derived group identifiers as Comparison_Values', () => {
    const r = one('ageGroup', {}, { patient_age: '50' });
    expect(r.comparisonA).toBe('age-18-45');
    expect(r.comparisonB).toBe('age-45-65');
    expect(r.sourceA).toBe('34; years');
  });

  it('gives No_Match for adjacent groups when the configuration says "no_match"', () => {
    const config = configWith((c) => {
      c.adjacentAgeGroups = 'no_match';
    });
    const r = one('ageGroup', {}, { patient_age: '50' }, { config });
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0 });
  });

  it('follows configured group boundaries, not fixed ones', () => {
    const config = configWith((c) => {
      c.ageGroups = [
        { id: 'g1', label: 'invented 1', minYears: 0, maxYearsExclusive: 30 },
        { id: 'g2', label: 'invented 2', minYears: 30, maxYearsExclusive: 60 },
        { id: 'g3', label: 'invented 3', minYears: 60, maxYearsExclusive: null },
      ];
    });
    expect(one('ageGroup', {}, { patient_age: '50' }, { config }).outcome).toBe('Exact_Match');
    expect(one('ageGroup', {}, { patient_age: '29' }, { config }).outcome).toBe(
      'Approximate_Match',
    );
    expect(one('ageGroup', { patient_age: '10' }, { patient_age: '60' }, { config }).outcome).toBe(
      'Conflict',
    );
  });

  it.each([
    ['unsupported unit', { patient_age_unit: 'hours' }, 'Not_Comparable', 'not-comparable'],
    ['unreadable age', { patient_age: 'abc' }, 'Not_Comparable', 'not-comparable'],
    ['blank age', { patient_age: '' }, 'Missing', 'blank'],
    ['unknown unit', { patient_age_unit: 'unknown' }, 'Unknown_Stated', 'stated-unknown'],
  ] as const)('%s gives an absent outcome', (_, b, outcome, reason) => {
    const r = one('ageGroup', {}, b);
    expect(r).toMatchObject({ outcome, absentReason: reason, credit: 0 });
  });
});

describe('comparePair: sex, controlled value (design 5.3; ADS-3.7)', () => {
  it('gives Conflict for different stated values from the list', () => {
    expect(one('sex', {}, { patient_sex: 'male' })).toMatchObject({
      outcome: 'Conflict',
      credit: 0,
      method: 'controlled-value',
    });
  });
  it('gives Exact_Match for the same value written in a different case', () => {
    expect(one('sex', { patient_sex: 'FEMALE' }, { patient_sex: ' female ' }).outcome).toBe(
      'Exact_Match',
    );
  });
  it('gives Not_Comparable for a value outside the list, also against a blank value', () => {
    expect(one('sex', {}, { patient_sex: 'other' })).toMatchObject({
      outcome: 'Not_Comparable',
      absentReason: 'not-comparable',
    });
    expect(one('sex', { patient_sex: 'other' }, { patient_sex: '' }).outcome).toBe(
      'Not_Comparable',
    );
    expect(one('sex', { patient_sex: 'other' }, { patient_sex: 'other' }).outcome).toBe(
      'Not_Comparable',
    );
  });
  it('gives Missing for blank and Unknown_Stated for unknown', () => {
    expect(one('sex', {}, { patient_sex: '' }).outcome).toBe('Missing');
    expect(one('sex', {}, { patient_sex: 'not reported' }).outcome).toBe('Unknown_Stated');
  });
});

describe('comparePair: suspect products and event terms (design 5.3; ADS-3.8, ADS-4.6, ADS-4.8)', () => {
  it('gives Exact_Match for names that differ only in case and punctuation', () => {
    const r = one(
      'eventTerms',
      { event_1_term: 'Rash, generalised' },
      { event_1_term: 'rash generalised' },
    );
    expect(r).toMatchObject({ outcome: 'Exact_Match', credit: 1, method: 'levenshtein' });
    expect(r.items).toEqual([
      {
        a: 'rash generalised',
        b: 'rash generalised',
        outcome: 'exact',
        similarity: 1,
        fieldA: 'event_1_term',
        fieldB: 'event_1_term',
        sourceA: 'Rash, generalised',
        sourceB: 'rash generalised',
      },
    ]);
  });

  it('gives Approximate_Match with credit 0.6 for Levenshtein similarity 0.9 (worked example 2)', () => {
    const r = one('suspectProducts', {}, { suspect_1_name: 'zentravire' });
    expect(r).toMatchObject({ outcome: 'Approximate_Match', credit: 0.6 });
    expect(r.items?.[0]).toMatchObject({ outcome: 'approximate', similarity: 0.9 });
  });

  it('gives No_Match for an invented brand-like name and an invented ingredient-like name', () => {
    const r = one('suspectProducts', {}, { suspect_1_name: 'corvastatin sodium' });
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0 });
    expect(r.items?.map((item) => item.outcome)).toEqual(['no-counterpart', 'no-counterpart']);
  });

  it('pairs several items one to one and records unmatched items', () => {
    const r = one(
      'suspectProducts',
      { suspect_1_name: 'Zentravir', suspect_2_name: 'Corvamib', suspect_3_name: 'Pellidone' },
      { suspect_1_name: 'corvamib', suspect_2_name: 'zentravire' },
    );
    expect(r.items?.map((i) => [i.outcome, i.a, i.b])).toEqual([
      ['exact', 'corvamib', 'corvamib'],
      ['approximate', 'zentravir', 'zentravire'],
      ['no-counterpart', 'pellidone', undefined],
    ]);
    expect(r.itemCounts).toEqual({
      usableA: 3,
      usableB: 2,
      excludedA: 0,
      excludedB: 0,
      exact: 1,
      approximate: 1,
      unmatchedA: 1,
      unmatchedB: 0,
    });
    expect(r.credit).toBeCloseTo((1 + 0.6) / 3, 12);
    expect(r.outcome).toBe('Approximate_Match');
  });

  it('never counts one item twice: a repeated item pairs with one counterpart only', () => {
    const r = one(
      'suspectProducts',
      { suspect_1_name: 'Zentravir', suspect_2_name: 'zentravir' },
      { suspect_1_name: 'ZENTRAVIR' },
    );
    expect(r.itemCounts).toMatchObject({ exact: 1, unmatchedA: 1 });
    expect(r.credit).toBe(0.5);
    expect(r.outcome).toBe('Approximate_Match');
  });

  it('breaks similarity ties by the sorted order of the Comparison_Values', () => {
    const r = one(
      'suspectProducts',
      { suspect_1_name: 'abcdefghij' },
      { suspect_1_name: 'abcdefghiz', suspect_2_name: 'abcdefghik' },
    );
    expect(r.items?.[0]).toMatchObject({
      outcome: 'approximate',
      a: 'abcdefghij',
      b: 'abcdefghik',
    });
    expect(r.items?.[1]).toMatchObject({ outcome: 'no-counterpart', b: 'abcdefghiz' });
  });
});

describe('comparePair: usable-item denominator (scientific-lead approval 2, task 6.3)', () => {
  const second =
    (value: typeof REDACTED | null, text = 'x'): Edit =>
    (c) => {
      const item = c.source.suspects[1];
      if (item && value) item.name = { ...value };
      else if (item) item.name = { text, blank: false, explicitUnknown: false, redacted: false };
    };

  it.each([
    ['redacted', { suspect_2_name: 'placeholder' }, second(REDACTED), 'redacted'],
    ['stated as unknown', { suspect_2_name: 'unknown' }, undefined, 'stated-unknown'],
    ['unreadable (punctuation only)', { suspect_2_name: '---' }, undefined, 'not-comparable'],
  ] as const)(
    'an item %s is left out of the denominator, kept in sourceFields, and marks the evidence incomplete',
    (_, overrides, editA, reason) => {
      const r = one('suspectProducts', overrides, {}, { editA });
      expect(r).toMatchObject({ outcome: 'Exact_Match', credit: 1 });
      expect(r.itemCounts).toMatchObject({ usableA: 1, usableB: 1, excludedA: 1, exact: 1 });
      expect(r.incompleteEvidence).toBe(true);
      expect(r.items).toHaveLength(1);
      expect(r.sourceFieldsA[1]).toMatchObject({
        field: 'suspect_2_name',
        absent: reason,
        comparisonValue: '',
      });
      expect(r.items?.some((i) => i.fieldA === 'suspect_2_name')).toBe(false);
    },
  );

  it('a blank position is ignored and does not mark the evidence incomplete', () => {
    const r = one('suspectProducts', { suspect_1_name: '', suspect_2_name: 'Zentravir' }, {});
    expect(r).toMatchObject({ outcome: 'Exact_Match', incompleteEvidence: false });
    expect(r.itemCounts).toMatchObject({ usableA: 1, excludedA: 0 });
    expect(r.sourceFieldsA.map((f) => f.absent)).toEqual(['blank', null]);
  });

  it('unavailable items on both sides never pair with each other (negative control)', () => {
    const both = { suspect_2_name: 'unknown', suspect_3_name: '---' };
    const redact: Edit = (c) => {
      const item = c.source.suspects[1];
      if (item) item.name = { ...REDACTED };
    };
    for (const options of [{}, { editA: redact, editB: redact }]) {
      const r = one('suspectProducts', both, both, options);
      expect(r.items?.map((i) => i.outcome)).toEqual(['exact']);
      expect(r.itemCounts).toMatchObject({ usableA: 1, usableB: 1, exact: 1, approximate: 0 });
      expect(r.itemCounts?.excludedA).toBe(2);
    }
  });

  it('unavailable items do not inflate the number of matches: same credit as when blank', () => {
    const base = { suspect_1_name: 'Zentravir', suspect_2_name: 'Corvamib' };
    const other = { suspect_1_name: 'zentravir', suspect_2_name: 'pellidone' };
    const withBlank = one('suspectProducts', { ...base, suspect_3_name: '' }, other);
    const withUnknown = one(
      'suspectProducts',
      { ...base, suspect_3_name: 'unknown' },
      {
        ...other,
        suspect_3_name: 'unknown',
      },
    );
    expect(withUnknown.credit).toBe(withBlank.credit);
    expect(withUnknown.credit).toBe(0.5);
    expect(withUnknown.items).toEqual(withBlank.items);
  });

  it('gives zero credit when either side has no usable item, with the documented absent outcome', () => {
    const allUnknown = { suspect_1_name: 'unknown' };
    expect(one('suspectProducts', allUnknown, {})).toMatchObject({
      outcome: 'Unknown_Stated',
      credit: 0,
      items: [],
    });
    expect(one('eventTerms', { event_1_term: '' }, {})).toMatchObject({
      outcome: 'Missing',
      credit: 0,
    });
    const redacted = one(
      'suspectProducts',
      {},
      {},
      {
        editA: (c) => {
          const item = c.source.suspects[0];
          if (item) item.name = { ...REDACTED };
        },
      },
    );
    expect(redacted).toMatchObject({
      outcome: 'Not_Comparable',
      absentReason: 'redacted',
      credit: 0,
    });
    expect(redacted.itemCounts).toMatchObject({ usableA: 0, usableB: 1, exact: 0 });
  });
});

describe('comparePair: dates (design 5.3; ADS-3.9, ADS-3.10; Conflicts C14)', () => {
  it.each([
    ['identical', '2026-02-22', 'Exact_Match', 1],
    ['2 days apart', '2026-02-24', 'Approximate_Match', 0.6],
    ['3 days apart (tolerance)', '2026-02-19', 'Approximate_Match', 0.6],
    ['4 days apart', '2026-02-26', 'No_Match', 0],
    ['180 days apart', '2026-08-21', 'No_Match', 0],
    ['181 days apart', '2026-08-22', 'Conflict', 0],
    ['partial month containing the date', '2026-02', 'Approximate_Match', 0.6],
    ['partial year containing the date', '2026', 'Approximate_Match', 0.6],
    ['partial month far apart (never Conflict)', '2020-01', 'No_Match', 0],
  ] as const)('onsetDate: %s', (_, onsetB, outcome, credit) => {
    const r = one('onsetDate', {}, { event_1_onset_date: onsetB });
    expect(r).toMatchObject({ outcome, credit, method: 'date-tolerance' });
  });

  it('turns the onset Conflict rule off when conflictDays is null', () => {
    const config = configWith((c) => {
      c.signals.onsetDate.conflictDays = null;
    });
    expect(one('onsetDate', {}, { event_1_onset_date: '2027-01-01' }, { config }).outcome).toBe(
      'No_Match',
    );
  });

  it('applies a configured tolerance', () => {
    const config = configWith((c) => {
      c.signals.onsetDate.toleranceDays = 0;
    });
    expect(one('onsetDate', {}, { event_1_onset_date: '2026-02-23' }, { config }).outcome).toBe(
      'No_Match',
    );
  });

  it.each([
    ['2026-03', '2026-04-01', 'Not_Comparable'],
    ['2026-03', '2026-04', 'Not_Comparable'],
    ['2026-03', '2026-03', 'Exact_Match'],
    ['2026', '2026-02', 'Approximate_Match'],
    ['2025', '2026-06-01', 'No_Match'],
    ['2026', '2027-01-02', 'Not_Comparable'],
    ['2026-01', '2026-02-05', 'No_Match'],
  ] as const)('partial dates: %s against %s gives %s', (a, b, outcome) => {
    const rule = { toleranceDays: 3, conflictDays: 180 };
    expect(compareDateValues(date(a), date(b), rule)).toBe(outcome);
    expect(compareDateValues(date(b), date(a), rule)).toBe(outcome);
  });

  it('records an ambiguous partial onset date as Not_Comparable with the reason "not-comparable"', () => {
    const r = one(
      'onsetDate',
      { event_1_onset_date: '2026-03' },
      { event_1_onset_date: '2026-04-01' },
    );
    expect(r).toMatchObject({
      outcome: 'Not_Comparable',
      absentReason: 'not-comparable',
      credit: 0,
    });
  });
});

describe('comparePair: earliest readable onset date (scientific-lead approval 1, task 6.3)', () => {
  const twoEvents = { event_2_term: 'pruritus' };
  const redactOnset1: Edit = (c) => {
    const event = c.source.events[0];
    if (event) event.onsetDate = { ...REDACTED };
  };

  it('mixed readable and redacted: compares the readable date and keeps the redacted one', () => {
    const r = one(
      'onsetDate',
      { ...twoEvents, event_2_onset_date: '2026-02-22' },
      {},
      {
        editA: redactOnset1,
      },
    );
    expect(r).toMatchObject({ outcome: 'Exact_Match', incompleteEvidence: true });
    expect(r.sourceFieldsA[0]).toMatchObject({ field: 'event_1_onset_date', absent: 'redacted' });
    expect(r.itemCounts).toMatchObject({ usableA: 1, excludedA: 1 });
  });

  it.each([
    ['unreadable', '04/03/2026', 'not-comparable'],
    ['stated as unknown', 'unknown', 'stated-unknown'],
  ] as const)('mixed readable and %s: the readable date is compared', (_, first, reason) => {
    const r = one(
      'onsetDate',
      { ...twoEvents, event_1_onset_date: first, event_2_onset_date: '2026-02-25' },
      {},
    );
    expect(r).toMatchObject({
      outcome: 'Approximate_Match',
      credit: 0.6,
      incompleteEvidence: true,
    });
    expect(r.comparisonA).toBe('2026-02-25');
    expect(r.sourceFieldsA[0]).toMatchObject({ absent: reason, comparisonValue: '' });
  });

  it('a readable date with a blank second onset date is not marked incomplete', () => {
    const r = one('onsetDate', { ...twoEvents, event_2_onset_date: '' }, {});
    expect(r).toMatchObject({ outcome: 'Exact_Match', incompleteEvidence: false });
  });

  it('unavailable onset dates on both sides are never matching evidence', () => {
    const r = one(
      'onsetDate',
      { ...twoEvents, event_2_onset_date: '2026-02-22' },
      { ...twoEvents, event_2_onset_date: '2026-09-01' },
      { editA: redactOnset1, editB: redactOnset1 },
    );
    expect(r.outcome).toBe('Conflict');
    expect(r.credit).toBe(0);
  });

  it.each([
    ['redacted and unknown', 'placeholder', 'unknown', true, 'Not_Comparable', 'redacted'],
    ['unreadable and unknown', '04/03/2026', 'unknown', false, 'Not_Comparable', 'not-comparable'],
    ['unknown and blank', 'unknown', '', false, 'Unknown_Stated', 'stated-unknown'],
    ['all blank', '', '', false, 'Missing', 'blank'],
  ] as const)(
    'all unavailable (%s): documented absence precedence',
    (_, first, secondDate, redact, outcome, reason) => {
      const r = one(
        'onsetDate',
        { ...twoEvents, event_1_onset_date: first, event_2_onset_date: secondDate },
        {},
        redact ? { editA: redactOnset1 } : {},
      );
      expect(r).toMatchObject({ outcome, absentReason: reason, credit: 0 });
      expect(r.comparisonA).toBe('');
    },
  );
});

describe('comparePair: otherDates composite (design 5.3; ADS-3.9)', () => {
  it('gives Exact_Match when both sub-dates are identical', () => {
    const r = one('otherDates');
    expect(r).toMatchObject({ outcome: 'Exact_Match', credit: 1, method: 'composite' });
    expect(r.subResults?.map((s) => [s.field, s.outcome])).toEqual([
      ['receipt_date', 'Exact_Match'],
      ['suspect_1_start_date', 'Exact_Match'],
    ]);
  });
  it('averages sub-date credits (Exact 1, Approximate 0.6)', () => {
    const r = one('otherDates', {}, { receipt_date: '2026-03-06' });
    expect(r.outcome).toBe('Approximate_Match');
    expect(r.credit).toBeCloseTo(0.8, 12);
  });
  it('never gives a Conflict, even for sub-dates far apart', () => {
    const r = one(
      'otherDates',
      {},
      { receipt_date: '2027-12-01', suspect_1_start_date: '2027-11-01' },
    );
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0 });
    expect(r.subResults?.every((s) => s.outcome === 'No_Match')).toBe(true);
  });
  it('leaves out an absent or ambiguous sub-date', () => {
    const blank = one('otherDates', {}, { suspect_1_start_date: '' });
    expect(blank).toMatchObject({ outcome: 'Exact_Match', credit: 1 });
    expect(blank.subResults?.[1]).toMatchObject({ outcome: 'Missing', absentReason: 'blank' });
    const ambiguous = one(
      'otherDates',
      { receipt_date: '2026-03' },
      { receipt_date: '2026-04-01' },
    );
    expect(ambiguous.subResults?.[0]?.outcome).toBe('Not_Comparable');
    expect(ambiguous).toMatchObject({ outcome: 'Exact_Match', credit: 1 });
  });
  it('gives the highest-precedence absent outcome when no sub-date is comparable', () => {
    const r = one('otherDates', {}, { receipt_date: 'unknown', suspect_1_start_date: '' });
    expect(r).toMatchObject({ outcome: 'Missing', absentReason: 'blank', credit: 0 });
    const n = one('otherDates', {}, { receipt_date: '04/03/2026', suspect_1_start_date: '' });
    expect(n).toMatchObject({ outcome: 'Not_Comparable', absentReason: 'not-comparable' });
  });
});

describe('comparePair: reporterContext composite (design 5.1, 5.3; ADS-3.11)', () => {
  it('gives Exact_Match for the same fictional qualification and country', () => {
    expect(one('reporterContext', {}, { reporter_country: 'zz' })).toMatchObject({
      outcome: 'Exact_Match',
      credit: 1,
    });
  });
  it('gives Approximate_Match with credit 0.5 when one sub-attribute differs', () => {
    const r = one('reporterContext', {}, { reporter_country: 'XA' });
    expect(r).toMatchObject({ outcome: 'Approximate_Match', credit: 0.5 });
    expect(r.subResults?.[1]).toMatchObject({ field: 'reporter_country', outcome: 'No_Match' });
  });
  it('gives No_Match, never Conflict, when both differ', () => {
    const r = one(
      'reporterContext',
      {},
      { reporter_country: 'XA', reporter_qualification: 'consumer' },
    );
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0 });
  });
  it('leaves out a value outside the controlled-value list', () => {
    const r = one('reporterContext', {}, { reporter_qualification: 'nurse' });
    expect(r.subResults?.[0]).toMatchObject({
      outcome: 'Not_Comparable',
      absentReason: 'not-comparable',
    });
    expect(r).toMatchObject({ outcome: 'Exact_Match', credit: 1 });
  });
  it('gives Unknown_Stated when every sub-attribute is stated as unknown', () => {
    const r = one(
      'reporterContext',
      {},
      { reporter_qualification: 'unknown', reporter_country: 'unknown' },
    );
    expect(r).toMatchObject({ outcome: 'Unknown_Stated', credit: 0 });
  });
});

describe('comparePair: narrative (design 5.3; ADS-3.12)', () => {
  it('gives Exact_Match for texts identical after normalization', () => {
    const r = one('narrative', { narrative: 'Rash on arms.' }, { narrative: 'rash  on arms' });
    expect(r).toMatchObject({ outcome: 'Exact_Match', credit: 1 });
  });
  it('gives Approximate_Match for Jaccard overlap at or above 0.5', () => {
    const r = one(
      'narrative',
      { narrative: 'rash on arms after dose' },
      { narrative: 'rash on arms after second dose' },
    );
    expect(r).toMatchObject({ outcome: 'Approximate_Match', credit: 0.6, method: 'jaccard' });
    expect(r.similarity).toBeCloseTo(5 / 6, 12);
  });
  it('gives No_Match below the threshold', () => {
    const r = one('narrative', { narrative: 'rash on arms' }, { narrative: 'itching of legs' });
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0, similarity: 0 });
  });
  it('never treats empty normalized text as similar', () => {
    const r = one('narrative', { narrative: '---' }, { narrative: '!!!' });
    expect(r).toMatchObject({ outcome: 'Not_Comparable', credit: 0 });
  });
});

describe('comparePair: composite sub-attributes that are unavailable (design 5.3; task 6.3 review)', () => {
  const redactReceipt: Edit = (c) => {
    c.source.receiptDate = { ...REDACTED };
  };
  const redactCountry: Edit = (c) => {
    c.source.reporter.country = { ...REDACTED };
  };

  it('a complete composite is not marked incomplete', () => {
    expect(one('otherDates').incompleteEvidence).toBe(false);
    expect(one('reporterContext').incompleteEvidence).toBe(false);
  });

  it.each([
    ['blank', { receipt_date: '' }, undefined, 'Missing', 'blank'],
    [
      'stated as unknown',
      { receipt_date: 'unknown' },
      undefined,
      'Unknown_Stated',
      'stated-unknown',
    ],
    ['unreadable', { receipt_date: '04/03/2026' }, undefined, 'Not_Comparable', 'not-comparable'],
    ['redacted', {}, redactReceipt, 'Not_Comparable', 'redacted'],
  ] as const)(
    'otherDates: a %s receipt date is kept, gives no credit, and marks the evidence incomplete',
    (_, b, editB, subOutcome, reason) => {
      const r = one('otherDates', {}, b, { editB });
      expect(r.subResults?.[0]).toMatchObject({
        field: 'receipt_date',
        outcome: subOutcome,
        absentReason: reason,
        credit: 0,
      });
      expect(r.sourceFieldsB[0]).toMatchObject({ field: 'receipt_date', absent: reason });
      expect(r.incompleteEvidence).toBe(true);
      expect(r.credit).toBe(1); // mean over the one compared sub-date only (design 5.3)
    },
  );

  it('otherDates: two redacted receipt dates are never matching evidence', () => {
    const r = one(
      'otherDates',
      {},
      { suspect_1_start_date: '2027-01-01' },
      {
        editA: redactReceipt,
        editB: redactReceipt,
      },
    );
    expect(r.subResults?.[0]).toMatchObject({ outcome: 'Not_Comparable', credit: 0 });
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0, incompleteEvidence: true });
  });

  it.each([
    ['blank', { reporter_country: '' }, undefined, 'Missing', 'blank'],
    [
      'stated as unknown',
      { reporter_country: 'not known' },
      undefined,
      'Unknown_Stated',
      'stated-unknown',
    ],
    ['outside the list', { reporter_country: 'QQ' }, undefined, 'Not_Comparable', 'not-comparable'],
    ['redacted', {}, redactCountry, 'Not_Comparable', 'redacted'],
  ] as const)(
    'reporterContext: a %s country is kept, gives no credit, and marks the evidence incomplete',
    (_, b, editB, subOutcome, reason) => {
      const r = one('reporterContext', {}, b, { editB });
      expect(r.subResults?.[1]).toMatchObject({
        field: 'reporter_country',
        outcome: subOutcome,
        absentReason: reason,
        credit: 0,
      });
      expect(r.incompleteEvidence).toBe(true);
    },
  );

  it('reporterContext: two redacted countries are never matching evidence', () => {
    const r = one(
      'reporterContext',
      {},
      { reporter_qualification: 'consumer' },
      {
        editA: redactCountry,
        editB: redactCountry,
      },
    );
    expect(r).toMatchObject({ outcome: 'No_Match', credit: 0, incompleteEvidence: true });
  });

  it('a composite with no comparable sub-attribute is absent and marked incomplete', () => {
    const r = one(
      'reporterContext',
      {},
      {},
      {
        editA: (c) => {
          c.source.reporter.country = { ...REDACTED };
          c.source.reporter.qualification = { ...REDACTED };
        },
      },
    );
    expect(r).toMatchObject({
      outcome: 'Not_Comparable',
      absentReason: 'redacted',
      credit: 0,
      incompleteEvidence: true,
    });
    expect(r.comparisonA).toBe('');
  });
});
