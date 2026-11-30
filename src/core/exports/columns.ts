// Export column allowlists and cell handling (task 20.1; design 2, 9.1, and 10; ADS-18.6,
// ADS-18.10, ADS-18.11, INT-7.3, INT-7.4, INT-7.8).
//
// Each export is built only from the columns listed here, in this fixed order, with the
// CSV_Column_Type declared in code. A column that is not listed cannot reach a file, so no
// narrative, Source_Data value other than the Case_Reference, Case_File name, or flagged value
// can be exported by accident. The `notice` column is added last by the serializer step.
//
// Every column has exactly one handling:
// - "numeric": an application-generated number, checked by the Type_Aware_Serializer.
// - "screened": the value goes through the Privacy_Screener (strong match: no export; weak match:
//   "[REDACTED]" in the file only). This is the handling of every text column that is not on the
//   approved identifier list below, including timestamps, dates, enumerations, and labels.
// - "generated-id": an application-generated identifier that must match its exact, fully anchored
//   format. It is NOT screened for personal information.
//
// DOCUMENTED DEVIATION FROM LITERAL ADS-18.6 (scientific-lead decision, task 20.1). ADS-18.6 asks
// for every exported text value to be screened. The Privacy_Screener produces false strong matches
// on machine-generated identifiers (a digit run inside a UUID matches the telephone-like pattern;
// the Record_IDs of the test identifier generator always do), which would make exports refuse at
// random. The scientific lead therefore approved strict format validation, instead of screening,
// ONLY for the identifier kinds in GENERATED_IDENTIFIER_KINDS. This is an implementation deviation
// pending formal reconciliation of the requirements; it is not literal compliance with ADS-18.6.
// A malformed identifier refuses the whole export. No other exception exists without lead review.
//
// Everything here is pure: no storage, clock, or browser APIs.
import { SIGNAL_IDS } from '../config/index.ts';
import { UUID_ID_PATTERN, isConfigurationVersion, isIdentifier } from '../ids.ts';
import { isSeverityConfigurationId } from '../validation/config.ts';

export const EXPORT_TYPES = [
  'validation-report',
  'candidate-list',
  'decision-history',
  'reviewer-comments',
] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

/** Export type labels used in file names (design 9.1). */
export const EXPORT_FILE_LABELS: Readonly<Record<ExportType, string>> = Object.freeze({
  'validation-report': 'validation-report',
  'candidate-list': 'candidates',
  'decision-history': 'decisions',
  'reviewer-comments': 'reviewer-comments',
});

export function isExportType(value: unknown): value is ExportType {
  return typeof value === 'string' && (EXPORT_TYPES as readonly string[]).includes(value);
}

/** The identifier kinds approved for strict format validation instead of screening. */
export const GENERATED_IDENTIFIER_KINDS = [
  'record-id',
  'batch-id',
  'screening-run-id',
  'validation-run-id',
  'decision-entry-id',
  'comment-id',
  'pair-key',
  'configuration-version',
  'severity-configuration-id',
] as const;
export type GeneratedIdentifierKind = (typeof GENERATED_IDENTIFIER_KINDS)[number];

/** `rec_…|rec_…` with two valid, different Record_IDs and the lower one first (ADS-2.3). */
export function isPairKeyText(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const parts = value.split('|');
  const [lower, higher] = parts;
  return (
    parts.length === 2 &&
    lower !== undefined &&
    higher !== undefined &&
    isIdentifier('rec', lower) &&
    isIdentifier('rec', higher) &&
    lower < higher
  );
}

/** Exact, fully anchored format checks; none of them inspects or accepts free text. */
export const GENERATED_IDENTIFIER_VALIDATORS: Readonly<
  Record<GeneratedIdentifierKind, (value: unknown) => boolean>
> = Object.freeze({
  'record-id': (v) => isIdentifier('rec', v),
  'batch-id': (v) => isIdentifier('bat', v),
  'screening-run-id': (v) => isIdentifier('run', v),
  'validation-run-id': (v) => isIdentifier('val', v),
  'decision-entry-id': (v) => isIdentifier('dec', v),
  'comment-id': (v) => isIdentifier('com', v),
  'pair-key': isPairKeyText,
  'configuration-version': isConfigurationVersion,
  'severity-configuration-id': isSeverityConfigurationId,
});

/**
 * A row identifier that may appear in a refusal message: one generated identifier or one Pair_Key,
 * in the exact identifier format. Anything else is never shown.
 */
