// Unit tests for toComparable (task 6.2; design 1a, 5.1, 5.2, 5.3, 5.7; ADS-3.5,
// ADS-3.11, ADS-3.13, ADS-4.1, ADS-4.2). Every value is invented. Rows go through the
// real screenRow, mapRow, and normalizeIntake steps unless a test needs a source state
// (for example a redacted value) that is easier to set directly.
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import { SIGNAL_IDS, validateBundledConfig } from '../../../src/core/config/index.ts';
import {
  ABSENT_REASON_PRECEDENCE,
  AGE_UNIT_CONVERSIONS,
  toComparable,
} from '../../../src/core/screening/index.ts';
import { matchTextItems } from '../../../src/core/text/index.ts';
import type {
  ComparableRecord,
  ScreeningConfig,
  SignalInput,
  SourceValue,
  StoredCase,
} from '../../../src/core/types.ts';
import { dayNumber } from '../../../src/core/validation/dates.ts';
import { SYNTHETIC_ROW } from '../../support/case-file.ts';
import {
  TEST_BATCH_ID,
  TEST_RECORD_ID,
  deepFreeze,
  storedCase,
} from '../../support/stored-case.ts';

const bundled = validateBundledConfig();
if (!bundled.ok) throw new Error('The bundled screening configuration must be valid.');
const cfg: ScreeningConfig = bundled.config;

const REDACTED: SourceValue = Object.freeze({
  text: '[REDACTED]',
  blank: false,
  explicitUnknown: false,
  redacted: true,
});

function comparable(overrides: Readonly<Record<string, string>> = {}): ComparableRecord {
  return toComparable(storedCase(overrides), cfg);
}

/** A stored case with some Source_Data values set directly (for redacted values). */
function caseWith(
  overrides: Readonly<Record<string, string>>,
  edit: (c: StoredCase) => void,
): StoredCase {
  const c = structuredClone(storedCase(overrides));
  edit(c);
  return c;
}

function ageOf(overrides: Readonly<Record<string, string>>): SignalInput {
  return comparable(overrides).signals.ageGroup;
}

function groupIdOf(age: string, unit: string): string | undefined {
  const signal = ageOf({ patient_age: age, patient_age_unit: unit });
  expect(signal.absent).toBeNull();
  return signal.age?.groupId;
}

describe('toComparable: record structure (design 5.7)', () => {
  it('builds one SignalInput for each of the nine signals and copies the identifiers', () => {
    const record = comparable();
    expect(Object.keys(record.signals).sort()).toEqual([...SIGNAL_IDS].sort());
    expect(record.recordId).toBe(TEST_RECORD_ID);
    expect(record.batchId).toBe(TEST_BATCH_ID);
    expect(record.caseReference).toBe('SYN-0001');
  });

  it('gives batchId null for a legacy record without a Batch_ID and creates no identifier', () => {
    const c = caseWith({}, (draft) => {
      delete draft.batchId;
    });
    const record = toComparable(c, cfg);
    expect(record.batchId).toBeNull();
    expect(record.recordId).toBe(c.recordId);
  });

  it('produces the documented Comparison_Values for the baseline synthetic row', () => {
    const { signals } = comparable();
    expect(signals.caseReference).toMatchObject({
      sourceText: ['SYN-0001'],
      comparisonValue: ['syn 0001'],
      absent: null,
    });
    expect(signals.sex).toMatchObject({
      sourceText: ['female'],
      comparisonValue: ['female'],
      absent: null,
    });
    expect(signals.suspectProducts).toMatchObject({
      sourceText: ['Zentravir'],
      comparisonValue: ['zentravir'],
      absent: null,
    });
    expect(signals.eventTerms).toMatchObject({
      sourceText: ['Rash generalised'],
      comparisonValue: ['rash generalised'],
      absent: null,
    });
    expect(signals.onsetDate).toMatchObject({
      sourceText: ['2026-02-22'],
      comparisonValue: ['2026-02-22'],
      absent: null,
    });
    expect(signals.onsetDate.dates).toEqual([
      {
        precision: 'day',
        earliest: dayNumber(2026, 2, 22),
        latest: dayNumber(2026, 2, 22),
        text: '2026-02-22',
      },
    ]);
    expect(signals.otherDates).toMatchObject({
      sourceText: ['2026-03-04', '2026-02-20'],
      comparisonValue: ['2026-03-04', '2026-02-20'],
      absent: null,
    });
    expect(signals.otherDates.sourceFields.map((field) => field.field)).toEqual([
      'receipt_date',
      'suspect_1_start_date',
    ]);
    expect(signals.reporterContext).toMatchObject({
      sourceText: ['physician', 'ZZ'],
      comparisonValue: ['physician', 'zz'],
      absent: null,
    });
    expect(signals.narrative).toMatchObject({
      sourceText: [SYNTHETIC_ROW.narrative],
      comparisonValue: ['patient developed a generalised rash 2 days after starting zentravir'],
      absent: null,
    });
    expect(signals.ageGroup).toMatchObject({
      sourceText: ['34', 'years'],
      comparisonValue: ['34', 'years'],
      absent: null,
      ageGroupIndex: 3,
      age: {
        unit: 'years',
        conversion: 'years ÷ 1',
        ageYears: 34,
        groupId: 'age-18-45',
        groupLabel: '18 to <45 years',
      },
    });
  });

  it('keeps Source_Data text exactly as stored next to the Comparison_Value', () => {
    const { signals } = comparable({
      event_1_term: '  Rash,   generalised. ',
      reporter_qualification: ' PHARMACIST ',
    });
    expect(signals.eventTerms.sourceText).toEqual(['  Rash,   generalised. ']);
    expect(signals.eventTerms.comparisonValue).toEqual(['rash generalised']);
    expect(signals.reporterContext.sourceText[0]).toBe(' PHARMACIST ');
    expect(signals.reporterContext.comparisonValue[0]).toBe('pharmacist');
  });
});

