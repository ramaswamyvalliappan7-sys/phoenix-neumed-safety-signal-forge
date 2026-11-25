// mapRow: maps one privacy-screened row to a CaseDraft (task 3.2; design 3;
// INT-2.1, INT-3.2, INT-3.4, INT-3.5, INT-3.6).
//
// Pure and deterministic. Nothing is stored, logged, or given an identifier here;
// Record_IDs and Batch_IDs are assigned later by the import service.
//
// Privacy boundary. mapRow accepts only the result of screenRow, and checks it:
// - a rejected row (any strong match) yields "privacy-rejected" with the matches
//   (field, category, strength only) and no value of the row;
// - for an accepted row, every value is checked again: a redacted value must be
//   exactly "[REDACTED]", and every value to be kept must match no privacy
//   pattern. A row that fails these checks was not produced by screenRow, and
//   mapRow throws without including any value in the error.
// screenAndMapRow is the intended entry point: it screens a parsed row first and
// then maps it, so the screening step cannot be skipped by mistake.
//
// Source_Data. Each SourceValue keeps the screened text exactly, including
// letter case and spaces. Normalized values are never written here; they are
// computed separately by normalizeIntake (INT-3.5).
//
// Numbered column groups (design 3): up to 3 suspect products, adverse events,
// concomitant products, and laboratory results. Item 1 is always present. Items
// 2 and 3 are included up to the highest-numbered item that has any non-blank
// value, so that item N of the draft is always column group N of the file (a
// blank item 2 is kept when item 3 has content). An optional column that is
// absent from the file is treated as a blank value.
import {
  REDACTED_PLACEHOLDER,
  screenRow,
  screenValue,
  type PrivacyMatch,
  type RowScreenResult,
  type ScreenedValue,
} from '../privacy/screen.ts';
import type { CaseDraft, MapRowResult, RawRow, SourceValue } from '../types.ts';
import {
  DEFAULT_INTAKE_LIMITS,
  REPEATING_GROUPS,
  documentedHeaders,
  requiredHeaders,
} from './columns.ts';
import { MAP_ROW_PROBLEM_TEXT } from './findings.ts';

/** Explicit_Unknown_Values (design 3; design 14, row S16), compared after trimming, ignoring letter case. */
export const EXPLICIT_UNKNOWN_VALUES: readonly string[] = Object.freeze([
  'unknown',
  'not reported',
  'not known',
]);

const MAX_ITEMS = DEFAULT_INTAKE_LIMITS.maxRepeatingItems;
const DOCUMENTED = new Set(documentedHeaders(MAX_ITEMS));
const REQUIRED = requiredHeaders();
const NOT_SCREENED = 'mapRow requires the unchanged result of screenRow for this row.';

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/** True for a value with no content: empty, or only white space. */
export function isBlankText(text: string): boolean {
  return text.trim() === '';
}

/**
 * True when the trimmed text is an Explicit_Unknown_Value, ignoring letter case.
 * Only plain ASCII letters are compared, so look-alike characters are not read as
 * an Explicit_Unknown_Value.
 */
export function isExplicitUnknownText(text: string): boolean {
  const trimmed = text.trim();
  return PRINTABLE_ASCII.test(trimmed) && EXPLICIT_UNKNOWN_VALUES.includes(trimmed.toLowerCase());
}

/** Builds the SourceValue for one screened value. */
export function toSourceValue(screened: ScreenedValue): SourceValue {
  if (screened.redacted) {
    return { text: REDACTED_PLACEHOLDER, blank: false, explicitUnknown: false, redacted: true };
  }
  const text = screened.value;
  return {
    text,
    blank: isBlankText(text),
    explicitUnknown: isExplicitUnknownText(text),
    redacted: false,
  };
}

const BLANK_SOURCE: Readonly<SourceValue> = Object.freeze({
  text: '',
  blank: true,
  explicitUnknown: false,
  redacted: false,
});

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isMatch(value: unknown): value is PrivacyMatch {
  return (
    isObject(value) &&
    typeof value.field === 'string' &&
    typeof value.category === 'string' &&
    (value.strength === 'strong' || value.strength === 'weak')
  );
}

/** Copies a match with its three permitted properties only. */
function copyMatch(match: PrivacyMatch): PrivacyMatch {
  return { field: match.field, category: match.category, strength: match.strength };
}

function assertScreenedShape(screened: RowScreenResult): void {
  if (
    !isObject(screened) ||
    (screened.status !== 'accepted' && screened.status !== 'rejected') ||
    !isObject(screened.values) ||
    !Array.isArray(screened.matches) ||
    !screened.matches.every(isMatch)
  ) {
    throw new TypeError(NOT_SCREENED);
  }
  for (const value of Object.values(screened.values)) {
    if (
      !isObject(value) ||
      typeof value.value !== 'string' ||
      typeof value.redacted !== 'boolean' ||
      !Array.isArray(value.matches) ||
      !value.matches.every(isMatch)
    ) {
      throw new TypeError(NOT_SCREENED);
    }
  }
}

