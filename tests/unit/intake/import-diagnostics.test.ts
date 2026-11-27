// Unit tests for the fixed import diagnostics and Import_Report texts (task 9.1;
// scientific-lead decision 1, option B). Requirements: INT-1.3, INT-1.4, INT-2.2, INT-2.6,
// INT-2.7, INT-6.14. Every value is invented.
import { describe, expect, it } from 'vitest';
import rawConfig from '../../../src/config/validation-config.json';
import { DEFAULT_INTAKE_LIMITS } from '../../../src/core/intake/columns.ts';
import {
  IMPORT_DIAGNOSTIC_RULE_IDS,
  IMPORT_DIAGNOSTIC_SEVERITY,
  PRIVACY_MASK,
  PRIVACY_STRONG_REJECTED_RULE_ID,
  PRIVACY_WEAK_REDACTED_RULE_ID,
  ROW_UNPARSEABLE_RULE_ID,
  rowUnparseableFinding,
  strongRejectionFindings,
  structuralRejectionText,
  weakRedactionFindings,
} from '../../../src/core/intake/import-diagnostics.ts';
import { STRUCTURAL_REASONS } from '../../../src/core/intake/parse.ts';
import { screenRow } from '../../../src/core/privacy/screen.ts';
import type { PrivacyCategory } from '../../../src/core/privacy/screen.ts';
import {
  ALL_RULE_IDS,
  DEFAULT_VALIDATION_CONFIG_FILE,
  IMPORT_RULE_IDS,
  RULE_IDS,
  checkValidationConfigFile,
  createValidationConfig,
  severityConfigurationOf,
} from '../../../src/core/validation/config.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { formatFindings, scanCopy } from '../../support/forbidden-wording.ts';
import { sourceValue } from '../../support/storage.ts';
// The Severity_Configuration identifier of the bundled configuration at the Task 8.3
// baseline, computed independently (Node SHA-256 over the sorted-key JSON of the 27 rules).
const BASELINE_SEVERITY_CONFIGURATION_ID = 'sev_649c7173964361d6';
const CATEGORIES: readonly PrivacyCategory[] = [
  'email-like',
  'telephone-like',
  'national-id-like',
  'street-address-like',
  'labelled-identifier',
  'personal-name-like',
];
describe('fixed import-diagnostic rules (decision 1, option B)', () => {
  it('defines exactly two identifiers, each with the fixed severity Error', () => {
    expect([...IMPORT_DIAGNOSTIC_RULE_IDS]).toEqual(['PRIVACY-STRONG-REJECTED', 'ROW-UNPARSEABLE']);
    expect(PRIVACY_STRONG_REJECTED_RULE_ID).toBe('PRIVACY-STRONG-REJECTED');
    expect(ROW_UNPARSEABLE_RULE_ID).toBe('ROW-UNPARSEABLE');
    expect({ ...IMPORT_DIAGNOSTIC_SEVERITY }).toEqual({
      'PRIVACY-STRONG-REJECTED': 'Error',
      'ROW-UNPARSEABLE': 'Error',
    });
    expect(Object.isFrozen(IMPORT_DIAGNOSTIC_SEVERITY)).toBe(true);
    expect(Object.isFrozen(IMPORT_DIAGNOSTIC_RULE_IDS)).toBe(true);
  });
  it('are outside the validation catalogue and the Severity_Configuration', () => {
    const severities = severityConfigurationOf(DEFAULT_VALIDATION_CONFIG_FILE);
    for (const id of IMPORT_DIAGNOSTIC_RULE_IDS) {
      expect(ALL_RULE_IDS).not.toContain(id);
      expect(IMPORT_RULE_IDS).not.toContain(id);
      expect(Object.hasOwn(severities, id)).toBe(false);
      expect(rawConfig.rules.map((rule) => rule.id)).not.toContain(id);
    }
    expect(PRIVACY_WEAK_REDACTED_RULE_ID).toBe(RULE_IDS.privacyWeakRedacted);
  });
  it('cannot be configured: checkValidationConfigFile refuses either identifier as unknown', () => {
    for (const id of IMPORT_DIAGNOSTIC_RULE_IDS) {
      const withRule = {
        ...rawConfig,
        rules: [
          ...rawConfig.rules,
          { id, description: 'Invented test rule.', severity: 'Warning' },
        ],
      };
      const checked = checkValidationConfigFile(withRule);
      expect(checked.ok).toBe(false);
      if (!checked.ok) {
        expect(checked.problems).toContain(
          `rules entry ${rawConfig.rules.length + 1}: the rule identifier is not a known rule.`,
        );
      }
    }
  });
  it('leave the 27-rule catalogue and the Severity_Configuration identifier unchanged', async () => {
    expect(rawConfig.rules).toHaveLength(27);
    expect(ALL_RULE_IDS).toHaveLength(27);
    expect(DEFAULT_VALIDATION_CONFIG_FILE.rules.map((rule) => rule.id)).toEqual(ALL_RULE_IDS);
    const config = await createValidationConfig(
      DEFAULT_VALIDATION_CONFIG_FILE,
      createRecordingHasher(),
    );
    expect(config.severityConfigurationId).toBe(BASELINE_SEVERITY_CONFIGURATION_ID);
    expect(Object.keys(config.severities)).toHaveLength(27);
  });
});
describe('privacy and row diagnostics findings', () => {
  it('a strong rejection gives one finding per field and category, row number only', () => {
    const screened = screenRow({
      case_reference: 'SYN-0001',
      narrative: 'contact demo.person@example.invalid',
      reporter_qualification: 'Mrs Example',
      event_1_term: 'Rash reported by 000-00-0000',
    });
    expect(screened.status).toBe('rejected');
    const findings = strongRejectionFindings(7, [...screened.matches, ...screened.matches]);
    expect(findings.map((f) => [f.field, f.message.match(/category ([a-z-]+)/)?.[1]])).toEqual([
      ['narrative', 'email-like'],
      ['reporter_qualification', 'personal-name-like'],
      ['event_1_term', 'telephone-like'],
      ['event_1_term', 'national-id-like'],
    ]);
    for (const finding of findings) {
      expect(finding).toMatchObject({
        recordId: null,
        rowNumber: 7,
        caseReference: null,
        ruleId: 'PRIVACY-STRONG-REJECTED',
        severity: 'Error',
        source: 'Rule output',
      });
      expect(finding.message).toContain(PRIVACY_MASK);
      expect(Object.keys(finding).sort()).toEqual([
        'caseReference',
        'field',
        'message',
        'recordId',
        'rowNumber',
        'ruleId',
        'severity',
        'source',
      ]);
      for (const planted of [
        'demo.person',
        'example.invalid',
        'Mrs Example',
        '000-00-0000',
        'SYN-0001',
      ]) {
        expect(JSON.stringify(finding)).not.toContain(planted);
      }
    }
  });
  it('a weak redaction gives a Warning per redacted field with the configured severity', () => {
    const screened = screenRow({
      narrative: 'Seen at the clinic by Reviewer Alpha',
      outcome: 'recovered',
    });
    expect(screened.status).toBe('accepted');
    const findings = weakRedactionFindings(3, sourceValue('SYN-0003'), screened.matches, 'Warning');
    expect(findings).toEqual([
      {
        recordId: null,
        rowNumber: 3,
        caseReference: 'SYN-0003',
        ruleId: 'PRIVACY-WEAK-REDACTED',
        severity: 'Warning',
        field: 'narrative',
        message:
          'A value in this field matched a weak privacy pattern (category personal-name-like): ••••. The value was stored as [REDACTED]; the other values of the case were kept. Pattern screening is heuristic.',
        source: 'Rule output',
      },
    ]);
    const redactedReference = {
      text: '[REDACTED]',
      blank: false,
      explicitUnknown: false,
      redacted: true,
    };
    expect(weakRedactionFindings(3, redactedReference, screened.matches, 'Information')).toEqual([
      expect.objectContaining({ caseReference: null, severity: 'Information' }),
    ]);
  });
  it('a row error gives ROW-UNPARSEABLE with only its row number and fixed reason', () => {
    expect(rowUnparseableFinding({ rowNumber: 9, reason: 'The row is empty.' })).toEqual({
      recordId: null,
      rowNumber: 9,
      caseReference: null,
      ruleId: 'ROW-UNPARSEABLE',
      severity: 'Error',
      field: 'row',
      message: 'The row is empty.',
      source: 'Rule output',
    });
  });
});
describe('import texts: wording and content', () => {
  it('has a plain-language text for every StructuralReason, naming the configured limits', () => {
    const texts = Object.fromEntries(
      STRUCTURAL_REASONS.map((reason) => [
        reason,
        structuralRejectionText(reason, DEFAULT_INTAKE_LIMITS),
      ]),
    );
    expect(Object.keys(texts)).toHaveLength(8);
    for (const text of Object.values(texts))
      expect(text).toMatch(/No case from this file was stored\.$/);
    expect(texts['too-large']).toContain('2 MB');
    expect(texts['too-many-rows']).toContain('500 data rows');
    const findings = scanCopy(texts);
    expect(findings, formatFindings(findings)).toEqual([]);
  });
  it('privacy texts contain the mask and pass the forbidden-wording scan', () => {
    const texts: Record<string, string> = {};
    for (const category of CATEGORIES) {
      const [strong] = strongRejectionFindings(2, [
        { field: 'narrative', category, strength: 'strong' },
      ]);
      const [weak] = weakRedactionFindings(
        2,
        sourceValue('SYN-0001'),
        [{ field: 'narrative', category, strength: 'weak' }],
        'Warning',
      );
      texts[`strong.${category}`] = strong?.message ?? '';
      texts[`weak.${category}`] = weak?.message ?? '';
    }
    for (const text of Object.values(texts)) expect(text).toContain('••••');
    const findings = scanCopy(texts);
    expect(findings, formatFindings(findings)).toEqual([]);
  });
});