describe('toComparable: Source_Data and Normalized_Values are not changed (ADS-4.2)', () => {
  it('reads a deeply frozen case and configuration without writing to them', () => {
    const c = storedCase({ suspect_2_name: 'Corvamib', event_2_onset_date: '2026-03' });
    const before = canonicalJson(c);
    const configBefore = canonicalJson(cfg);
    const frozenCase = deepFreeze(structuredClone(c));
    const frozenConfig = deepFreeze(structuredClone(cfg));
    expect(() => toComparable(frozenCase, frozenConfig)).not.toThrow();
    expect(canonicalJson(frozenCase)).toBe(before);
    expect(canonicalJson(frozenConfig)).toBe(configBefore);
  });

  it('shares no object with the case, so changing the result changes nothing in the case', () => {
    const c = storedCase();
    const before = canonicalJson(c);
    const record = toComparable(c, cfg);
    record.signals.sex.comparisonValue[0] = 'changed';
    record.signals.sex.sourceFields[0]!.sourceText = 'changed';
    record.signals.onsetDate.dates![0]!.earliest = 0;
    expect(canonicalJson(c)).toBe(before);
    expect(c.normalizations.length).toBeGreaterThan(0);
  });

  it('is deterministic: two calls give identical records', () => {
    const c = storedCase({ suspect_2_name: 'Corvamib', patient_age: '30.5' });
    expect(canonicalJson(toComparable(c, cfg))).toBe(canonicalJson(toComparable(c, cfg)));
  });
});

describe('toComparable: absent-reason precedence (design 5.3; Conflicts C4; ADS-3.13)', () => {
  it('documents the precedence redacted, not comparable, blank, stated as unknown', () => {
    expect(ABSENT_REASON_PRECEDENCE).toEqual([
      'redacted',
      'not-comparable',
      'blank',
      'stated-unknown',
    ]);
  });

  it('marks a blank value as blank, an Explicit_Unknown_Value as stated-unknown, and keeps the source text', () => {
    expect(comparable({ patient_sex: '' }).signals.sex).toMatchObject({
      sourceText: [''],
      comparisonValue: [''],
      absent: 'blank',
    });
    expect(comparable({ patient_sex: ' Not known ' }).signals.sex).toMatchObject({
      sourceText: [' Not known '],
      comparisonValue: [''],
      absent: 'stated-unknown',
    });
    expect(comparable({ narrative: 'not reported' }).signals.narrative.absent).toBe(
      'stated-unknown',
    );
  });

  it('marks a Redacted_Placeholder as redacted and never uses the placeholder as a value', () => {
    const c = caseWith({}, (draft) => {
      draft.caseReference = { ...REDACTED };
      draft.source.patient.sex = { ...REDACTED };
      draft.source.narrative = { ...REDACTED };
    });
    const { signals } = toComparable(c, cfg);
    for (const signal of [signals.caseReference, signals.sex, signals.narrative]) {
      expect(signal.absent).toBe('redacted');
      expect(signal.sourceText).toEqual(['[REDACTED]']);
      expect(signal.comparisonValue).toEqual(['']);
    }
    expect(canonicalJson(signals)).not.toContain('redacted"]');
    expect(signals.caseReference.comparisonValue).not.toContain('redacted');
  });

  it('uses the real privacy screener: a value replaced by the screener is redacted', () => {
    const c = storedCase({ suspect_2_name: 'given by Anna Berg' });
    expect(c.source.suspects[1]?.name.redacted).toBe(true);
    const signal = toComparable(c, cfg).signals.suspectProducts;
    expect(signal.comparisonValue).toEqual(['zentravir']);
    expect(signal.sourceFields[1]).toEqual({
      field: 'suspect_2_name',
      sourceText: '[REDACTED]',
      comparisonValue: '',
      absent: 'redacted',
    });
    expect(canonicalJson(signal)).not.toContain('Anna');
    expect(canonicalJson(signal)).not.toContain('Berg');
  });

  it('marks unreadable dates and ages as not-comparable, never as a date or an age of zero', () => {
    for (const text of ['04/03/2026', '2026-02-30', '2023-02-29', '2026-13', '0000', '2026-1-5']) {
      const signal = comparable({ receipt_date: text }).signals.otherDates;
      expect(signal.sourceFields[0]).toEqual({
        field: 'receipt_date',
        sourceText: text,
        comparisonValue: '',
        absent: 'not-comparable',
      });
    }
    for (const text of ['abc', '-3', '1e3', '34,5', '3.4.5', '34 years']) {
      const signal = ageOf({ patient_age: text });
      expect(signal.absent).toBe('not-comparable');
      expect(signal.ageGroupIndex).toBeNull();
      expect(signal.age).toBeUndefined();
    }
  });

  it('never reads a blank, unknown, or redacted age as zero', () => {
    for (const text of ['', 'unknown']) {
      const signal = ageOf({ patient_age: text });
      expect(signal.ageGroupIndex).toBeNull();
      expect(signal.age).toBeUndefined();
      expect(signal.comparisonValue[0]).toBe('');
    }
    expect(ageOf({ patient_age: '' }).absent).toBe('blank');
    expect(ageOf({ patient_age: 'unknown' }).absent).toBe('stated-unknown');
  });
});