export function isRowIdentifier(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = value.split('|');
  return (
    (parts.length === 1 || parts.length === 2) && parts.every((part) => UUID_ID_PATTERN.test(part))
  );
}

export type ColumnHandling =
  | { kind: 'numeric' }
  | { kind: 'screened' }
  | {
      kind: 'generated-id';
      id: GeneratedIdentifierKind;
      /** A fixed label that may stand in for the identifier; it is screened like other text. */
      alternateScreenedText?: string;
    };

export interface ProjectionColumn {
  name: string;
  handling: ColumnHandling;
}

export const BATCH_UNKNOWN_TEXT = 'Batch unknown';
export const NOT_YET_REVIEWED_TEXT = 'Not yet reviewed';
export const YES_TEXT = 'yes';
export const NO_TEXT = 'no';
export const OUTCOME_COLUMN_PREFIX = 'outcome_';
export const CONTRIBUTION_COLUMN_PREFIX = 'contribution_';

const text = (name: string): ProjectionColumn => ({ name, handling: { kind: 'screened' } });
const number = (name: string): ProjectionColumn => ({ name, handling: { kind: 'numeric' } });
const id = (name: string, kind: GeneratedIdentifierKind, alternate?: string): ProjectionColumn => ({
  name,
  handling:
    alternate === undefined
      ? { kind: 'generated-id', id: kind }
      : { kind: 'generated-id', id: kind, alternateScreenedText: alternate },
});

const VALIDATION_REPORT_COLUMNS: readonly ProjectionColumn[] = [
  id('record_id', 'record-id'),
  text('case_reference'),
  text('rule_id'),
  text('severity'),
  text('field'),
  text('message'),
  text('source'),
  text('reference_date'),
  text('generated_at'),
  text('severity_configuration'),
];

// Column order is fixed here (design 10 groups columns by type for readability only). The nine
// signals are the authoritative SIGNAL_IDS in their documented order.
const CANDIDATE_LIST_COLUMNS: readonly ProjectionColumn[] = [
  id('pair_key', 'pair-key'),
  id('lower_record_id', 'record-id'),
  id('higher_record_id', 'record-id'),
  text('case_reference_a'),
  text('case_reference_b'),
  id('batch_id_a', 'batch-id', BATCH_UNKNOWN_TEXT),
  id('batch_id_b', 'batch-id', BATCH_UNKNOWN_TEXT),
  text('pair_relationship'),
  text('similarity_band'),
  number('similarity_score'),
  number('pre_penalty_score'),
  number('evidence_coverage'),
  number('reporting_threshold'),
  text('limited_information'),
  text('conflict_retention'),
  ...SIGNAL_IDS.map((signal) => text(`${OUTCOME_COLUMN_PREFIX}${signal}`)),
  ...SIGNAL_IDS.map((signal) => number(`${CONTRIBUTION_COLUMN_PREFIX}${signal}`)),
  text('current_disposition'),
  id('screening_run_id', 'screening-run-id'),
  id('configuration_version', 'configuration-version'),
  text('generated_at'),
];

const DECISION_HISTORY_COLUMNS: readonly ProjectionColumn[] = [
  id('decision_entry_id', 'decision-entry-id'),
  id('pair_key', 'pair-key'),
  id('record_id_a', 'record-id'),
  id('record_id_b', 'record-id'),
  text('case_reference_a'),
  text('case_reference_b'),
  text('disposition'),
  text('reviewer_identity'),
  text('rationale'),
  text('recorded_at'),
  id('screening_run_id', 'screening-run-id'),
  text('similarity_band'),
  number('similarity_score'),
  id('configuration_version', 'configuration-version'),
];

const REVIEWER_COMMENTS_COLUMNS: readonly ProjectionColumn[] = [
  id('comment_id', 'comment-id'),
  id('record_id', 'record-id'),
  text('case_reference'),
  text('reviewer_name'),
  text('role_label'),
  text('recorded_at'),
  text('comment'),
  text('label'),
];

/** The documented columns of each export, without the final `notice` column. */
export const EXPORT_COLUMNS: Readonly<Record<ExportType, readonly ProjectionColumn[]>> =
  Object.freeze({
    'validation-report': Object.freeze(VALIDATION_REPORT_COLUMNS),
    'candidate-list': Object.freeze(CANDIDATE_LIST_COLUMNS),
    'decision-history': Object.freeze(DECISION_HISTORY_COLUMNS),
    'reviewer-comments': Object.freeze(REVIEWER_COMMENTS_COLUMNS),
  });
