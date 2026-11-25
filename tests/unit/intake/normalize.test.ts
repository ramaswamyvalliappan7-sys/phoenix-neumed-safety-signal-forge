// Unit tests for normalizeIntake (task 3.2; design 3).
// Requirements: INT-3.3, INT-3.4, INT-3.5, INT-3.7, INT-3.8. Every value is invented.
import { describe, expect, it } from 'vitest';
import { NORMALIZATION_FAILED_TEXT } from '../../../src/core/intake/findings.ts';
import { mapRow } from '../../../src/core/intake/map-row.ts';
import {
  NORMALIZATION_METHODS,
  normalizeIntake,
  readDecimal,
} from '../../../src/core/intake/normalize.ts';
import { screenRow } from '../../../src/core/privacy/screen.ts';
import type { CaseDraft } from '../../../src/core/types.ts';
import { SYNTHETIC_ROW } from '../../support/case-file.ts';

function draftFor(overrides: Record<string, string> = {}, rowNumber = 2): CaseDraft {
  const result = mapRow(screenRow({ ...SYNTHETIC_ROW, ...overrides }), rowNumber);
  if (result.kind !== 'case') throw new Error(`Expected a case, got ${result.kind}.`);
  return result.draft;
}

function normalizationOf(overrides: Record<string, string>, field: string) {
  const out = normalizeIntake(draftFor(overrides));
  return {
    normalization: out.normalizations.find((n) => n.field === field),
    findings: out.findings.filter((f) => f.field === field),
  };
}

describe('normalizeIntake: the synthetic row', () => {
  it('lists each normalization with field, unchanged source text, value, and method', () => {
    const { normalizations, findings } = normalizeIntake(draftFor());
    expect(findings).toEqual([]);
    expect(normalizations).toEqual([
      {
        field: 'receipt_date',
        sourceText: '2026-03-04',
        normalized: '2026-03-04',
        method: 'iso-date-day',
      },
      {
        field: 'report_type',
        sourceText: 'spontaneous',
        normalized: 'spontaneous',
        method: 'trim-lower-case',
      },
      {
        field: 'seriousness',
        sourceText: 'non-serious',
        normalized: 'non-serious',
        method: 'trim-lower-case',
      },
      { field: 'patient_age', sourceText: '34', normalized: 34, method: 'decimal-number' },
      {
        field: 'patient_age_unit',
        sourceText: 'years',
        normalized: 'years',
        method: 'trim-lower-case',
      },
      {
        field: 'patient_sex',
        sourceText: 'female',
        normalized: 'female',
        method: 'trim-lower-case',
      },
      {
        field: 'reporter_qualification',
        sourceText: 'physician',
        normalized: 'physician',
        method: 'trim-lower-case',
      },
      { field: 'reporter_country', sourceText: 'ZZ', normalized: 'zz', method: 'trim-lower-case' },
      {
        field: 'suspect_1_start_date',
        sourceText: '2026-02-20',
        normalized: '2026-02-20',
        method: 'iso-date-day',
      },
      {
        field: 'suspect_1_stop_date',
        sourceText: '2026-02-28',
        normalized: '2026-02-28',
        method: 'iso-date-day',
      },
      {
        field: 'event_1_onset_date',
        sourceText: '2026-02-22',
        normalized: '2026-02-22',
        method: 'iso-date-day',
      },
      {
        field: 'lab_1_date',
        sourceText: '2026-02-25',
        normalized: '2026-02-25',
        method: 'iso-date-day',
      },
      {
        field: 'outcome',
        sourceText: 'recovered',
        normalized: 'recovered',
        method: 'trim-lower-case',
      },
    ]);
  });

  it('never changes the draft and is deterministic', () => {
    const draft = draftFor({ patient_age: ' 34 ', seriousness: 'SERIOUS', receipt_date: 'bad' });
    const before = structuredClone(draft);
    const first = normalizeIntake(draft);
    expect(normalizeIntake(draft)).toEqual(first);
    expect(draft).toEqual(before);
    expect(draft.source.patient.age.text).toBe(' 34 ');
    expect(draft.source.seriousness.text).toBe('SERIOUS');
  });
});