describe('toComparable: normalized-empty values are never positive evidence (task 6.1 regression)', () => {
  it('confirms why: the task 6.1 matcher treats two empty Comparison_Values as identical', () => {
    // Task 6.1's algorithm is kept unchanged; toComparable keeps "" out of every value.
    expect(matchTextItems('', '', 0.85).outcome).toBe('Exact_Match');
  });

  it('marks punctuation-only and symbol-only text as not-comparable with an empty Comparison_Value', () => {
    const { signals } = comparable({
      case_reference: '---',
      patient_sex: '?',
      reporter_qualification: '***',
      narrative: '... !!! ...',
      event_1_term: '+/-',
    });
    expect(signals.caseReference).toMatchObject({ sourceText: ['---'], absent: 'not-comparable' });
    expect(signals.sex.absent).toBe('not-comparable');
    expect(signals.narrative.absent).toBe('not-comparable');
    expect(signals.eventTerms).toMatchObject({
      sourceText: [],
      comparisonValue: [],
      absent: 'not-comparable',
    });
    expect(signals.reporterContext.absent).toBeNull();
    expect(signals.reporterContext.sourceFields[0]?.absent).toBe('not-comparable');
  });

  it('gives two punctuation-only case references no usable Comparison_Value to share', () => {
    const a = comparable({ case_reference: '---' }).signals.caseReference;
    const b = comparable({ case_reference: '***' }).signals.caseReference;
    expect(a.absent).toBe('not-comparable');
    expect(b.absent).toBe('not-comparable');
  });

  it('never returns an empty Comparison_Value for a usable field', () => {
    const record = comparable({ suspect_2_name: '...', suspect_3_name: 'Lumatrex' });
    for (const signal of Object.values(record.signals)) {
      for (const field of signal.sourceFields) {
        if (field.absent === null) expect(field.comparisonValue).not.toBe('');
        else expect(field.comparisonValue).toBe('');
      }
    }
    expect(record.signals.suspectProducts.comparisonValue).toEqual(['zentravir', 'lumatrex']);
  });
});

describe('toComparable: Comparison_Normalization of text signals (design 5.2)', () => {
  it('gives identical Comparison_Values for case, spacing, and punctuation variants', () => {
    const a = comparable({ event_1_term: 'Rash, generalised' }).signals.eventTerms;
    const b = comparable({ event_1_term: 'rash   GENERALISED' }).signals.eventTerms;
    expect(a.comparisonValue).toEqual(b.comparisonValue);
    expect(a.sourceText).not.toEqual(b.sourceText);
  });

  it('keeps a brand-like name and an ingredient-like name different (no terminology mapping)', () => {
    const a = comparable({ suspect_1_name: 'Zentravir' }).signals.suspectProducts;
    const b = comparable({ suspect_1_name: 'zentravirumab' }).signals.suspectProducts;
    expect(a.comparisonValue).toEqual(['zentravir']);
    expect(b.comparisonValue).toEqual(['zentravirumab']);
  });

  it('keeps the documented Greek final-sigma limitation of toLowerCase()', () => {
    const upper = comparable({ narrative: 'ΑΑΑΣ' }).signals.narrative;
    const lower = comparable({ narrative: 'ααασ' }).signals.narrative;
    expect(upper.comparisonValue).toEqual(['ααας']);
    expect(lower.comparisonValue).toEqual(['ααασ']);
  });
});

