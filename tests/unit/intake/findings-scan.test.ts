// Forbidden-wording scan and privacy checks for the task 3.2 Finding and row-error
// texts (task 1.3 scanner). Requirements: INT-1.4, INT-1.8, INT-1.9, INT-2.7,
// INT-3.8, INT-6.11, INT-8.6.
//
// These texts are user-visible but live in src/core/intake/findings.ts, because
// src/core may not import src/ui/copy.ts.
import { describe, expect, it } from 'vitest';
import {
  MAP_ROW_PROBLEM_TEXT,
  NORMALIZATION_FAILED_TEXT,
  duplicateReferenceText,
} from '../../../src/core/intake/findings.ts';
import { formatFindings, scanCopy } from '../../support/forbidden-wording.ts';

describe('task 3.2 texts: forbidden-wording scan', () => {
  it('finds no forbidden wording in the fixed texts', () => {
    const findings = [...scanCopy(NORMALIZATION_FAILED_TEXT), ...scanCopy(MAP_ROW_PROBLEM_TEXT)];
    expect(findings, `Forbidden wording found:\n${formatFindings(findings)}`).toEqual([]);
  });

  it('finds no forbidden wording in the repeated-reference text, for one and several rows', () => {
    const findings = scanCopy({
      one: duplicateReferenceText([4]),
      two: duplicateReferenceText([4, 9]),
      three: duplicateReferenceText([4, 9, 12]),
    });
    expect(findings, `Forbidden wording found:\n${formatFindings(findings)}`).toEqual([]);
  });

  it('the repeated-reference text contains only row numbers as variable content', () => {
    expect(duplicateReferenceText([4])).toBe(
      'The same case reference also appears in row 4 of this file. Each row is kept as a separate record. Nothing was merged, changed, or removed.',
    );
    expect(duplicateReferenceText([4, 9, 12])).toContain('in rows 4, 9 and 12 of this file.');
  });
});
