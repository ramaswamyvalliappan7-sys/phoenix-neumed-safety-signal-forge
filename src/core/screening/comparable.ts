// toComparable: one ComparableRecord per stored case (task 6.2; design 1a, 5.1,
// 5.2, 5.3, 5.7; ADS-3.5, ADS-3.11, ADS-3.13, ADS-4.1, ADS-4.2).
//
// Pure and deterministic. The StoredCase and the configuration are only read. The
// result is a new object holding Comparison_Values next to copies of the Source_Data
// text; it never replaces Source_Data or an intake Normalized_Value (ADS-4.2). No
// identifier is created, nothing is stored, and no clock is read.
//
// What this function does not do: it compares nothing, gives no Signal_Outcome, no
// score, and no rank (tasks 6.3 to 6.6). It uses no MedDRA coding, synonym list,
// brand-to-ingredient mapping, or other terminology (ADS-4.8), and it draws no
// conclusion about causality, seriousness, reportability, or whether two records
// describe the same patient.
//
// State of each source field, in this precedence (design 5.3; Conflicts C4):
//   1. "redacted": the value is the Redacted_Placeholder; it carries no information
//      (ADS-3.13).
//   2. "blank": the value has no content.
//   3. "stated-unknown": the value is an Explicit_Unknown_Value.
//   4. "not-comparable": a stated value that cannot be used for comparison: a date or
//      age that cannot be read, an age unit outside the four documented units, or a
//      text whose Comparison_Value is empty (for example "---", which contains only
//      punctuation). An empty Comparison_Value is never passed on as a value, because
//      two empty texts would otherwise look identical.
// A field with a state has comparisonValue "" and is never used as a value. When a
// whole signal is absent, every entry of its comparisonValue is "" as well.
//
// When a whole signal is absent, its reason follows the design precedence of
// Not_Comparable ("redacted", then "not-comparable"), then Missing ("blank"), then
// Unknown_Stated ("stated-unknown"):
// - Single fields (caseReference, sex, narrative): the state of the field.
// - ageGroup (patient_age with patient_age_unit): absent when either field has a
//   state; the reason is the higher-precedence state of the two. No unit is assumed
//   when the unit is blank or unknown.
// - Lists (suspectProducts, eventTerms) and onsetDate (one date chosen from the
//   event onset dates): blank positions are ignored (design 5.3). Positions that are
//   redacted, unknown, or not comparable are left out of the values but kept, with
//   their reason, in sourceFields. The signal is absent only when no usable position
//   remains: "blank" when every position is blank, otherwise the highest-precedence
//   reason among the remaining positions.
//   For lists, the design (5.3) says only that blank positions are ignored. Which of
//   the redacted, unknown, or not-comparable positions a list-credit denominator
//   should count is not settled by the design; sourceFields keeps them so that task
//   6.3 can apply whichever rule is approved. The usable values exclude them.
// - Composites (otherDates, reporterContext): every sub-attribute keeps its own
//   position and state. The signal is absent only when no sub-attribute is usable;
//   the reason is then the highest-precedence state among all sub-attributes,
//   including blank ones (design 5.3, composite signals).
//   For otherDates, each readable sub-date is in sourceFields[i].date, kept in its
//   position (receipt_date, then suspect_1_start_date).
//
// Dates keep their stated precision (year, month, or day) with the earliest and latest
// possible day, counted from 1970-01-01 (validation/dates.ts). An omitted month or day
// is never filled in, and the current date is never used.
import { readDecimal } from '../intake/normalize.ts';
import { REDACTED_PLACEHOLDER } from '../privacy/screen.ts';
import { normalizeForComparison } from '../text/index.ts';
import type {
  AbsentReason,
  AgeDerivation,
  ComparableRecord,
  NormalizedDate,
  ScreeningConfig,
  SignalInput,
  SourceFieldInput,
  SourceValue,
  StoredCase,
} from '../types.ts';
import { readDateRange } from '../validation/dates.ts';