describe('normalizeIntake: patient age as a number', () => {
  it.each([
    ['34', 34],
    [' 34 ', 34],
    ['034', 34],
    ['0', 0],
    ['0.5', 0.5],
    ['7.25', 7.25],
    ['12345678', 12345678],
  ])('reads %j as %d and keeps the source text', (text, expected) => {
    const { normalization, findings } = normalizationOf({ patient_age: text }, 'patient_age');
    expect(findings).toEqual([]);
    expect(normalization).toEqual({
      field: 'patient_age',
      sourceText: text,
      normalized: expected,
      method: NORMALIZATION_METHODS.decimalNumber,
    });
  });

  it.each([
    '34 years',
    '-1',
    '+34',
    '3,5',
    '1e2',
    '0x22',
    'Infinity',
    '.5',
    '5.',
    '\uff13\uff14',
    'thirty',
  ])('does not read %j; keeps the source and records NORMALIZATION-FAILED', (text) => {
    const draft = draftFor({ patient_age: text }, 6);
    const { normalizations, findings } = normalizeIntake(draft);
    expect(normalizations.some((n) => n.field === 'patient_age')).toBe(false);
    expect(draft.source.patient.age.text).toBe(text);
    expect(findings).toEqual([
      {
        recordId: null,
        rowNumber: 6,
        caseReference: 'SYN-0001',
        ruleId: 'NORMALIZATION-FAILED',
        severity: 'Warning',
        field: 'patient_age',
        message: NORMALIZATION_FAILED_TEXT.number,
        source: 'Rule output',
      },
    ]);
    // The message is the fixed text above; its examples (34, 0.5) are not taken from the row.
  });

  it('does not normalize a blank or explicitly unknown age and records no Finding', () => {
    for (const text of ['', '  ', 'unknown', 'Not reported']) {
      const result = normalizationOf({ patient_age: text }, 'patient_age');
      expect(result.normalization).toBeUndefined();
      expect(result.findings).toEqual([]);
    }
  });

  it('reads at most 15 digits, so that the number is exact', () => {
    // Checked directly: nine or more digits in a row would be rejected by the
    // telephone-like privacy pattern before normalization.
    expect(readDecimal('123456789012345')).toBe(123456789012345);
    expect(readDecimal('1234567.12345678')).toBe(1234567.12345678);
    expect(readDecimal('1234567890123456')).toBeNull();
    expect(readDecimal('12345678.12345678')).toBeNull();
  });

  it('does not normalize the weight (only patient age is converted in this task)', () => {
    const { normalizations } = normalizeIntake(draftFor());
    expect(normalizations.some((n) => n.field === 'patient_weight_kg')).toBe(false);
  });
});

