// Forbidden-wording scan of every user-visible validation text: Finding messages,
// rule descriptions, and configuration labels (task 4.1; task 1.3 scanner).
// Requirements: INT-6.4, INT-6.5, INT-6.11, INT-6.14, INT-7.1, INT-7.2, INT-8.6.
import { describe, expect, it } from 'vitest';
import {
  CONTROLLED_FIELDS,
  DEFAULT_VALIDATION_CONFIG_FILE,
} from '../../../src/core/validation/index.ts';
import {
  VALIDATION_TEXT,
  afterReferenceText,
  controlledValueText,
  earlierDateText,
} from '../../../src/core/validation/messages.ts';
import { formatFindings, scanCopy } from '../../support/forbidden-wording.ts';

// Wording that INT-6.4, INT-6.5, and INT-6.11 forbid in validation texts, in addition to
// the shared scanner: regulatory obligations, mandatory fields, and right-or-wrong or
// clinical-conclusion judgments.
const VALIDATION_FORBIDDEN =
  /\b(?:mandatory|obligat\w*|required by|regulation\w*|non-?compliance|legally|valid regulatory case|incorrect|erroneous|wrong|diagnos\w*|reportable|reportability|expectedness|causes?d?)\b/gi;

function allTexts(): Record<string, string> {
  const file = DEFAULT_VALIDATION_CONFIG_FILE;
  const texts: Record<string, string> = {
    label: file.label,
    notice: file.notice,
    approvalStatus: file.approvalStatus,
  };
  for (const [key, text] of Object.entries(VALIDATION_TEXT)) texts[`message.${key}`] = text;
  for (const rule of file.rules) texts[`rule.${rule.id}`] = rule.description;
  for (const field of CONTROLLED_FIELDS) {
    texts[`cv.${field}`] = controlledValueText(file.controlledValues[field]);
  }
  for (const partial of [false, true]) {
    texts[`earlier.${partial}`] = earlierDateText(
      'event 1 onset date',
      '2026-02',
      'suspect product 1 start date',
      '2026-03-05',
      partial,
    );
    texts[`after.${partial}`] = afterReferenceText('receipt date', '2027', '2026-11-02', partial);
  }
  return texts;
}

describe('validation texts: forbidden-wording scan', () => {
  it('finds no forbidden wording in any validation text', () => {
    const findings = scanCopy(allTexts());
    expect(findings, `Forbidden wording found:\n${formatFindings(findings)}`).toEqual([]);
  });

  it('cites no regulation, calls no field mandatory, and judges no data right or wrong', () => {
    const problems = Object.entries(allTexts()).flatMap(([key, text]) =>
      [...text.matchAll(VALIDATION_FORBIDDEN)].map((m) => `${key}: "${m[0]}"`),
    );
    expect(problems).toEqual([]);
  });

  it('uses the neutral date-sequence wording of INT-6.11', () => {
    const texts = allTexts();
    for (const key of ['earlier.false', 'earlier.true', 'after.false', 'after.true']) {
      expect(texts[key]).toMatch(/^Date sequence differs from the expected order: /);
      expect(texts[key]).toContain('This describes the stated dates only.');
    }
  });

  it('negative control: the extra check reports forbidden validation wording', () => {
    const bad = 'Patient age is mandatory under regulation; the onset date is wrong.';
    expect([...bad.matchAll(VALIDATION_FORBIDDEN)].map((m) => m[0])).toEqual([
      'mandatory',
      'regulation',
      'wrong',
    ]);
    expect(scanCopy({ bad: 'This rule is validated and compliant.' }).length).toBe(2);
  });
});