describe('toComparable: age unit conversion (design 5.2; design 14, row S12)', () => {
  it('documents the four conversion factors', () => {
    expect(AGE_UNIT_CONVERSIONS.years.divisor).toBe(1);
    expect(AGE_UNIT_CONVERSIONS.months.divisor).toBe(12);
    expect(AGE_UNIT_CONVERSIONS.weeks.divisor).toBe(52.1775);
    expect(AGE_UNIT_CONVERSIONS.days.divisor).toBe(365.25);
  });

  it.each([
    ['34', 'years', 34, 'years ÷ 1', 'age-18-45'],
    ['30', 'months', 2.5, 'months ÷ 12', 'age-2-12'],
    ['6', 'months', 0.5, 'months ÷ 12', 'age-0-2'],
    ['521.775', 'weeks', 10, 'weeks ÷ 52.1775', 'age-2-12'],
    ['10', 'weeks', 10 / 52.1775, 'weeks ÷ 52.1775', 'age-0-2'],
    ['3652.5', 'days', 10, 'days ÷ 365.25', 'age-2-12'],
    ['45', 'days', 45 / 365.25, 'days ÷ 365.25', 'age-0-2'],
  ])('%s %s is %d years in group %s', (age, unit, years, conversion, groupId) => {
    const signal = ageOf({ patient_age: age, patient_age_unit: unit });
    expect(signal.absent).toBeNull();
    expect(signal.age).toEqual({
      unit,
      conversion,
      ageYears: years,
      groupId,
      groupLabel: cfg.ageGroups.find((group) => group.id === groupId)?.label,
    });
    expect(signal.ageGroupIndex).toBe(cfg.ageGroups.findIndex((group) => group.id === groupId));
  });

  it('reads the unit ignoring letter case and surrounding spaces, keeping the source text', () => {
    const signal = ageOf({ patient_age: '030', patient_age_unit: ' MONTHS ' });
    expect(signal.sourceText).toEqual(['030', ' MONTHS ']);
    expect(signal.comparisonValue).toEqual(['30', 'months']);
    expect(signal.age?.groupId).toBe('age-2-12');
  });

  it('treats an age unit outside the four documented units as not-comparable', () => {
    for (const unit of ['hours', 'yrs', 'year', '-']) {
      const signal = ageOf({ patient_age_unit: unit });
      expect(signal.absent).toBe('not-comparable');
      expect(signal.sourceFields[1]?.absent).toBe('not-comparable');
    }
  });

  it('assumes no unit when the unit is blank or unknown', () => {
    expect(ageOf({ patient_age_unit: '' }).absent).toBe('blank');
    expect(ageOf({ patient_age_unit: 'unknown' }).absent).toBe('stated-unknown');
    expect(ageOf({ patient_age_unit: '' }).ageGroupIndex).toBeNull();
  });

  it('combines the age and unit states with the documented precedence', () => {
    const cases: [Record<string, string>, (c: StoredCase) => void, string][] = [
      [{ patient_age_unit: '' }, (c) => (c.source.patient.age = { ...REDACTED }), 'redacted'],
      [{ patient_age: 'abc', patient_age_unit: 'unknown' }, () => undefined, 'not-comparable'],
      [{ patient_age: '', patient_age_unit: 'hours' }, () => undefined, 'not-comparable'],
      [{ patient_age: '', patient_age_unit: 'unknown' }, () => undefined, 'blank'],
      [{ patient_age: 'unknown', patient_age_unit: 'years' }, () => undefined, 'stated-unknown'],
      [
        { patient_age: 'not known', patient_age_unit: 'not reported' },
        () => undefined,
        'stated-unknown',
      ],
    ];
    for (const [overrides, edit, expected] of cases) {
      const signal = toComparable(caseWith(overrides, edit), cfg).signals.ageGroup;
      expect(signal.absent).toBe(expected);
      expect(signal.ageGroupIndex).toBeNull();
    }
  });
});

