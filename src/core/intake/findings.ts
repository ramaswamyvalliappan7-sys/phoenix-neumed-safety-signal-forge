// Rule identifiers, default severities, and plain-language texts for the
// import-time Findings and row errors of task 3.2 (design 3 and 4; INT-1.4,
// INT-1.8, INT-3.8).
//
// No text contains a field value, a Case_Reference, a header name, or the file
// name, so that no flagged or personal-looking text can reach the Import_Report
// through a message (INT-1.9, INT-2.6, INT-2.7). Row numbers are the only
// variable content.
//
// The severities are the unvalidated demonstration defaults of design 14, row
// S13 (NORMALIZATION-FAILED and IMPORT-DUP-REFERENCE are Warnings). They are not
// a regulatory or clinical standard. The Severity_Configuration file is created
// in task 4.1.
import type { Severity, SourceValue } from '../types.ts';

export const NORMALIZATION_FAILED_RULE_ID = 'NORMALIZATION-FAILED';
export const IMPORT_DUP_REFERENCE_RULE_ID = 'IMPORT-DUP-REFERENCE';

export const INTAKE_FINDING_SEVERITY: Readonly<Record<string, Severity>> = Object.freeze({
  [NORMALIZATION_FAILED_RULE_ID]: 'Warning',
  [IMPORT_DUP_REFERENCE_RULE_ID]: 'Warning',
});

export type NormalizationKind = 'number' | 'date';

/** Messages for a failed normalization, by kind of normalization. */
export const NORMALIZATION_FAILED_TEXT: Readonly<Record<NormalizationKind, string>> = Object.freeze(
  {
    number:
      'The value could not be read as a number. Only digits with an optional decimal point are read, for example 34 or 0.5, with at most 15 digits. The source value is kept unchanged and no normalized value was recorded.',
    date: 'The value could not be read as a date. Dates must be written as YYYY, YYYY-MM, or YYYY-MM-DD and must be a real calendar date. The source value is kept unchanged and no normalized value was recorded.',
  },
);

export type MapRowProblem = 'unrecognised-column' | 'missing-column';

/** Row-error reasons from mapRow. They never name the column concerned. */
export const MAP_ROW_PROBLEM_TEXT: Readonly<Record<MapRowProblem, string>> = Object.freeze({
  'unrecognised-column':
    'The row contains a column that is not in the documented set, so it cannot be read as a case. The other rows are still read.',
  'missing-column':
    'The row is missing a required column, so it cannot be read as a case. The other rows are still read.',
});

function listRowNumbers(rowNumbers: readonly number[]): string {
  if (rowNumbers.length === 1) return `row ${rowNumbers[0]}`;
  const head = rowNumbers.slice(0, -1).join(', ');
  return `rows ${head} and ${rowNumbers[rowNumbers.length - 1]}`;
}

/** Warning text for a Case_Reference that repeats in one Case_File (INT-1.8). */
export function duplicateReferenceText(otherRowNumbers: readonly number[]): string {
  return `The same case reference also appears in ${listRowNumbers(otherRowNumbers)} of this file. Each row is kept as a separate record. Nothing was merged, changed, or removed.`;
}

/**
 * The Case_Reference shown with a Finding: null when it was redacted or is blank,
 * so that a flagged reference is never shown (design 2, "What happens on detection").
 */
export function findingCaseReference(caseReference: SourceValue): string | null {
  return caseReference.redacted || caseReference.blank ? null : caseReference.text;
}