/** Absent reasons from highest to lowest precedence (design 5.3; Conflicts C4). */
export const ABSENT_REASON_PRECEDENCE: readonly AbsentReason[] = Object.freeze([
  'redacted',
  'not-comparable',
  'blank',
  'stated-unknown',
]);

interface UnitConversion {
  /** Source units per year, as an exact fraction numerator / denominator. */
  readonly numerator: bigint;
  readonly denominator: bigint;
  readonly divisor: number;
  readonly text: string;
}

/**
 * Age unit conversions to years (design 5.2; design 14, row S12): months ÷ 12,
 * weeks ÷ 52.1775, days ÷ 365.25. Unvalidated demonstration defaults.
 */
export const AGE_UNIT_CONVERSIONS: Readonly<Record<AgeDerivation['unit'], UnitConversion>> =
  Object.freeze({
    years: Object.freeze({ numerator: 1n, denominator: 1n, divisor: 1, text: 'years ÷ 1' }),
    months: Object.freeze({ numerator: 12n, denominator: 1n, divisor: 12, text: 'months ÷ 12' }),
    weeks: Object.freeze({
      numerator: 521775n,
      denominator: 10000n,
      divisor: 52.1775,
      text: 'weeks ÷ 52.1775',
    }),
    days: Object.freeze({
      numerator: 1461n,
      denominator: 4n,
      divisor: 365.25,
      text: 'days ÷ 365.25',
    }),
  });

function isAgeUnit(text: string): text is AgeDerivation['unit'] {
  return Object.hasOwn(AGE_UNIT_CONVERSIONS, text);
}

function highestPrecedence(reasons: readonly AbsentReason[]): AbsentReason | null {
  return ABSENT_REASON_PRECEDENCE.find((reason) => reasons.includes(reason)) ?? null;
}

/** The source state of one value, or null when the value is stated. */
function sourceState(value: SourceValue): AbsentReason | null {
  if (value.redacted || value.text === REDACTED_PLACEHOLDER) return 'redacted';
  if (value.blank) return 'blank';
  if (value.explicitUnknown) return 'stated-unknown';
  return null;
}

function absentField(field: string, value: SourceValue, absent: AbsentReason): SourceFieldInput {
  return { field, sourceText: value.text, comparisonValue: '', absent };
}

/** A text field: its Comparison_Value is the Comparison_Normalization of the text. */
function textField(field: string, value: SourceValue): SourceFieldInput {
  const state = sourceState(value);
  if (state !== null) return absentField(field, value, state);
  const comparisonValue = normalizeForComparison(value.text);
  if (comparisonValue === '') return absentField(field, value, 'not-comparable');
  return { field, sourceText: value.text, comparisonValue, absent: null };
}

/** A date field: YYYY, YYYY-MM, or YYYY-MM-DD with its earliest and latest possible day. */
function dateField(field: string, value: SourceValue): SourceFieldInput {
  const state = sourceState(value);
  if (state !== null) return absentField(field, value, state);
  const range = readDateRange(value.text);
  if (range === null) return absentField(field, value, 'not-comparable');
  const date: NormalizedDate = {
    precision: range.precision,
    earliest: range.earliest,
    latest: range.latest,
    text: range.text,
  };
  return { field, sourceText: value.text, comparisonValue: range.text, absent: null, date };
}

function singleSignal(field: SourceFieldInput): SignalInput {
  return {
    sourceText: [field.sourceText],
    comparisonValue: [field.comparisonValue],
    absent: field.absent,
    sourceFields: [field],
  };
}

/** Absent reason of a list: blank positions are ignored (design 5.3). */
function listAbsentReason(fields: readonly SourceFieldInput[]): AbsentReason | null {
  if (fields.some((field) => field.absent === null)) return null;
  const stated = fields.flatMap((field) =>
    field.absent === null || field.absent === 'blank' ? [] : [field.absent],
  );
  return stated.length === 0 ? 'blank' : highestPrecedence(stated);
}

function listSignal(fields: SourceFieldInput[]): SignalInput {
  const usable = fields.filter((field) => field.absent === null);
  return {
    sourceText: usable.map((field) => field.sourceText),
    comparisonValue: usable.map((field) => field.comparisonValue),
    absent: listAbsentReason(fields),
    sourceFields: fields,
  };
}