describe('toComparable: age-group boundaries of the default configuration (design 5.5)', () => {
  const boundaries: [number, string, string][] = [
    [2, 'age-0-2', 'age-2-12'],
    [12, 'age-2-12', 'age-12-18'],
    [18, 'age-12-18', 'age-18-45'],
    [45, 'age-18-45', 'age-45-65'],
    [65, 'age-45-65', 'age-65-plus'],
  ];
  const perUnit: [string, (years: number) => string, string][] = [
    ['years', (years) => String(years), '0.001'],
    ['months', (years) => String(years * 12), '0.001'],
    ['weeks', (years) => (years * 52.1775).toFixed(4), '0.0001'],
    ['days', (years) => (years * 365.25).toFixed(2), '0.01'],
  ];

  it('starts the first group at zero inclusive and has no upper bound for the last group', () => {
    expect(groupIdOf('0', 'years')).toBe('age-0-2');
    expect(groupIdOf('0', 'days')).toBe('age-0-2');
    expect(groupIdOf('130', 'years')).toBe('age-65-plus');
  });

  for (const [unit, atBoundary, step] of perUnit) {
    for (const [years, below, from] of boundaries) {
      it(`${unit}: exactly ${years} years is in ${from}; just below is in ${below}`, () => {
        const exact = atBoundary(years);
        expect(groupIdOf(exact, unit)).toBe(from);
        const decimals = step.split('.')[1]?.length ?? 0;
        const justBelow = (Number(exact) - Number(step)).toFixed(decimals);
        expect(groupIdOf(justBelow, unit)).toBe(below);
      });
    }
  }

  it('follows a different configured set of age groups', () => {
    const custom: ScreeningConfig = {
      ...cfg,
      ageGroups: [
        { id: 'young', label: 'Under 0.5 years', minYears: 0, maxYearsExclusive: 0.5 },
        { id: 'rest', label: '0.5 years and over', minYears: 0.5, maxYearsExclusive: null },
      ],
    };
    const at = (age: string, unit: string) =>
      toComparable(storedCase({ patient_age: age, patient_age_unit: unit }), custom).signals
        .ageGroup.age?.groupId;
    expect(at('6', 'months')).toBe('rest');
    expect(at('5.999', 'months')).toBe('young');
    expect(at('26.08875', 'weeks')).toBe('rest');
    expect(at('182.625', 'days')).toBe('rest');
    expect(at('182.62', 'days')).toBe('young');
  });
});

describe('toComparable: dates with precision (design 5.2; ADS-3.10)', () => {
  const receipt = (text: string) =>
    comparable({ receipt_date: text }).signals.otherDates.sourceFields[0];

  it('anchors day numbers at 1970-01-01', () => {
    expect(receipt('1970-01-01')?.date).toEqual({
      precision: 'day',
      earliest: 0,
      latest: 0,
      text: '1970-01-01',
    });
    expect(receipt('2026-03-04')?.date?.earliest).toBe(20516);
  });

  it('gives a year-precision date the whole year, without assuming a month or day', () => {
    expect(receipt('2024')?.date).toEqual({
      precision: 'year',
      earliest: 19723,
      latest: 20088,
      text: '2024',
    });
    expect(receipt('2024')?.comparisonValue).toBe('2024');
  });

  it('gives a month-precision date the whole month, including month ends and leap years', () => {
    const month = (text: string, y: number, m: number, lastDay: number) =>
      expect(receipt(text)?.date).toEqual({
        precision: 'month',
        earliest: dayNumber(y, m, 1),
        latest: dayNumber(y, m, lastDay),
        text,
      });
    month('2024-02', 2024, 2, 29);
    month('2023-02', 2023, 2, 28);
    month('2000-02', 2000, 2, 29);
    month('1900-02', 1900, 2, 28);
    month('2026-04', 2026, 4, 30);
    month('2026-01', 2026, 1, 31);
    month('2025-12', 2025, 12, 31);
    expect(receipt('2025-12')?.date?.latest).toBe(20453);
    expect(receipt('2026-01')?.date?.earliest).toBe(20454);
  });

  it('gives a complete date one day, including 29 February in a leap year', () => {
    expect(receipt('2024-02-29')?.date).toEqual({
      precision: 'day',
      earliest: 19782,
      latest: 19782,
      text: '2024-02-29',
    });
    expect(receipt('2025-12-31')?.date?.latest).toBe(20453);
  });

  it('refuses impossible calendar dates', () => {
    for (const text of [
      '2023-02-29',
      '1900-02-29',
      '2026-04-31',
      '2026-00',
      '2026-12-32',
      '0000-01-01',
    ]) {
      expect(receipt(text)).toMatchObject({ absent: 'not-comparable', comparisonValue: '' });
      expect(receipt(text)?.date).toBeUndefined();
    }
  });
});

