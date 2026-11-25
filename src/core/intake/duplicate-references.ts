// duplicateReferenceWarnings: a Warning on each row whose Case_Reference repeats
// within one Case_File (task 3.2; design 3, step 4; INT-1.8).
//
// Pure and deterministic. The drafts are read and never changed, merged,
// removed, or judged: each row stays its own draft and later its own record.
//
// Comparison: the screened Case_Reference text after trimming surrounding white
// space; letter case is significant. Blank, explicit-unknown, and redacted
// references are not compared, because they do not state a reference ("[REDACTED]"
// in two rows does not mean the same reference). Messages contain only row
// numbers; the Finding shows the Case_Reference only when it was not redacted.
import type { CaseDraft, FindingDraft, SourceValue } from '../types.ts';
import {
  IMPORT_DUP_REFERENCE_RULE_ID,
  INTAKE_FINDING_SEVERITY,
  duplicateReferenceText,
  findingCaseReference,
} from './findings.ts';

function comparisonKey(reference: SourceValue): string | null {
  if (reference.blank || reference.explicitUnknown || reference.redacted) return null;
  return reference.text.trim();
}

export function duplicateReferenceWarnings(
  rows: { rowNumber: number; draft: CaseDraft }[],
): FindingDraft[] {
  if (!Array.isArray(rows)) {
    throw new TypeError('duplicateReferenceWarnings requires a list of rows.');
  }
  for (const row of rows) {
    if (!Number.isSafeInteger(row.rowNumber) || row.rowNumber < 1) {
      throw new TypeError('duplicateReferenceWarnings requires positive whole-number row numbers.');
    }
  }
  const indexesByKey = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const key = comparisonKey(row.draft.caseReference);
    if (key === null) return;
    const indexes = indexesByKey.get(key);
    if (indexes === undefined) indexesByKey.set(key, [index]);
    else indexes.push(index);
  });
  const findings: FindingDraft[] = [];
  rows.forEach((row, index) => {
    const key = comparisonKey(row.draft.caseReference);
    if (key === null) return;
    const indexes = indexesByKey.get(key) ?? [];
    if (indexes.length < 2) return;
    const others = indexes
      .filter((other) => other !== index)
      .map((other) => rows[other]?.rowNumber ?? 0);
    findings.push({
      recordId: null,
      rowNumber: row.rowNumber,
      caseReference: findingCaseReference(row.draft.caseReference),
      ruleId: IMPORT_DUP_REFERENCE_RULE_ID,
      severity: INTAKE_FINDING_SEVERITY[IMPORT_DUP_REFERENCE_RULE_ID] ?? 'Warning',
      field: 'case_reference',
      message: duplicateReferenceText(others),
      source: 'Rule output',
    });
  });
  return findings;
}