describe('normalizeIntake: dates keep their precision', () => {
  it.each([
    ['2026', '2026', 'iso-date-year'],
    ['2026-03', '2026-03', 'iso-date-month'],
    ['2026-03-04', '2026-03-04', 'iso-date-day'],
    [' 2026-03 ', '2026-03', 'iso-date-month'],
    ['2024-02-29', '2024-02-29', 'iso-date-day'],
    ['2000-02-29', '2000-02-29', 'iso-date-day'],
    ['2026-12-31', '2026-12-31', 'iso-date-day'],
    ['0001', '0001', 'iso-date-year'],
  ])('reads %j as %j (%s)', (text, iso, method) => {
    const { normalization, findings } = normalizationOf({ receipt_date: text }, 'receipt_date');
    expect(findings).toEqual([]);
    expect(normalization).toEqual({
      field: 'receipt_date',
      sourceText: text,
      normalized: iso,
      method,
    });
  });

  it.each([
    '2026-02-30',
    '2026-02-29',
    '1900-02-29',
    '2026-04-31',
    '2026-13',
    '2026-00',
    '2026-03-00',
    '0000',
    '04/03/2026',
    '2026/03/04',
    '2026-3-4',
    '20260304',
    '2026-03-04T10:00',
    'March 2026',
    '26',
  ])('does not read %j; keeps the source and records NORMALIZATION-FAILED', (text) => {
    const draft = draftFor({ receipt_date: text });
    const { normalizations, findings } = normalizeIntake(draft);
    expect(normalizations.some((n) => n.field === 'receipt_date')).toBe(false);
    expect(draft.source.receiptDate.text).toBe(text);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: 'NORMALIZATION-FAILED',
      severity: 'Warning',
      field: 'receipt_date',
      message: NORMALIZATION_FAILED_TEXT.date,
      source: 'Rule output',
    });
    expect(findings[0]?.message).not.toContain(text);
  });

  it('names dates of numbered groups by their column', () => {
    const { normalizations, findings } = normalizeIntake(
      draftFor({
        suspect_2_name: 'Nolaxitan',
        suspect_2_start_date: '2026-02',
        suspect_2_stop_date: '2026-02-31',
        event_3_term: 'Headache',
        event_3_onset_date: '2026',
        lab_2_test: 'AST',
        lab_2_date: 'not known',
      }),
    );
    expect(normalizations.find((n) => n.field === 'suspect_2_start_date')).toMatchObject({
      normalized: '2026-02',
      method: 'iso-date-month',
    });
    expect(normalizations.find((n) => n.field === 'event_3_onset_date')).toMatchObject({
      normalized: '2026',
      method: 'iso-date-year',
    });
    // The blank event 2 onset date and the explicitly unknown lab 2 date are not normalized.
    expect(normalizations.some((n) => n.field === 'event_2_onset_date')).toBe(false);
    expect(normalizations.some((n) => n.field === 'lab_2_date')).toBe(false);
    expect(findings.map((f) => f.field)).toEqual(['suspect_2_stop_date']);
  });
});

describe('normalizeIntake: controlled values in lower case', () => {
  it.each([
    ['seriousness', 'Serious', 'serious'],
    ['seriousness', ' NON-SERIOUS ', 'non-serious'],
    ['report_type', 'Literature', 'literature'],
    ['patient_age_unit', 'Months', 'months'],
    ['patient_sex', 'MALE', 'male'],
    ['reporter_qualification', 'OTHER HEALTH PROFESSIONAL', 'other health professional'],
    ['reporter_country', 'ZZ', 'zz'],
    ['outcome', 'Recovered with SEQUELAE', 'recovered with sequelae'],
  ])('%s: %j -> %j, source kept', (field, text, lower) => {
    const { normalization, findings } = normalizationOf({ [field]: text }, field);
    expect(findings).toEqual([]);
    expect(normalization).toEqual({
      field,
      sourceText: text,
      normalized: lower,
      method: 'trim-lower-case',
    });
  });

  it('lower-cases a value outside the list without judging it (validation is task 4.1)', () => {
    const { normalization, findings } = normalizationOf({ outcome: 'Mostly Better' }, 'outcome');
    expect(normalization?.normalized).toBe('mostly better');
    expect(findings).toEqual([]);
  });

  it('does not normalize free-text fields', () => {
    const fields = normalizeIntake(draftFor()).normalizations.map((n) => n.field);
    for (const free of [
      'case_reference',
      'narrative',
      'suspect_1_name',
      'event_1_term',
      'lab_1_result',
      'suspect_1_route',
    ]) {
      expect(fields).not.toContain(free);
    }
  });
});

describe('normalizeIntake: redacted values and finding references', () => {
  it('does not normalize a redacted value', () => {
    const draft = draftFor({ outcome: 'Mrs Example' });
    expect(draft.source.outcome.redacted).toBe(true);
    const { normalizations, findings } = normalizeIntake(draft);
    expect(normalizations.some((n) => n.field === 'outcome')).toBe(false);
    expect(findings).toEqual([]);
  });

  it('shows no Case_Reference on a Finding when the reference was redacted', () => {
    const { findings } = normalizeIntake(
      draftFor({ case_reference: 'Mrs Example', patient_age: 'about forty' }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.caseReference).toBeNull();
    expect(JSON.stringify(findings)).not.toContain('Example');
    expect(JSON.stringify(findings)).not.toContain('about forty');
  });

  it('shows no Case_Reference on a Finding when the reference is blank', () => {
    const { findings } = normalizeIntake(draftFor({ case_reference: '', patient_age: 'x' }));
    expect(findings[0]?.caseReference).toBeNull();
  });
});