function compositeSignal(fields: SourceFieldInput[]): SignalInput {
  const reasons = fields.flatMap((field) => (field.absent === null ? [] : [field.absent]));
  return {
    sourceText: fields.map((field) => field.sourceText),
    comparisonValue: fields.map((field) => field.comparisonValue),
    absent: reasons.length === fields.length ? highestPrecedence(reasons) : null,
    sourceFields: fields,
  };
}

/**
 * Earliest event onset date (design 5.1): the usable onset date with the earliest
 * possible day. Ties are broken by the earlier latest possible day (the more precise
 * date, for example "2026-03-01" before "2026-03"), then by the lower event number.
 *
 * This is the earliest READABLE onset date only. When another onset date is redacted,
 * unreadable, or stated as unknown, the actual earliest onset may be earlier; those
 * dates stay in sourceFields with their reasons. Whether such a partly unavailable
 * onset signal should be compared at all is not settled by design 5.1 or 5.3 and is
 * an open question for scientific-lead review (task 6.2 safeguard review).
 */
function onsetSignal(fields: SourceFieldInput[]): SignalInput {
  let chosen: SourceFieldInput | undefined;
  for (const field of fields) {
    const date = field.date;
    if (field.absent !== null || date === undefined) continue;
    const best = chosen?.date;
    if (
      best === undefined ||
      date.earliest < best.earliest ||
      (date.earliest === best.earliest && date.latest < best.latest)
    ) {
      chosen = field;
    }
  }
  const absent = listAbsentReason(fields);
  if (chosen === undefined || chosen.date === undefined || absent !== null) {
    return {
      sourceText: [],
      comparisonValue: [],
      absent: absent ?? 'blank',
      dates: [],
      sourceFields: fields,
    };
  }
  return {
    sourceText: [chosen.sourceText],
    comparisonValue: [chosen.comparisonValue],
    absent: null,
    dates: [chosen.date],
    sourceFields: fields,
  };
}

interface Fraction {
  readonly numerator: bigint;
  readonly denominator: bigint; // always > 0
}

/** Exact value of plain decimal text such as "104.355" (already checked by readDecimal). */
function decimalTextFraction(text: string): Fraction {
  const [whole = '0', fraction = ''] = text.split('.');
  return { numerator: BigInt(whole + fraction), denominator: 10n ** BigInt(fraction.length) };
}

/**
 * Exact value of a configured number as written in decimal (for example 2, 0.5, or
 * 1e-7), so that a boundary such as 2 years is compared without rounding error.
 */
function numberFraction(value: number): Fraction | null {
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:e([+-][0-9]+))?$/.exec(String(value));
  if (match === null) return null;
  const [, sign = '', whole = '0', fraction = '', exponentText = '0'] = match;
  const exponent = Number(exponentText) - fraction.length;
  let numerator = BigInt(whole + fraction);
  let denominator = 1n;
  if (exponent >= 0) numerator *= 10n ** BigInt(exponent);
  else denominator = 10n ** BigInt(-exponent);
  return { numerator: sign === '-' ? -numerator : numerator, denominator };
}

