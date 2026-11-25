// normalizeIntake: intake normalizations of one CaseDraft (task 3.2; design 3;
// INT-3.3, INT-3.5, INT-3.7, INT-3.8).
//
// Pure and deterministic. The draft is read and never changed: every Normalized_Value
// is returned as a separate Normalization naming the field (the documented column
// name), the unchanged Source_Data text, the Normalized_Value, and the method.
//
// Which values are normalized:
// - patient_age: read as a decimal number ("34" -> 34). Only digits with an optional
//   decimal point are read, with at most 15 digits, so that the number is exact.
//   Signs, exponents, decimal commas, units, and other digit forms are not read.
// - Dates (receipt_date, suspect_N_start_date, suspect_N_stop_date,
//   event_N_onset_date, lab_N_date): YYYY, YYYY-MM, or YYYY-MM-DD only; the
//   Normalized_Value is the same ISO text and the method names its precision
//   (year, month, or day). Impossible calendar dates (for example 2026-02-30),
//   year 0000, and any other form (for example 04/03/2026) are not read.
// - Controlled-value fields (report_type, seriousness, patient_age_unit,
//   patient_sex, reporter_qualification, reporter_country, outcome): trimmed and
//   written in lower case. Whether the value is in the controlled-value list is
//   checked later by validateCase (task 4.1), not here.
// Values that are blank, Explicit_Unknown_Values, or "[REDACTED]" are not
// normalized and produce no Finding here.
//
// A value that cannot be read keeps its Source_Data unchanged, gets no
// Normalization, and produces one NORMALIZATION-FAILED Finding whose message
// contains no value (INT-3.8).
import type { CaseDraft, FindingDraft, Normalization, SourceValue } from '../types.ts';
import {
  INTAKE_FINDING_SEVERITY,
  NORMALIZATION_FAILED_RULE_ID,
  NORMALIZATION_FAILED_TEXT,
  findingCaseReference,
  type NormalizationKind,
} from './findings.ts';

/** Method names recorded with each Normalization. */
export const NORMALIZATION_METHODS = Object.freeze({
  decimalNumber: 'decimal-number',
  dateYear: 'iso-date-year',
  dateMonth: 'iso-date-month',
  dateDay: 'iso-date-day',
  lowerCase: 'trim-lower-case',
} as const);

type Rule = 'number' | 'date' | 'controlled';

const DECIMAL = /^[0-9]+(?:\.[0-9]+)?$/;
const MAX_DIGITS = 15;
const ISO_DATE = /^([0-9]{4})(?:-([0-9]{2})(?:-([0-9]{2}))?)?$/;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Reads a plain decimal number, or returns null. */
export function readDecimal(text: string): number | null {
  const trimmed = text.trim();
  if (!DECIMAL.test(trimmed) || trimmed.replace('.', '').length > MAX_DIGITS) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** Reads an ISO date of year, month, or day precision, or returns null. */
export function readIsoDate(text: string): { iso: string; method: string } | null {
  const trimmed = text.trim();
  const match = ISO_DATE.exec(trimmed);
  if (match === null) return null;
  const year = Number(match[1]);
  if (year < 1) return null;
  if (match[2] === undefined) return { iso: trimmed, method: NORMALIZATION_METHODS.dateYear };
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  if (match[3] === undefined) return { iso: trimmed, method: NORMALIZATION_METHODS.dateMonth };
  const day = Number(match[3]);
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { iso: trimmed, method: NORMALIZATION_METHODS.dateDay };
}

/** The fields to normalize, in documented column order. */
function normalizableFields(draft: CaseDraft): [string, SourceValue, Rule][] {
  const s = draft.source;
  return [
    ['receipt_date', s.receiptDate, 'date'],
    ['report_type', s.reportType, 'controlled'],
    ['seriousness', s.seriousness, 'controlled'],
    ['patient_age', s.patient.age, 'number'],
    ['patient_age_unit', s.patient.ageUnit, 'controlled'],
    ['patient_sex', s.patient.sex, 'controlled'],
    ['reporter_qualification', s.reporter.qualification, 'controlled'],
    ['reporter_country', s.reporter.country, 'controlled'],
    ...s.suspects.flatMap((item, index): [string, SourceValue, Rule][] => [
      [`suspect_${index + 1}_start_date`, item.startDate, 'date'],
      [`suspect_${index + 1}_stop_date`, item.stopDate, 'date'],
    ]),
    ...s.events.map((item, index): [string, SourceValue, Rule] => [
      `event_${index + 1}_onset_date`,
      item.onsetDate,
      'date',
    ]),
    ...s.labs.map((item, index): [string, SourceValue, Rule] => [
      `lab_${index + 1}_date`,
      item.date,
      'date',
    ]),
    ['outcome', s.outcome, 'controlled'],
  ];
}

function normalizeOne(
  field: string,
  value: SourceValue,
  rule: Rule,
): Normalization | NormalizationKind {
  const sourceText = value.text;
  if (rule === 'controlled') {
    return {
      field,
      sourceText,
      normalized: sourceText.trim().toLowerCase(),
      method: NORMALIZATION_METHODS.lowerCase,
    };
  }
  if (rule === 'number') {
    const number = readDecimal(sourceText);
    if (number === null) return 'number';
    return { field, sourceText, normalized: number, method: NORMALIZATION_METHODS.decimalNumber };
  }
  const date = readIsoDate(sourceText);
  if (date === null) return 'date';
  return { field, sourceText, normalized: date.iso, method: date.method };
}

export function normalizeIntake(draft: CaseDraft): {
  normalizations: Normalization[];
  findings: FindingDraft[];
} {
  const normalizations: Normalization[] = [];
  const findings: FindingDraft[] = [];
  for (const [field, value, rule] of normalizableFields(draft)) {
    if (value.blank || value.explicitUnknown || value.redacted) continue;
    const result = normalizeOne(field, value, rule);
    if (typeof result === 'string') {
      findings.push({
        recordId: null,
        rowNumber: draft.rowNumber,
        caseReference: findingCaseReference(draft.caseReference),
        ruleId: NORMALIZATION_FAILED_RULE_ID,
        severity: INTAKE_FINDING_SEVERITY[NORMALIZATION_FAILED_RULE_ID] ?? 'Warning',
        field,
        message: NORMALIZATION_FAILED_TEXT[result],
        source: 'Rule output',
      });
    } else {
      normalizations.push(result);
    }
  }
  return { normalizations, findings };
}
