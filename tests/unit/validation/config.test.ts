// Unit tests for the validation configuration, the Severity_Configuration
// identifier, and canonical JSON (task 4.1; design 4 and 14, rows S13 to S16;
// INT-6.3, INT-6.5, INT-6.13, INT-6.14). Every value is invented.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import rawConfig from '../../../src/config/validation-config.json';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import { INTAKE_FINDING_SEVERITY } from '../../../src/core/intake/findings.ts';
import { EXPLICIT_UNKNOWN_VALUES } from '../../../src/core/intake/map-row.ts';
import type { Hasher, Severity } from '../../../src/core/types.ts';
import {
  ALL_RULE_IDS,
  DEFAULT_VALIDATION_CONFIG_FILE,
  checkValidationConfigFile,
  createValidationConfig,
  isSeverityConfigurationId,
  severityConfigurationId,
  severityConfigurationOf,
} from '../../../src/core/validation/index.ts';
import { createRecordingHasher } from '../../support/fakes.ts';

const LABEL = 'Unvalidated demonstration default; not a regulatory or clinical standard';
const APPROVAL =
  'Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification';

// Design 14, row S13, written out independently of the configuration file.
const S13: Record<string, Severity> = {
  'MIP-PATIENT-AGE': 'Error',
  'MIP-PATIENT-SEX': 'Error',
  'MIP-REPORTER-QUALIFICATION': 'Error',
  'MIP-REPORTER-COUNTRY': 'Error',
  'BLANK-DOSE': 'Warning',
  'BLANK-ONSET': 'Warning',
  'BLANK-OUTCOME': 'Warning',
  'BLANK-NARRATIVE': 'Warning',
  'BLANK-CONCOMITANT': 'Information',
  'BLANK-LAB': 'Information',
  'UNKNOWN-STATED': 'Information',
  'DATE-PARTIAL': 'Information',
  'DATE-FORMAT': 'Error',
  'DATE-SEQ-ONSET-BEFORE-START': 'Warning',
  'DATE-SEQ-STOP-BEFORE-START': 'Warning',
  'DATE-SEQ-AFTER-REFERENCE': 'Warning',
  'DATE-SEQ-RECEIPT-BEFORE-ONSET': 'Information',
  'CV-REPORT-TYPE': 'Error',
  'CV-SERIOUSNESS': 'Error',
  'CV-PATIENT-AGE-UNIT': 'Error',
  'CV-PATIENT-SEX': 'Error',
  'CV-REPORTER-QUALIFICATION': 'Error',
  'CV-REPORTER-COUNTRY': 'Error',
  'CV-OUTCOME': 'Error',
  'IMPORT-DUP-REFERENCE': 'Warning',
  'PRIVACY-WEAK-REDACTED': 'Warning',
  'NORMALIZATION-FAILED': 'Warning',
};

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Independent canonical form for a flat record of strings. */
function flatCanonical(record: Record<string, string>): string {
  const sorted = Object.keys(record)
    .sort()
    .map((key) => [key, record[key]]);
  return JSON.stringify(Object.fromEntries(sorted));
}

function mutated(change: (copy: Record<string, unknown>) => void): unknown {
  const copy = structuredClone(rawConfig) as unknown as Record<string, unknown>;
  change(copy);
  return copy;
}

function problemsOf(input: unknown): string[] {
  const result = checkValidationConfigFile(input);
  if (result.ok) throw new Error('Expected the configuration to be refused.');
  return result.problems;
}

