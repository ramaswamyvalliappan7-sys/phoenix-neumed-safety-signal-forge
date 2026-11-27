// Import-time diagnostics and Import_Report texts of the ImportService (task 9.1; design 2,
// 3, and "Data Models"; INT-1.3, INT-1.4, INT-2.2, INT-2.3, INT-2.6, INT-2.7).
//
// Two fixed import-diagnostic rule identifiers (scientific-lead decision 1 of task 9.1,
// option B):
// - PRIVACY-STRONG-REJECTED (severity Error): a row was rejected because a value matched a
//   strong privacy pattern. One Finding per flagged field and category of that row.
// - ROW-UNPARSEABLE (severity Error): a row could not be read as a case.
// These are import-process findings, not validation rules. They are NOT part of the
// validation rule catalogue (src/config/validation-config.json) or of the
// Severity_Configuration: their severity is fixed here, cannot be configured, and is not
// included in the Severity_Configuration identifier. checkValidationConfigFile refuses
// both identifiers as unknown rules. Their Findings appear only in the Import_Report,
// never in the case-linked findings store, and always have recordId, validationRunId, and
// caseReference set to null: a rejected or unparseable row is identified by its row
// number only, so that no value of it is stored (INT-2.2).
//
// PRIVACY-WEAK-REDACTED is a catalogue rule; its severity comes from the
// Severity_Configuration and is passed in by the caller.
//
// Privacy. Every text here is fixed. The only variable content is a row number, a
// documented column name, a privacy category code, and the configured limits. No text
// contains a field value, a matched substring, a header name from the file, or the file
// name; a flagged value is shown only as the mask "••••" (INT-2.6, INT-2.7, INT-1.9).
// Pattern screening is heuristic: it misses some personal information and flags some
// harmless text.
import type { PrivacyMatch } from '../privacy/screen.ts';
import type {
  FindingDraft,
  IntakeLimits,
  RowError,
  Severity,
  SourceValue,
  StructuralReason,
} from '../types.ts';
import { findingCaseReference } from './findings.ts';
export const PRIVACY_STRONG_REJECTED_RULE_ID = 'PRIVACY-STRONG-REJECTED';
export const ROW_UNPARSEABLE_RULE_ID = 'ROW-UNPARSEABLE';
export const PRIVACY_WEAK_REDACTED_RULE_ID = 'PRIVACY-WEAK-REDACTED';
/** The two fixed import-diagnostic rule identifiers; not configurable. */
export const IMPORT_DIAGNOSTIC_RULE_IDS: readonly string[] = Object.freeze([
  PRIVACY_STRONG_REJECTED_RULE_ID,
  ROW_UNPARSEABLE_RULE_ID,
]);
/** Fixed severities of the import diagnostics; outside the Severity_Configuration. */
export const IMPORT_DIAGNOSTIC_SEVERITY: Readonly<Record<string, Severity>> = Object.freeze({
  [PRIVACY_STRONG_REJECTED_RULE_ID]: 'Error',
  [ROW_UNPARSEABLE_RULE_ID]: 'Error',
});
/** The masked indicator shown instead of a flagged value (INT-2.6). */
export const PRIVACY_MASK = '••••';
function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${bytes} bytes`;
}
/** Plain-language text for each Structural_Rejection reason (INT-1.3, INT-1.5). */
export function structuralRejectionText(reason: StructuralReason, limits: IntakeLimits): string {
  const none = 'No case from this file was stored.';
  switch (reason) {
    case 'unreadable':
      return `The file could not be read. ${none}`;
    case 'not-csv':
      return `The file is not a CSV case file: the file name must end in .csv and the first row must be a readable header row. ${none}`;
    case 'too-large':
      return `The file is larger than the limit of ${megabytes(limits.maxBytes)}. ${none}`;
    case 'too-many-rows':
      return `The file has more than ${limits.maxRows} data rows, which is the limit. ${none}`;
    case 'invalid-utf8':
      return `The file is not valid UTF-8 text. ${none}`;
    case 'missing-required-header':
      return `A required column is missing from the header row. ${none}`;
    case 'unrecognised-header':
      return `The header row contains a column name that is not in the documented column set. Column names are matched exactly, including letter case. ${none}`;
    case 'duplicated-header':
      return `A column name appears more than once in the header row. ${none}`;
  }
}
/** Message of a PRIVACY-STRONG-REJECTED Finding. */
export function strongRejectionText(match: PrivacyMatch): string {
  return `A value in this field matched a ${match.strength} privacy pattern (category ${match.category}): ${PRIVACY_MASK}. Because the row matched at least one strong pattern, the whole row was rejected and no value of it was stored. Pattern screening is heuristic.`;
}
/** Message of a PRIVACY-WEAK-REDACTED Finding. */
export function weakRedactionText(match: PrivacyMatch): string {
  return `A value in this field matched a weak privacy pattern (category ${match.category}): ${PRIVACY_MASK}. The value was stored as [REDACTED]; the other values of the case were kept. Pattern screening is heuristic.`;
}
/**
 * PRIVACY-STRONG-REJECTED Findings of one rejected row: one per flagged field and
 * category, identified by row number only (caseReference null).
 */
export function strongRejectionFindings(
  rowNumber: number,
  matches: readonly PrivacyMatch[],
): FindingDraft[] {
  const seen = new Set<string>();
  const findings: FindingDraft[] = [];
  for (const match of matches) {
    const key = `${match.field}\u0000${match.category}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      recordId: null,
      rowNumber,
      caseReference: null,
      ruleId: PRIVACY_STRONG_REJECTED_RULE_ID,
      severity: 'Error',
      field: match.field,
      message: strongRejectionText(match),
      source: 'Rule output',
    });
  }
  return findings;
}
/** ROW-UNPARSEABLE Finding of one row error; its reason is the fixed parser or mapping text. */
export function rowUnparseableFinding(error: RowError): FindingDraft {
  return {
    recordId: null,
    rowNumber: error.rowNumber,
    caseReference: null,
    ruleId: ROW_UNPARSEABLE_RULE_ID,
    severity: 'Error',
    field: 'row',
    message: error.reason,
    source: 'Rule output',
  };
}
/**
 * PRIVACY-WEAK-REDACTED Findings of one accepted row: one per redacted field and weak
 * category. The Case_Reference is shown only when it was not itself redacted.
 */
export function weakRedactionFindings(
  rowNumber: number,
  caseReference: SourceValue,
  matches: readonly PrivacyMatch[],
  severity: Severity,
): FindingDraft[] {
  const seen = new Set<string>();
  const findings: FindingDraft[] = [];
  for (const match of matches) {
    if (match.strength !== 'weak') continue;
    const key = `${match.field}\u0000${match.category}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      recordId: null,
      rowNumber,
      caseReference: findingCaseReference(caseReference),
      ruleId: PRIVACY_WEAK_REDACTED_RULE_ID,
      severity,
      field: match.field,
      message: weakRedactionText(match),
      source: 'Rule output',
    });
  }
  return findings;
}