function compareFractions(a: Fraction, b: Fraction): number {
  const left = a.numerator * b.denominator;
  const right = b.numerator * a.denominator;
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Index of the configured age group whose bounds contain the age in years
 * (minYears inclusive, maxYearsExclusive exclusive), or -1 when none does.
 * The comparison is exact: age ÷ conversion is never rounded.
 */
function ageGroupIndexOf(years: Fraction, cfg: ScreeningConfig): number {
  return cfg.ageGroups.findIndex((group) => {
    const min = numberFraction(group.minYears);
    if (min === null || compareFractions(years, min) < 0) return false;
    if (group.maxYearsExclusive === null) return true;
    const max = numberFraction(group.maxYearsExclusive);
    return max !== null && compareFractions(years, max) < 0;
  });
}

function ageSignal(c: StoredCase, cfg: ScreeningConfig): SignalInput {
  const { age, ageUnit } = c.source.patient;
  let ageField: SourceFieldInput;
  const ageState = sourceState(age);
  const ageNumber = ageState === null ? readDecimal(age.text) : null;
  if (ageState !== null) ageField = absentField('patient_age', age, ageState);
  else if (ageNumber === null) ageField = absentField('patient_age', age, 'not-comparable');
  else
    ageField = {
      field: 'patient_age',
      sourceText: age.text,
      comparisonValue: String(ageNumber),
      absent: null,
    };

  let unitField: SourceFieldInput;
  const unitState = sourceState(ageUnit);
  const unitText = ageUnit.text.trim().toLowerCase();
  if (unitState !== null) unitField = absentField('patient_age_unit', ageUnit, unitState);
  else if (!isAgeUnit(unitText))
    unitField = absentField('patient_age_unit', ageUnit, 'not-comparable');
  else
    unitField = {
      field: 'patient_age_unit',
      sourceText: ageUnit.text,
      comparisonValue: unitText,
      absent: null,
    };

  // When the signal is absent, both signal-level Comparison_Values are ""; each field
  // still shows its own state in sourceFields.
  const fields = [ageField, unitField];
  const base = {
    sourceText: fields.map((field) => field.sourceText),
    comparisonValue: fields.map((field) => field.comparisonValue),
    sourceFields: fields,
  };
  const reasons = fields.flatMap((field) => (field.absent === null ? [] : [field.absent]));
  if (reasons.length > 0 || ageNumber === null || !isAgeUnit(unitText)) {
    return {
      ...base,
      comparisonValue: ['', ''],
      absent: highestPrecedence(reasons) ?? 'not-comparable',
      ageGroupIndex: null,
    };
  }
  const conversion = AGE_UNIT_CONVERSIONS[unitText];
  const ageFraction = decimalTextFraction(age.text.trim());
  const years: Fraction = {
    numerator: ageFraction.numerator * conversion.denominator,
    denominator: ageFraction.denominator * conversion.numerator,
  };
  const index = ageGroupIndexOf(years, cfg);
  const group = cfg.ageGroups[index];
  if (group === undefined) {
    return { ...base, comparisonValue: ['', ''], absent: 'not-comparable', ageGroupIndex: null };
  }
  return {
    ...base,
    absent: null,
    ageGroupIndex: index,
    age: {
      unit: unitText,
      conversion: conversion.text,
      ageYears: ageNumber / conversion.divisor,
      groupId: group.id,
      groupLabel: group.label,
    },
  };
}

const BLANK: Readonly<SourceValue> = Object.freeze({
  text: '',
  blank: true,
  explicitUnknown: false,
  redacted: false,
});

/**
 * Builds the ComparableRecord of one stored case (design 5.7). The case and the
 * configuration are only read; the result shares no object with either of them.
 */
export function toComparable(c: StoredCase, cfg: ScreeningConfig): ComparableRecord {
  const s = c.source;
  return {
    recordId: c.recordId,
    caseReference: c.caseReference.text,
    batchId: c.batchId ?? null,
    signals: {
      caseReference: singleSignal(textField('case_reference', c.caseReference)),
      ageGroup: ageSignal(c, cfg),
      sex: singleSignal(textField('patient_sex', s.patient.sex)),
      suspectProducts: listSignal(
        s.suspects.map((item, index) => textField(`suspect_${index + 1}_name`, item.name)),
      ),
      eventTerms: listSignal(
        s.events.map((item, index) => textField(`event_${index + 1}_term`, item.term)),
      ),
      onsetDate: onsetSignal(
        s.events.map((item, index) => dateField(`event_${index + 1}_onset_date`, item.onsetDate)),
      ),
      otherDates: compositeSignal([
        dateField('receipt_date', s.receiptDate),
        dateField('suspect_1_start_date', s.suspects[0]?.startDate ?? BLANK),
      ]),
      reporterContext: compositeSignal([
        textField('reporter_qualification', s.reporter.qualification),
        textField('reporter_country', s.reporter.country),
      ]),
      narrative: singleSignal(textField('narrative', s.narrative)),
    },
  };
}