describe('bundled validation configuration (design 14, S13 to S16)', () => {
  it('passes the configuration check', () => {
    expect(checkValidationConfigFile(rawConfig).ok).toBe(true);
  });

  it('labels every value as an unvalidated demonstration default', () => {
    expect(DEFAULT_VALIDATION_CONFIG_FILE.notice).toContain(LABEL);
    expect(DEFAULT_VALIDATION_CONFIG_FILE.approvalStatus).toBe(APPROVAL);
    expect(DEFAULT_VALIDATION_CONFIG_FILE.label).toContain('(unvalidated)');
  });

  it('has exactly the rule catalogue of design 4, with the default severities of S13', () => {
    expect(DEFAULT_VALIDATION_CONFIG_FILE.rules.map((rule) => rule.id)).toEqual(Object.keys(S13));
    expect(ALL_RULE_IDS).toEqual(Object.keys(S13));
    expect(severityConfigurationOf(DEFAULT_VALIDATION_CONFIG_FILE)).toEqual(S13);
    for (const rule of DEFAULT_VALIDATION_CONFIG_FILE.rules) {
      expect(rule.description.trim()).not.toBe('');
    }
  });

  it('has the Minimum_Information_Profile of S14', () => {
    expect(DEFAULT_VALIDATION_CONFIG_FILE.minimumInformationProfile).toEqual([
      'patient_age',
      'patient_sex',
      'reporter_qualification',
      'reporter_country',
    ]);
  });

  it('has the invented controlled-value lists of design 3 (S15)', () => {
    expect(DEFAULT_VALIDATION_CONFIG_FILE.controlledValues).toEqual({
      report_type: ['spontaneous', 'study', 'literature', 'other'],
      seriousness: ['serious', 'non-serious'],
      patient_age_unit: ['years', 'months', 'weeks', 'days'],
      patient_sex: ['female', 'male'],
      reporter_qualification: ['physician', 'pharmacist', 'other health professional', 'consumer'],
      reporter_country: ['XA', 'XB', 'XC', 'XD', 'ZZ'],
      outcome: ['recovered', 'recovering', 'not recovered', 'recovered with sequelae', 'fatal'],
    });
  });

  it('has the Explicit_Unknown_Values of S16, identical to those used at intake', () => {
    expect(DEFAULT_VALIDATION_CONFIG_FILE.explicitUnknownValues).toEqual([
      'unknown',
      'not reported',
      'not known',
    ]);
    expect(DEFAULT_VALIDATION_CONFIG_FILE.explicitUnknownValues).toEqual(EXPLICIT_UNKNOWN_VALUES);
  });

  it('agrees with the severities used by the import-time Findings of task 3.2', () => {
    for (const [ruleId, severity] of Object.entries(INTAKE_FINDING_SEVERITY)) {
      expect(S13[ruleId]).toBe(severity);
    }
  });

  it('is frozen and is a copy of the parsed file', () => {
    expect(Object.isFrozen(DEFAULT_VALIDATION_CONFIG_FILE)).toBe(true);
    expect(Object.isFrozen(DEFAULT_VALIDATION_CONFIG_FILE.rules)).toBe(true);
    expect(Object.isFrozen(DEFAULT_VALIDATION_CONFIG_FILE.controlledValues.outcome)).toBe(true);
    expect(DEFAULT_VALIDATION_CONFIG_FILE.rules).not.toBe(rawConfig.rules);
  });
});