describe('toComparable: earliest onset date (design 5.1)', () => {
  it('chooses the onset date with the earliest possible day across events', () => {
    const signal = comparable({
      event_1_onset_date: '2026-03-10',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026-03',
      event_3_term: 'Headache',
      event_3_onset_date: '2026-03-02',
    }).signals.onsetDate;
    expect(signal.sourceText).toEqual(['2026-03']);
    expect(signal.dates).toEqual([
      {
        precision: 'month',
        earliest: dayNumber(2026, 3, 1),
        latest: dayNumber(2026, 3, 31),
        text: '2026-03',
      },
    ]);
    expect(signal.sourceFields.map((field) => field.field)).toEqual([
      'event_1_onset_date',
      'event_2_onset_date',
      'event_3_onset_date',
    ]);
  });

  it('breaks a tie of earliest possible day by the more precise date, then by event number', () => {
    const tie = comparable({
      event_1_onset_date: '2026-03',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026-03-01',
    }).signals.onsetDate;
    expect(tie.sourceText).toEqual(['2026-03-01']);
    const same = comparable({
      event_1_onset_date: '2026-03-01',
      event_2_term: 'Pruritus',
      event_2_onset_date: ' 2026-03-01',
    }).signals.onsetDate;
    expect(same.sourceText).toEqual(['2026-03-01']);
  });

  it('uses the readable onset dates when another onset date is absent, keeping every reason', () => {
    const signal = comparable({
      event_1_onset_date: 'unknown',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026-02-30',
      event_3_term: 'Headache',
      event_3_onset_date: '2026-03-05',
    }).signals.onsetDate;
    expect(signal.absent).toBeNull();
    expect(signal.comparisonValue).toEqual(['2026-03-05']);
    expect(signal.sourceFields.map((field) => field.absent)).toEqual([
      'stated-unknown',
      'not-comparable',
      null,
    ]);
  });

  it('gives the highest-precedence reason when no onset date is usable, ignoring blank positions', () => {
    const cases: [Record<string, string>, string][] = [
      [{ event_1_onset_date: '' }, 'blank'],
      [
        { event_1_onset_date: '', event_2_term: 'Pruritus', event_2_onset_date: 'unknown' },
        'stated-unknown',
      ],
      [
        {
          event_1_onset_date: 'not known',
          event_2_term: 'Pruritus',
          event_2_onset_date: '03/2026',
        },
        'not-comparable',
      ],
    ];
    for (const [overrides, expected] of cases) {
      const signal = comparable(overrides).signals.onsetDate;
      expect(signal.absent).toBe(expected);
      expect(signal).toMatchObject({ sourceText: [], comparisonValue: [], dates: [] });
    }
    const redacted = caseWith({ event_1_onset_date: 'unknown' }, (c) => {
      c.source.events.push({ term: { ...REDACTED }, onsetDate: { ...REDACTED } });
    });
    expect(toComparable(redacted, cfg).signals.onsetDate.absent).toBe('redacted');
  });
});

describe('toComparable: list signals (design 5.3; ADS-3.8)', () => {
  it('keeps every stated item in source order, including repeated items', () => {
    const signal = comparable({
      suspect_1_name: 'Zentravir',
      suspect_2_name: 'Corvamib',
      suspect_3_name: 'zentravir',
    }).signals.suspectProducts;
    expect(signal.sourceText).toEqual(['Zentravir', 'Corvamib', 'zentravir']);
    expect(signal.comparisonValue).toEqual(['zentravir', 'corvamib', 'zentravir']);
    expect(signal.sourceFields.map((field) => field.field)).toEqual([
      'suspect_1_name',
      'suspect_2_name',
      'suspect_3_name',
    ]);
  });

  it('leaves out an absent item but keeps the usable items and the item reason', () => {
    const signal = comparable({
      event_1_term: 'unknown',
      event_2_term: 'Pruritus',
      event_3_term: '!!',
    }).signals.eventTerms;
    expect(signal.absent).toBeNull();
    expect(signal.sourceText).toEqual(['Pruritus']);
    expect(signal.comparisonValue).toEqual(['pruritus']);
    expect(signal.sourceFields.map((field) => field.absent)).toEqual([
      'stated-unknown',
      null,
      'not-comparable',
    ]);
  });

  it('ignores blank positions and otherwise gives the highest-precedence item reason', () => {
    const blankAndUnknown = comparable({
      suspect_1_name: '',
      suspect_2_name: 'unknown',
    }).signals.suspectProducts;
    expect(blankAndUnknown.absent).toBe('stated-unknown');
    expect(comparable({ suspect_1_name: '' }).signals.suspectProducts.absent).toBe('blank');
    const redacted = caseWith({ suspect_1_name: '***', suspect_2_name: 'unknown' }, (c) => {
      c.source.suspects[1]!.name = { ...REDACTED };
    });
    expect(toComparable(redacted, cfg).signals.suspectProducts.absent).toBe('redacted');
    expect(
      comparable({ suspect_1_name: '***', suspect_2_name: 'unknown' }).signals.suspectProducts
        .absent,
    ).toBe('not-comparable');
  });
});

