// Notice text carried in the `notice` column of every CSV export (design section 10, A1).
// Wording follows the locked design; nothing here makes a validation or regulatory claim.

import type { CsvColumn } from './serialize.ts';

export interface CsvNoticeInput {
  /** ISO date of the validation run, or null when no validation run exists. */
  referenceDate: string | null;
  /** Severity_Configuration identifier, for example "sev_3f9a0c1d2b4e5f60". */
  severityConfigurationId: string;
  /** Configuration_Version, given for duplicate-screening exports only. */
  configurationVersion?: string;
}

export const CSV_NOTICE_STATEMENT =
  'Synthetic demonstration data only. Demonstration output; not clinically validated; ' +
  'not regulatory-approved. Not encrypted. Not a regulatory-compliant audit trail. ' +
  'Do not store real patient information.';

export const NO_REFERENCE_DATE_TEXT = 'none (no validation run)';

/** Prefix of the notice column's header name; the notice text follows it. */
export const NOTICE_HEADER_PREFIX = 'notice: ';

/** Builds the full notice text (without the "notice: " header prefix). */
export function buildCsvNotice(input: CsvNoticeInput): string {
  const parts = [
    CSV_NOTICE_STATEMENT,
    `Reference date: ${input.referenceDate ?? NO_REFERENCE_DATE_TEXT}.`,
    `Severity configuration: ${input.severityConfigurationId}.`,
  ];
  if (input.configurationVersion !== undefined) {
    parts.push(`Configuration version: ${input.configurationVersion}.`);
  }
  return parts.join(' ');
}

/**
 * The final notice column of an export. Its header is "notice: <noticeText>" and every data
 * row repeats noticeText. The text is used exactly as given.
 */
export function noticeColumn<T>(noticeText: string, rowId: (row: T) => string): CsvColumn<T> {
  return {
    name: `${NOTICE_HEADER_PREFIX}${noticeText}`,
    type: 'text',
    get: () => noticeText,
    rowId,
  };
}