describe('checkValidationConfigFile refusals', () => {
  const PLANTED = 'demo.person@example.invalid';

  it('refuses a value that is not an object', () => {
    expect(problemsOf(null)).toHaveLength(1);
    expect(problemsOf([])).toHaveLength(1);
    expect(problemsOf('text')).toHaveLength(1);
  });

  it('refuses an unknown setting without repeating its name', () => {
    const problems = problemsOf(mutated((c) => (c[PLANTED] = 1)));
    expect(problems).toEqual(['validation configuration: a setting that is not known is present.']);
    expect(problems.join(' ')).not.toContain(PLANTED);
  });

  it('refuses keys that would suppress, exclude, or hide Findings', () => {
    for (const key of ['exclude', 'suppress', 'hide']) {
      expect(problemsOf(mutated((c) => (c[key] = true)))).toHaveLength(1);
    }
  });

  it('refuses a missing setting and names it', () => {
    expect(problemsOf(mutated((c) => delete c.minimumInformationProfile))).toContain(
      'validation configuration: the setting "minimumInformationProfile" is missing.',
    );
  });

  it('refuses another schema version and empty label texts', () => {
    expect(problemsOf(mutated((c) => (c.schemaVersion = 2)))).toEqual([
      'schemaVersion: must be 1.',
    ]);
    expect(problemsOf(mutated((c) => (c.notice = '  ')))).toEqual([
      'notice: must be non-empty text.',
    ]);
  });

  it('refuses an unknown, duplicated, or missing rule', () => {
    const rulesOf = (c: Record<string, unknown>) => c.rules as Record<string, unknown>[];
    const unknown = problemsOf(
      mutated((c) => rulesOf(c).push({ id: PLANTED, description: 'x', severity: 'Error' })),
    );
    expect(unknown).toEqual(['rules entry 28: the rule identifier is not a known rule.']);
    const duplicated = problemsOf(mutated((c) => rulesOf(c).push({ ...rulesOf(c)[0] })));
    expect(duplicated).toEqual([
      'rules entry 28: the rule MIP-PATIENT-AGE is listed more than once.',
    ]);
    const missing = problemsOf(mutated((c) => rulesOf(c).splice(12, 1)));
    expect(missing).toEqual(['rules: the rule DATE-FORMAT is missing.']);
  });

  it('refuses a severity other than Error, Warning, or Information', () => {
    for (const severity of ['error', 'Critical', '', null, 3]) {
      const problems = problemsOf(
        mutated((c) => ((c.rules as Record<string, unknown>[])[0]!.severity = severity)),
      );
      expect(problems).toEqual([
        'rules entry 1: the rule MIP-PATIENT-AGE must have severity Error, Warning, or Information.',
      ]);
    }
  });

  it('refuses a rule without a description or with an extra setting', () => {
    expect(
      problemsOf(mutated((c) => ((c.rules as Record<string, unknown>[])[4]!.description = ''))),
    ).toEqual(['rules entry 5: the rule BLANK-DOSE has no description.']);
    expect(
      problemsOf(mutated((c) => ((c.rules as Record<string, unknown>[])[4]!.suppress = true))),
    ).toEqual(['rules entry 5: a setting that is not known is present.']);
  });

  it('refuses a Minimum_Information_Profile field that is not a patient or reporter field with a rule', () => {
    const notAllowed = problemsOf(
      mutated((c) => (c.minimumInformationProfile as string[]).push('narrative')),
    );
    expect(notAllowed).toEqual([
      'minimumInformationProfile: every entry must be one of patient_age, patient_sex, reporter_qualification, reporter_country.',
    ]);
    const twice = problemsOf(
      mutated((c) => (c.minimumInformationProfile as string[]).push('patient_age')),
    );
    expect(twice).toEqual([
      'minimumInformationProfile: the field patient_age is listed more than once.',
    ]);
  });

  it('accepts a smaller Minimum_Information_Profile', () => {
    const result = checkValidationConfigFile(
      mutated((c) => (c.minimumInformationProfile = ['patient_sex'])),
    );
    expect(result.ok && result.file.minimumInformationProfile).toEqual(['patient_sex']);
  });

  it('refuses empty, padded, or repeated controlled values, and missing or unknown lists', () => {
    const lists = (c: Record<string, unknown>) => c.controlledValues as Record<string, unknown>;
    expect(problemsOf(mutated((c) => (lists(c).outcome = [])))).toEqual([
      'controlledValues.outcome: must be a list with at least one value.',
    ]);
    expect(problemsOf(mutated((c) => (lists(c).patient_sex = ['female', ' male'])))).toEqual([
      'controlledValues.patient_sex: every value must be text without surrounding spaces.',
    ]);
    expect(problemsOf(mutated((c) => (lists(c).patient_sex = ['female', 'Female'])))).toEqual([
      'controlledValues.patient_sex: a value is listed more than once.',
    ]);
    expect(problemsOf(mutated((c) => delete lists(c).seriousness))).toEqual([
      'controlledValues: the setting "seriousness" is missing.',
    ]);
    expect(problemsOf(mutated((c) => (lists(c).route = ['oral'])))).toEqual([
      'controlledValues: a setting that is not known is present.',
    ]);
  });

  it('refuses Explicit_Unknown_Values that differ from those used at intake', () => {
    expect(problemsOf(mutated((c) => (c.explicitUnknownValues = ['unknown'])))).toEqual([
      'explicitUnknownValues: must be exactly the values used at intake: unknown, not reported, not known.',
    ]);
  });

  it('lists every problem of a configuration with several problems', () => {
    const problems = problemsOf(
      mutated((c) => {
        c.schemaVersion = 0;
        c.label = '';
        c.explicitUnknownValues = [];
      }),
    );
    expect(problems).toHaveLength(3);
  });

  it('returns a copy that later changes to the input do not affect', () => {
    const input = mutated(() => undefined) as { rules: { severity: string }[] };
    const result = checkValidationConfigFile(input);
    if (!result.ok) throw new Error('Expected the configuration to pass.');
    input.rules[0]!.severity = 'Information';
    expect(result.file.rules[0]?.severity).toBe('Error');
  });
});