/** Checks that every kept value of an accepted row has passed screening. */
function assertAcceptedValuesScreened(screened: RowScreenResult): void {
  for (const [field, value] of Object.entries(screened.values)) {
    if (value.matches.some((match) => match.strength === 'strong'))
      throw new TypeError(NOT_SCREENED);
    if (value.redacted) {
      if (value.value !== REDACTED_PLACEHOLDER || value.matches.length === 0) {
        throw new TypeError(NOT_SCREENED);
      }
    } else if (value.matches.length > 0 || screenValue(field, value.value).matches.length > 0) {
      throw new TypeError(NOT_SCREENED);
    }
  }
}

function assertRowNumber(rowNumber: number): void {
  if (!Number.isSafeInteger(rowNumber) || rowNumber < 1) {
    throw new TypeError('mapRow requires a positive whole-number row number.');
  }
}

type GroupGetter = (field: string) => SourceValue;

/** Items 1..n of a numbered column group, where n is the highest item with content (at least 1). */
function groupItems<T>(
  prefix: string,
  get: (column: string) => SourceValue | undefined,
  build: (value: GroupGetter) => T,
): T[] {
  const group = REPEATING_GROUPS.find((candidate) => candidate.prefix === prefix);
  if (group === undefined) throw new TypeError('Unknown column group.');
  const column = (itemNumber: number, field: string) => `${prefix}_${itemNumber}_${field}`;
  let count = 1;
  for (let itemNumber = 2; itemNumber <= MAX_ITEMS; itemNumber += 1) {
    const hasContent = group.fields.some((field) => {
      const value = get(column(itemNumber, field));
      return value !== undefined && !value.blank;
    });
    if (hasContent) count = itemNumber;
  }
  return Array.from({ length: count }, (_, index) =>
    build((field) => get(column(index + 1, field)) ?? { ...BLANK_SOURCE }),
  );
}

/**
 * Maps one screened row to a CaseDraft. `screened` must be the unchanged result
 * of screenRow for the row's parsed values.
 */
export function mapRow(screened: RowScreenResult, rowNumber: number): MapRowResult {
  assertRowNumber(rowNumber);
  assertScreenedShape(screened);

  const valueMatches = Object.values(screened.values).flatMap((value) => value.matches);
  const strong = [...screened.matches, ...valueMatches].some((m) => m.strength === 'strong');
  if (screened.status === 'rejected' || strong) {
    if (screened.status !== 'rejected') throw new TypeError(NOT_SCREENED);
    return { kind: 'privacy-rejected', rowNumber, matches: screened.matches.map(copyMatch) };
  }
  assertAcceptedValuesScreened(screened);

  const columns = Object.keys(screened.values);
  if (columns.some((column) => !DOCUMENTED.has(column))) {
    return {
      kind: 'row-error',
      error: { rowNumber, reason: MAP_ROW_PROBLEM_TEXT['unrecognised-column'] },
    };
  }
  if (REQUIRED.some((column) => !Object.hasOwn(screened.values, column))) {
    return {
      kind: 'row-error',
      error: { rowNumber, reason: MAP_ROW_PROBLEM_TEXT['missing-column'] },
    };
  }

  const get = (column: string): SourceValue | undefined => {
    if (!Object.hasOwn(screened.values, column)) return undefined;
    const value = screened.values[column];
    return value === undefined ? undefined : toSourceValue(value);
  };
  const required = (column: string): SourceValue => get(column) ?? { ...BLANK_SOURCE };

  const draft: CaseDraft = {
    caseReference: required('case_reference'),
    rowNumber,
    source: {
      receiptDate: required('receipt_date'),
      reportType: required('report_type'),
      seriousness: required('seriousness'),
      patient: {
        age: required('patient_age'),
        ageUnit: required('patient_age_unit'),
        sex: required('patient_sex'),
        weightKg: required('patient_weight_kg'),
      },
      reporter: {
        qualification: required('reporter_qualification'),
        country: required('reporter_country'),
      },
      suspects: groupItems('suspect', get, (v) => ({
        name: v('name'),
        dose: v('dose'),
        doseUnit: v('dose_unit'),
        route: v('route'),
        startDate: v('start_date'),
        stopDate: v('stop_date'),
      })),
      events: groupItems('event', get, (v) => ({ term: v('term'), onsetDate: v('onset_date') })),
      concomitants: groupItems('concomitant', get, (v) => ({ name: v('name') })),
      labs: groupItems('lab', get, (v) => ({
        test: v('test'),
        result: v('result'),
        unit: v('unit'),
        date: v('date'),
      })),
      outcome: required('outcome'),
      narrative: required('narrative'),
    },
  };
  return { kind: 'case', draft };
}

/** Screens a parsed row with screenRow first, then maps it (INT-2.1). */
export function screenAndMapRow(row: RawRow): MapRowResult {
  return mapRow(screenRow(row.values), row.rowNumber);
}