describe('toComparable: composite signals (design 5.3; ADS-3.11)', () => {
  it('uses only the stored reporter qualification and country, each with its own state', () => {
    const signal = comparable({ reporter_qualification: '', reporter_country: 'ZZ' }).signals
      .reporterContext;
    expect(signal.absent).toBeNull();
    expect(signal.sourceFields).toEqual([
      { field: 'reporter_qualification', sourceText: '', comparisonValue: '', absent: 'blank' },
      { field: 'reporter_country', sourceText: 'ZZ', comparisonValue: 'zz', absent: null },
    ]);
  });

  it('is absent only when no sub-attribute is usable, with the highest-precedence reason', () => {
    const reporter = (q: string, country: string) =>
      comparable({ reporter_qualification: q, reporter_country: country }).signals.reporterContext
        .absent;
    expect(reporter('', 'unknown')).toBe('blank');
    expect(reporter('unknown', 'not known')).toBe('stated-unknown');
    expect(reporter('', '')).toBe('blank');
    expect(reporter('--', 'unknown')).toBe('not-comparable');
    const redacted = caseWith({ reporter_country: '' }, (c) => {
      c.source.reporter.qualification = { ...REDACTED };
    });
    expect(toComparable(redacted, cfg).signals.reporterContext.absent).toBe('redacted');
  });

  it('keeps each other-date sub-attribute in its position with its own date and state', () => {
    const signal = comparable({ receipt_date: '2026-03', suspect_1_start_date: 'unknown' }).signals
      .otherDates;
    expect(signal.absent).toBeNull();
    expect(signal.sourceFields[0]?.date?.precision).toBe('month');
    expect(signal.sourceFields[1]).toEqual({
      field: 'suspect_1_start_date',
      sourceText: 'unknown',
      comparisonValue: '',
      absent: 'stated-unknown',
    });
    const none = comparable({ receipt_date: '2026-02-30', suspect_1_start_date: '' }).signals
      .otherDates;
    expect(none.absent).toBe('not-comparable');
    const blankAndUnknown = comparable({ receipt_date: '', suspect_1_start_date: 'unknown' })
      .signals.otherDates;
    expect(blankAndUnknown.absent).toBe('blank');
  });
});

