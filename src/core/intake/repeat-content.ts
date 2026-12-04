// Repeated-content check of an import (repeated-import usability correction).
//
// A Case_Content_Fingerprint is the SHA-256 hash of the cases one import stores, taken over
// each case's Case_Reference and Source_Data exactly as screened (the values that would be
// stored). It is used only to warn, before anything is saved, that a file would store cases
// whose content is identical to the cases of an earlier Import_Batch. It never blocks,
// merges, replaces, or deletes anything; the user may cancel or import again deliberately.
//
// What is compared, and what is not:
// - Every case of the file and every case of the earlier batch, as a whole: the same number
//   of cases, and for each case every Source_Data field (blank, stated-unknown, and redacted
//   states included). A shared Case_Reference alone never matches, and a follow-up report
//   that changes or adds any value gives a different fingerprint.
// - Row order, row numbers, line breaks, quoting, the file name, the Reference_Date, and
//   rows that are not stored (privacy-rejected or unreadable rows) are not part of it. So
//   the check concerns the stored case content, not the file bytes.
// - It is recomputed from the stored cases of each earlier batch, so it needs no new stored
//   field: batches imported before this check existed, and batches added by a restore, are
//   compared in the same way.
//
// A matching fingerprint is rule output about stored content. It does not show that two
// records describe one person or one event.
import { canonicalJson } from '../canonical-json.ts';
import type { CaseDraft, Hasher } from '../types.ts';

/** Version tag hashed with the content, so that a future change of the method is visible. */
export const CASE_CONTENT_FINGERPRINT_METHOD = 'pnssf-case-content-v1';

/** The part of a case draft or stored case that the fingerprint covers. */
export type CaseContent = Pick<CaseDraft, 'caseReference' | 'source'>;

function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The Case_Content_Fingerprint of a set of cases: 64 lower-case hexadecimal characters.
 * Independent of case order; repeated identical cases count separately.
 */
export async function caseContentFingerprint(
  cases: readonly CaseContent[],
  hasher: Hasher,
): Promise<string> {
  const entries = cases
    .map((item) => canonicalJson({ caseReference: item.caseReference, source: item.source }))
    .sort(codeUnitOrder);
  return hasher.sha256Hex(
    canonicalJson({ method: CASE_CONTENT_FINGERPRINT_METHOD, cases: entries }),
  );
}