describe('Severity_Configuration identifier', () => {
  it('is sev_ plus the first 16 hex characters of SHA-256 of the canonical JSON', async () => {
    const hasher = createRecordingHasher();
    const id = await severityConfigurationId(S13, hasher);
    expect(id).toBe(`sev_${sha256(flatCanonical(S13)).slice(0, 16)}`);
    expect(isSeverityConfigurationId(id)).toBe(true);
    expect(hasher.inputs).toEqual([flatCanonical(S13)]);
  });

  it('does not depend on the order of the rules', async () => {
    const reversed = Object.fromEntries(Object.entries(S13).reverse()) as Record<string, Severity>;
    const hasher = createRecordingHasher();
    expect(await severityConfigurationId(reversed, hasher)).toBe(
      await severityConfigurationId(S13, hasher),
    );
  });

  it('changes when any one severity changes', async () => {
    const hasher = createRecordingHasher();
    const base = await severityConfigurationId(S13, hasher);
    const ids = new Set<string>([base]);
    for (const ruleId of Object.keys(S13)) {
      const changed = { ...S13, [ruleId]: S13[ruleId] === 'Error' ? 'Warning' : 'Error' };
      ids.add(await severityConfigurationId(changed as Record<string, Severity>, hasher));
    }
    expect(ids.size).toBe(Object.keys(S13).length + 1);
  });

  it('refuses a Hasher result that is not a SHA-256 hexadecimal digest', async () => {
    const bad: Hasher = { sha256Hex: () => Promise.resolve('ABC') };
    await expect(severityConfigurationId(S13, bad)).rejects.toThrow(
      'The Hasher did not return a lower-case SHA-256 hexadecimal digest.',
    );
  });

  it('createValidationConfig returns the identifier, the severities, and the profile', async () => {
    const cfg = await createValidationConfig(
      DEFAULT_VALIDATION_CONFIG_FILE,
      createRecordingHasher(),
    );
    expect(cfg).toEqual({
      severityConfigurationId: `sev_${sha256(flatCanonical(S13)).slice(0, 16)}`,
      severities: S13,
      minimumInformationProfile: [
        'patient_age',
        'patient_sex',
        'reporter_qualification',
        'reporter_country',
      ],
    });
    expect(Object.isFrozen(cfg.severities)).toBe(true);
  });

  it('identifier format check accepts only sev_ plus 16 lower-case hex characters', () => {
    expect(isSeverityConfigurationId('sev_0123456789abcdef')).toBe(true);
    for (const bad of ['sev_0123456789ABCDEF', 'sev_0123', 'cfg_0123456789abcdef', 7, null]) {
      expect(isSeverityConfigurationId(bad)).toBe(false);
    }
  });
});

describe('canonicalJson', () => {
  it('sorts keys at every level, keeps array order, and writes no whitespace', () => {
    expect(canonicalJson({ b: [3, 1, { z: 1, a: null }], a: 'x y', c: true })).toBe(
      '{"a":"x y","b":[3,1,{"a":null,"z":1}],"c":true}',
    );
  });

  it('orders keys by UTF-16 code units, not by locale', () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3, '\u00e9': 4 })).toBe('{"B":2,"a":3,"b":1,"\u00e9":4}');
  });

  it('refuses values that are not plain JSON, without including the value', () => {
    for (const bad of [
      Number.NaN,
      Infinity,
      undefined,
      () => 1,
      new Date(0),
      1n,
      { a: undefined },
    ]) {
      expect(() => canonicalJson(bad)).toThrow(TypeError);
    }
    let message = '';
    try {
      canonicalJson({ [PLANTED_KEY]: Number.NaN });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe('canonicalJson: the number at $.<key> is not finite.');
    expect(message).not.toContain(PLANTED_KEY);
  });
});

const PLANTED_KEY = 'MrsExample';