describe('toComparable: task 6.2 safeguard review (earliest onset, lists, privacy)', () => {
  const NAME_LIKE = 'seen by Anna Berg'; // weak personal-name-like text; the screener redacts it

  it('onset: one readable and one redacted onset date keeps the redacted date and its reason', () => {
    const c = storedCase({
      event_1_onset_date: '2026-03-10',
      event_2_term: 'Pruritus',
      event_2_onset_date: NAME_LIKE,
    });
    expect(c.source.events[1]?.onsetDate.redacted).toBe(true);
    const signal = toComparable(c, cfg).signals.onsetDate;
    expect(signal.absent).toBeNull();
    expect(signal.comparisonValue).toEqual(['2026-03-10']);
    expect(signal.sourceFields).toEqual([
      {
        field: 'event_1_onset_date',
        sourceText: '2026-03-10',
        comparisonValue: '2026-03-10',
        absent: null,
        date: {
          precision: 'day',
          earliest: dayNumber(2026, 3, 10),
          latest: dayNumber(2026, 3, 10),
          text: '2026-03-10',
        },
      },
      {
        field: 'event_2_onset_date',
        sourceText: '[REDACTED]',
        comparisonValue: '',
        absent: 'redacted',
      },
    ]);
    expect(canonicalJson(signal)).not.toMatch(/Anna|Berg/);
  });

  it('onset: one readable and one impossible onset date keeps the unreadable text and its reason', () => {
    const signal = comparable({
      event_1_onset_date: '2026-02-31',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026-03-10',
    }).signals.onsetDate;
    expect(signal.comparisonValue).toEqual(['2026-03-10']);
    expect(signal.sourceFields[0]).toEqual({
      field: 'event_1_onset_date',
      sourceText: '2026-02-31',
      comparisonValue: '',
      absent: 'not-comparable',
    });
  });

  it('onset: between two partial dates of different precision, the earliest possible day decides', () => {
    const yearFirst = comparable({
      event_1_onset_date: '2026-02',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026',
    }).signals.onsetDate;
    expect(yearFirst.dates).toEqual([
      {
        precision: 'year',
        earliest: dayNumber(2026, 1, 1),
        latest: dayNumber(2026, 12, 31),
        text: '2026',
      },
    ]);
    const monthFirst = comparable({
      event_1_onset_date: '2026',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2025-12',
    }).signals.onsetDate;
    expect(monthFirst.dates?.[0]).toMatchObject({ precision: 'month', text: '2025-12' });
  });

  it('onset: tied earliest possible days go to the more precise date, then to the lower event number', () => {
    const precise = comparable({
      event_1_onset_date: '2026',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026-01',
      event_3_term: 'Headache',
      event_3_onset_date: '2026-01-01',
    }).signals.onsetDate;
    expect(precise.sourceText).toEqual(['2026-01-01']);
    const first = comparable({
      event_1_onset_date: '2026-03',
      event_2_term: 'Pruritus',
      event_2_onset_date: ' 2026-03',
    }).signals.onsetDate;
    expect(first.sourceText).toEqual(['2026-03']);
    const reversed = comparable({
      event_1_onset_date: ' 2026-03',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026-03',
    }).signals.onsetDate;
    expect(reversed.sourceText).toEqual([' 2026-03']);
  });

  it('onset: the result carries only the documented fields, with no claim of an actual earliest onset', () => {
    const signal = comparable({
      event_1_onset_date: 'unknown',
      event_2_term: 'Pruritus',
      event_2_onset_date: '2026-03-10',
    }).signals.onsetDate;
    expect(Object.keys(signal).sort()).toEqual([
      'absent',
      'comparisonValue',
      'dates',
      'sourceFields',
      'sourceText',
    ]);
    expect(signal.sourceFields.map((field) => field.absent)).toEqual(['stated-unknown', null]);
  });

  it('lists: usable, redacted, and punctuation-only products keep positions and reasons', () => {
    const c = storedCase({
      suspect_1_name: 'Zentravir',
      suspect_2_name: NAME_LIKE,
      suspect_3_name: '...',
    });
    const signal = toComparable(c, cfg).signals.suspectProducts;
    expect(signal.sourceText).toEqual(['Zentravir']);
    expect(signal.comparisonValue).toEqual(['zentravir']);
    expect(
      signal.sourceFields.map((field) => [field.field, field.sourceText, field.absent]),
    ).toEqual([
      ['suspect_1_name', 'Zentravir', null],
      ['suspect_2_name', '[REDACTED]', 'redacted'],
      ['suspect_3_name', '...', 'not-comparable'],
    ]);
  });

  it('lists: a usable and an explicitly unknown event term keep positions and reasons', () => {
    const signal = comparable({ event_1_term: 'Pruritus', event_2_term: 'Not known' }).signals
      .eventTerms;
    expect(signal.comparisonValue).toEqual(['pruritus']);
    expect(
      signal.sourceFields.map((field) => [field.field, field.sourceText, field.absent]),
    ).toEqual([
      ['event_1_term', 'Pruritus', null],
      ['event_2_term', 'Not known', 'stated-unknown'],
    ]);
  });

  it('lists: when every item is absent there is no usable value and every reason is kept', () => {
    const signal = comparable({
      event_1_term: 'unknown',
      event_2_term: '---',
      event_3_term: NAME_LIKE,
    }).signals.eventTerms;
    expect(signal).toMatchObject({ sourceText: [], comparisonValue: [], absent: 'redacted' });
    expect(signal.sourceFields.map((field) => field.absent)).toEqual([
      'stated-unknown',
      'not-comparable',
      'redacted',
    ]);
  });

  it('privacy: flagged text appears nowhere in the record, and the stored case is unchanged', () => {
    const c = storedCase({
      suspect_2_name: NAME_LIKE,
      event_2_term: NAME_LIKE,
      event_2_onset_date: NAME_LIKE,
      narrative: `Rash after a dose, ${NAME_LIKE}`,
      reporter_qualification: NAME_LIKE,
    });
    const before = canonicalJson(c);
    expect(before).not.toMatch(/Anna|Berg/);
    const record = toComparable(c, cfg);
    expect(canonicalJson(record)).not.toMatch(/Anna|Berg/);
    expect(canonicalJson(c)).toBe(before);
    for (const signal of Object.values(record.signals)) {
      for (const value of signal.comparisonValue) expect(value).not.toMatch(/redacted/);
    }
  });

  it('privacy: age derivation metadata holds only the unit, conversion, numbers, and configured group', () => {
    const age = comparable({ patient_age: '30', patient_age_unit: 'months' }).signals.ageGroup.age;
    expect(Object.keys(age ?? {}).sort()).toEqual([
      'ageYears',
      'conversion',
      'groupId',
      'groupLabel',
      'unit',
    ]);
    expect(cfg.ageGroups.map((group) => group.label)).toContain(age?.groupLabel);
  });

  it('every signal of a case with no usable information is absent with no usable Comparison_Value', () => {
    const c = storedCase({
      case_reference: '',
      patient_age: '',
      patient_age_unit: '',
      patient_sex: 'unknown',
      reporter_qualification: '',
      reporter_country: 'not known',
      receipt_date: '',
      suspect_1_name: '---',
      suspect_1_start_date: 'unknown',
      event_1_term: 'not known',
      event_1_onset_date: '2026-02-30',
      narrative: '...',
    });
    const { signals } = toComparable(c, cfg);
    for (const signal of Object.values(signals)) {
      expect(signal.absent).not.toBeNull();
      expect(signal.comparisonValue.every((value) => value === '')).toBe(true);
      expect(signal.sourceFields.every((field) => field.absent !== null)).toBe(true);
      expect(signal.dates ?? []).toEqual([]);
    }
    expect(signals.ageGroup.ageGroupIndex).toBeNull();
    expect(signals.ageGroup.age).toBeUndefined();
  });
});
