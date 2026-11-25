// Documented Case_File columns and intake limits (design 3; design 14, rows E3 and E4).
//
// Header names are lower-case snake_case. parseCaseFile matches them exactly
// (case-sensitive) after trimming spaces. Repeating items use numbered column
// groups; group 1 is required and groups 2 to maxRepeatingItems are optional.
//
// The limits are unvalidated demonstration defaults, not a regulatory or
// clinical standard.
import type { IntakeLimits } from '../types.ts';

/** 2 MB per file (2 x 1024 x 1024 bytes), 500 data rows, 3 items per repeating group. */
export const DEFAULT_INTAKE_LIMITS: Readonly<IntakeLimits> = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxRows: 500,
  maxRepeatingItems: 3,
});

const LEADING_COLUMNS: readonly string[] = Object.freeze([
  'case_reference',
  'receipt_date',
  'report_type',
  'seriousness',
  'patient_age',
  'patient_age_unit',
  'patient_sex',
  'patient_weight_kg',
  'reporter_qualification',
  'reporter_country',
]);

const TRAILING_COLUMNS: readonly string[] = Object.freeze(['outcome', 'narrative']);

export interface RepeatingGroup {
  readonly prefix: string;
  readonly fields: readonly string[];
}

/** Numbered column groups: `<prefix>_<N>_<field>`, N = 1..maxRepeatingItems. */
export const REPEATING_GROUPS: readonly RepeatingGroup[] = Object.freeze([
  Object.freeze({
    prefix: 'suspect',
    fields: Object.freeze(['name', 'dose', 'dose_unit', 'route', 'start_date', 'stop_date']),
  }),
  Object.freeze({ prefix: 'event', fields: Object.freeze(['term', 'onset_date']) }),
  Object.freeze({ prefix: 'concomitant', fields: Object.freeze(['name']) }),
  Object.freeze({ prefix: 'lab', fields: Object.freeze(['test', 'result', 'unit', 'date']) }),
]);

function groupColumns(group: RepeatingGroup, itemNumber: number): string[] {
  return group.fields.map((field) => `${group.prefix}_${itemNumber}_${field}`);
}

/** Header names that every Case_File must contain. */
export function requiredHeaders(): string[] {
  return [
    ...LEADING_COLUMNS,
    ...REPEATING_GROUPS.flatMap((group) => groupColumns(group, 1)),
    ...TRAILING_COLUMNS,
  ];
}

/** Every documented header name for the given number of items per repeating group. */
export function documentedHeaders(maxRepeatingItems: number): string[] {
  const repeating: string[] = [];
  for (const group of REPEATING_GROUPS) {
    for (let itemNumber = 1; itemNumber <= maxRepeatingItems; itemNumber += 1) {
      repeating.push(...groupColumns(group, itemNumber));
    }
  }
  return [...LEADING_COLUMNS, ...repeating, ...TRAILING_COLUMNS];
}
