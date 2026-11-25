// Unit tests for duplicateReferenceWarnings (task 3.2; design 3, step 4).
// Requirements: INT-1.8 (and INT-2.6, INT-2.7 for messages). Every value is invented.
import { describe, expect, it } from 'vitest';
import { duplicateReferenceWarnings } from '../../../src/core/intake/duplicate-references.ts';
import { duplicateReferenceText } from '../../../src/core/intake/findings.ts';
import { mapRow } from '../../../src/core/intake/map-row.ts';
import { screenRow } from '../../../src/core/privacy/screen.ts';
import type { CaseDraft } from '../../../src/core/types.ts';
import { SYNTHETIC_ROW } from '../../support/case-file.ts';

function rowsFor(references: readonly string[], firstRow = 2) {
  return references.map((reference, index) => {
    const rowNumber = firstRow + index;
    const result = mapRow(screenRow({ ...SYNTHETIC_ROW, case_reference: reference }), rowNumber);
    if (result.kind !== 'case') throw new Error('Expected a case.');
    return { rowNumber, draft: result.draft };
  });
}

describe('duplicateReferenceWarnings', () => {
  it('records no Warning when every Case_Reference differs', () => {
    expect(duplicateReferenceWarnings(rowsFor(['SYN-0001', 'SYN-0002', 'SYN-0003']))).toEqual([]);
    expect(duplicateReferenceWarnings([])).toEqual([]);
  });

  it('records a Warning on each of two rows sharing a reference', () => {
    const findings = duplicateReferenceWarnings(rowsFor(['SYN-0001', 'SYN-0002', 'SYN-0001']));
    expect(findings).toEqual([
      {
        recordId: null,
        rowNumber: 2,
        caseReference: 'SYN-0001',
        ruleId: 'IMPORT-DUP-REFERENCE',
        severity: 'Warning',
        field: 'case_reference',
        message:
          'The same case reference also appears in row 4 of this file. Each row is kept as a separate record. Nothing was merged, changed, or removed.',
        source: 'Rule output',
      },
      {
        recordId: null,
        rowNumber: 4,
        caseReference: 'SYN-0001',
        ruleId: 'IMPORT-DUP-REFERENCE',
        severity: 'Warning',
        field: 'case_reference',
        message:
          'The same case reference also appears in row 2 of this file. Each row is kept as a separate record. Nothing was merged, changed, or removed.',
        source: 'Rule output',
      },
    ]);
  });

  it('records a Warning on every affected row for three or more repeats, in row order', () => {
    const findings = duplicateReferenceWarnings(
      rowsFor(['SYN-0007', 'SYN-0002', 'SYN-0007', 'SYN-0002', 'SYN-0007']),
    );
    expect(findings.map((f) => [f.rowNumber, f.caseReference, f.message])).toEqual([
      [2, 'SYN-0007', duplicateReferenceText([4, 6])],
      [3, 'SYN-0002', duplicateReferenceText([5])],
      [4, 'SYN-0007', duplicateReferenceText([2, 6])],
      [5, 'SYN-0002', duplicateReferenceText([3])],
      [6, 'SYN-0007', duplicateReferenceText([2, 4])],
    ]);
    expect(duplicateReferenceText([2, 4, 6])).toContain('rows 2, 4 and 6');
  });

  it('keeps every draft separate and unchanged', () => {
    const rows = rowsFor(['SYN-0001', 'SYN-0001']);
    const before = structuredClone(rows);
    duplicateReferenceWarnings(rows);
    expect(rows).toEqual(before);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.draft).not.toBe(rows[1]?.draft);
  });

  it('ignores surrounding spaces but not letter case', () => {
    const padded = duplicateReferenceWarnings(rowsFor(['SYN-0001', ' SYN-0001 ']));
    expect(padded.map((f) => f.rowNumber)).toEqual([2, 3]);
    expect(padded[1]?.caseReference).toBe(' SYN-0001 ');
    expect(duplicateReferenceWarnings(rowsFor(['SYN-0001', 'syn-0001']))).toEqual([]);
  });

  it('does not compare blank, explicitly unknown, or redacted references', () => {
    const rows = rowsFor(['', '  ', 'unknown', 'Unknown', 'Mrs Example', 'Mr Sample']);
    expect(rows[4]?.draft.caseReference.redacted).toBe(true);
    expect(rows[5]?.draft.caseReference.redacted).toBe(true);
    expect(duplicateReferenceWarnings(rows)).toEqual([]);
  });

  it('never includes a flagged reference value in a Warning', () => {
    const rows = [
      ...rowsFor(['Mrs Example', 'SYN-0009']),
      ...rowsFor(['Mrs Example', 'SYN-0009'], 4),
    ];
    const findings = duplicateReferenceWarnings(rows);
    expect(findings.map((f) => f.rowNumber)).toEqual([3, 5]);
    expect(JSON.stringify(findings)).not.toContain('Example');
    expect(JSON.stringify(findings)).not.toContain('REDACTED');
  });

  it('uses the row numbers it is given', () => {
    const rows = rowsFor(['SYN-0001', 'SYN-0001']).map((row, index) => ({
      ...row,
      rowNumber: [10, 40][index] ?? 0,
    }));
    expect(duplicateReferenceWarnings(rows).map((f) => [f.rowNumber, f.message])).toEqual([
      [10, duplicateReferenceText([40])],
      [40, duplicateReferenceText([10])],
    ]);
  });

  it('refuses row numbers that are not positive whole numbers', () => {
    const draft = rowsFor(['SYN-0001'])[0]?.draft as CaseDraft;
    expect(() => duplicateReferenceWarnings([{ rowNumber: 0, draft }])).toThrow(TypeError);
    expect(() => duplicateReferenceWarnings('rows' as never)).toThrow(TypeError);
  });
});
