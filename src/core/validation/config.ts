// Validation configuration: rule catalogue, Severity_Configuration,
// Minimum_Information_Profile, and invented controlled-value lists (task 4.1;
// design 4 and 14, rows S13 to S16; INT-6.3 to INT-6.6, INT-6.14).
//
// The values live in src/config/validation-config.json. Every one of them is an
// unvalidated demonstration default for scientific-lead review, not a regulatory
// or clinical standard.
//
// The bundled file is checked once when this module loads. A file that breaks a
// check stops the application with every problem listed, rather than validating
// cases with a configuration that is not understood. Problem messages name only
// setting names and rule identifiers known to this code, never a value from the
// file.
//
// The Severity_Configuration identifier is `sev_` plus the first 16 hexadecimal
// characters of the SHA-256 hash of the canonical JSON of the Severity_Configuration
// (rule id -> severity; keys sorted, no whitespace). The hash is computed through
// the injected Hasher, so this module uses no browser API.

import rawConfig from '../../config/validation-config.json';
import { canonicalJson } from '../canonical-json.ts';
import { EXPLICIT_UNKNOWN_VALUES } from '../intake/map-row.ts';
import type { Hasher, Severity, SeverityConfigurationId, ValidationConfig } from '../types.ts';

export const SEVERITIES: readonly Severity[] = Object.freeze(['Error', 'Warning', 'Information']);

/** Turns a documented column name into the rule-identifier form: patient_age -> PATIENT-AGE. */
function ruleSuffix(field: string): string {
  return field.toUpperCase().replaceAll('_', '-');
}

/** Fields that may be in the Minimum_Information_Profile, with their rule identifiers. */
export const MIP_FIELDS = Object.freeze([
  'patient_age',
  'patient_sex',
  'reporter_qualification',
  'reporter_country',
] as const);
export type MipField = (typeof MIP_FIELDS)[number];

/** Fields with an invented controlled-value list (design 3), in documented column order. */
export const CONTROLLED_FIELDS = Object.freeze([
  'report_type',
  'seriousness',
  'patient_age_unit',
  'patient_sex',
  'reporter_qualification',
  'reporter_country',
  'outcome',
] as const);
export type ControlledField = (typeof CONTROLLED_FIELDS)[number];

export function mipRuleId(field: MipField): string {
  return `MIP-${ruleSuffix(field)}`;
}

export function controlledValueRuleId(field: ControlledField): string {
  return `CV-${ruleSuffix(field)}`;
}

export const RULE_IDS = Object.freeze({
  blankDose: 'BLANK-DOSE',
  blankOnset: 'BLANK-ONSET',
  blankOutcome: 'BLANK-OUTCOME',
  blankNarrative: 'BLANK-NARRATIVE',
  blankConcomitant: 'BLANK-CONCOMITANT',
  blankLab: 'BLANK-LAB',
  unknownStated: 'UNKNOWN-STATED',
  datePartial: 'DATE-PARTIAL',
  dateFormat: 'DATE-FORMAT',
  onsetBeforeStart: 'DATE-SEQ-ONSET-BEFORE-START',
  stopBeforeStart: 'DATE-SEQ-STOP-BEFORE-START',
  afterReference: 'DATE-SEQ-AFTER-REFERENCE',
  receiptBeforeOnset: 'DATE-SEQ-RECEIPT-BEFORE-ONSET',
  importDuplicateReference: 'IMPORT-DUP-REFERENCE',
  privacyWeakRedacted: 'PRIVACY-WEAK-REDACTED',
  normalizationFailed: 'NORMALIZATION-FAILED',
} as const);

/** Rules applied by validateCase, in catalogue order. */
export const CASE_RULE_IDS: readonly string[] = Object.freeze([
  ...MIP_FIELDS.map(mipRuleId),
  RULE_IDS.blankDose,
  RULE_IDS.blankOnset,
  RULE_IDS.blankOutcome,
  RULE_IDS.blankNarrative,
  RULE_IDS.blankConcomitant,
  RULE_IDS.blankLab,
  RULE_IDS.unknownStated,
  RULE_IDS.datePartial,
  RULE_IDS.dateFormat,
  RULE_IDS.onsetBeforeStart,
  RULE_IDS.stopBeforeStart,
  RULE_IDS.afterReference,
  RULE_IDS.receiptBeforeOnset,
  ...CONTROLLED_FIELDS.map(controlledValueRuleId),
]);

/** Rules recorded at import time by the intake and privacy steps, not by validateCase. */
export const IMPORT_RULE_IDS: readonly string[] = Object.freeze([
  RULE_IDS.importDuplicateReference,
  RULE_IDS.privacyWeakRedacted,
  RULE_IDS.normalizationFailed,
]);

/** Every rule in the catalogue, in catalogue order (design 4). */
export const ALL_RULE_IDS: readonly string[] = Object.freeze([
  ...CASE_RULE_IDS,
  ...IMPORT_RULE_IDS,
]);

export interface ValidationRuleEntry {
  readonly id: string;
  readonly description: string;
  readonly severity: Severity;
}

export interface ValidationConfigFile {
  readonly schemaVersion: 1;
  readonly label: string;
  readonly notice: string;
  readonly approvalStatus: string;
  readonly rules: readonly ValidationRuleEntry[];
  readonly minimumInformationProfile: readonly MipField[];
  readonly controlledValues: Readonly<Record<ControlledField, readonly string[]>>;
  readonly explicitUnknownValues: readonly string[];
}

export type ValidationConfigCheck =
  { ok: true; file: ValidationConfigFile } | { ok: false; problems: string[] };

const TOP_LEVEL_KEYS = [
  'schemaVersion',
  'label',
  'notice',
  'approvalStatus',
  'rules',
  'minimumInformationProfile',
  'controlledValues',
  'explicitUnknownValues',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSeverity(value: unknown): value is Severity {
  return typeof value === 'string' && (SEVERITIES as readonly string[]).includes(value);
}

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function checkKeys(
  record: Record<string, unknown>,
  expected: readonly string[],
  where: string,
  problems: string[],
): void {
  for (const key of expected) {
    if (!Object.hasOwn(record, key)) problems.push(`${where}: the setting "${key}" is missing.`);
  }
  if (Object.keys(record).some((key) => !expected.includes(key))) {
    problems.push(`${where}: a setting that is not known is present.`);
  }
}

function checkRules(input: unknown, problems: string[]): ValidationRuleEntry[] {
  if (!Array.isArray(input)) {
    problems.push('rules: must be a list.');
    return [];
  }
  const rules: ValidationRuleEntry[] = [];
  const seen = new Set<string>();
  input.forEach((entry: unknown, index) => {
    const where = `rules entry ${index + 1}`;
    if (!isRecord(entry)) {
      problems.push(`${where}: must be an object with id, description, and severity.`);
      return;
    }
    checkKeys(entry, ['id', 'description', 'severity'], where, problems);
    const { id, description, severity } = entry;
    if (typeof id !== 'string' || !ALL_RULE_IDS.includes(id)) {
      problems.push(`${where}: the rule identifier is not a known rule.`);
      return;
    }
    if (seen.has(id)) problems.push(`${where}: the rule ${id} is listed more than once.`);
    seen.add(id);
    if (!isNonEmptyText(description)) problems.push(`${where}: the rule ${id} has no description.`);
    if (!isSeverity(severity)) {
      problems.push(`${where}: the rule ${id} must have severity Error, Warning, or Information.`);
      return;
    }
    if (isNonEmptyText(description)) rules.push({ id, description, severity });
  });
  for (const id of ALL_RULE_IDS) {
    if (!seen.has(id)) problems.push(`rules: the rule ${id} is missing.`);
  }
  return rules;
}

function checkProfile(input: unknown, problems: string[]): MipField[] {
  if (!Array.isArray(input)) {
    problems.push('minimumInformationProfile: must be a list of field names.');
    return [];
  }
  const fields: MipField[] = [];
  for (const field of input as unknown[]) {
    if (typeof field !== 'string' || !(MIP_FIELDS as readonly string[]).includes(field)) {
      problems.push(
        `minimumInformationProfile: every entry must be one of ${MIP_FIELDS.join(', ')}.`,
      );
    } else if (fields.includes(field as MipField)) {
      problems.push(`minimumInformationProfile: the field ${field} is listed more than once.`);
    } else {
      fields.push(field as MipField);
    }
  }
  return fields;
}

function checkControlledValues(
  input: unknown,
  problems: string[],
): Record<ControlledField, readonly string[]> {
  const lists = {} as Record<ControlledField, readonly string[]>;
  if (!isRecord(input)) {
    problems.push('controlledValues: must be an object with one list per field.');
    return lists;
  }
  checkKeys(input, CONTROLLED_FIELDS, 'controlledValues', problems);
  for (const field of CONTROLLED_FIELDS) {
    const list = input[field];
    if (!Array.isArray(list) || list.length === 0) {
      if (Object.hasOwn(input, field)) {
        problems.push(`controlledValues.${field}: must be a list with at least one value.`);
      }
      continue;
    }
    const values: string[] = [];
    const lowered = new Set<string>();
    for (const value of list as unknown[]) {
      if (!isNonEmptyText(value) || value !== value.trim()) {
        problems.push(
          `controlledValues.${field}: every value must be text without surrounding spaces.`,
        );
      } else if (lowered.has(value.toLowerCase())) {
        problems.push(`controlledValues.${field}: a value is listed more than once.`);
      } else {
        lowered.add(value.toLowerCase());
        values.push(value);
      }
    }
    lists[field] = Object.freeze(values);
  }
  return lists;
}

/**
 * Checks a validation configuration file and returns a fresh, frozen copy of it,
 * or every problem found. Unknown settings are refused.
 */
export function checkValidationConfigFile(input: unknown): ValidationConfigCheck {
  const problems: string[] = [];
  if (!isRecord(input)) {
    return { ok: false, problems: ['The validation configuration must be a JSON object.'] };
  }
  checkKeys(input, TOP_LEVEL_KEYS, 'validation configuration', problems);
  if (input.schemaVersion !== 1) problems.push('schemaVersion: must be 1.');
  for (const key of ['label', 'notice', 'approvalStatus'] as const) {
    if (!isNonEmptyText(input[key])) problems.push(`${key}: must be non-empty text.`);
  }
  const rules = checkRules(input.rules, problems);
  const minimumInformationProfile = checkProfile(input.minimumInformationProfile, problems);
  const controlledValues = checkControlledValues(input.controlledValues, problems);
  const unknown = input.explicitUnknownValues;
  if (
    !Array.isArray(unknown) ||
    unknown.length !== EXPLICIT_UNKNOWN_VALUES.length ||
    unknown.some((value: unknown, index) => value !== EXPLICIT_UNKNOWN_VALUES[index])
  ) {
    problems.push(
      `explicitUnknownValues: must be exactly the values used at intake: ${EXPLICIT_UNKNOWN_VALUES.join(', ')}.`,
    );
  }
  if (problems.length > 0) return { ok: false, problems };
  const file: ValidationConfigFile = {
    schemaVersion: 1,
    label: input.label as string,
    notice: input.notice as string,
    approvalStatus: input.approvalStatus as string,
    rules: Object.freeze(rules.map((rule) => Object.freeze({ ...rule }))),
    minimumInformationProfile: Object.freeze(minimumInformationProfile),
    controlledValues: Object.freeze(controlledValues),
    explicitUnknownValues: Object.freeze([...EXPLICIT_UNKNOWN_VALUES]),
  };
  return { ok: true, file: Object.freeze(file) };
}

function loadBundledConfig(): ValidationConfigFile {
  const checked = checkValidationConfigFile(rawConfig);
  if (!checked.ok) {
    throw new Error(
      `The bundled validation configuration (src/config/validation-config.json) is not usable: ${checked.problems.join(' ')}`,
    );
  }
  return checked.file;
}

/** The bundled demonstration defaults, checked and frozen. */
export const DEFAULT_VALIDATION_CONFIG_FILE: ValidationConfigFile = loadBundledConfig();

/** The Severity_Configuration (rule id -> severity) of a configuration file. */
export function severityConfigurationOf(file: ValidationConfigFile): Record<string, Severity> {
  const severities: Record<string, Severity> = {};
  for (const rule of file.rules) severities[rule.id] = rule.severity;
  return severities;
}

export const SEVERITY_CONFIGURATION_ID_PATTERN = /^sev_[0-9a-f]{16}$/;

export function isSeverityConfigurationId(value: unknown): value is SeverityConfigurationId {
  return typeof value === 'string' && SEVERITY_CONFIGURATION_ID_PATTERN.test(value);
}

/** `sev_` plus the first 16 hex characters of SHA-256 of the canonical JSON of the severities. */
export async function severityConfigurationId(
  severities: Readonly<Record<string, Severity>>,
  hasher: Hasher,
): Promise<SeverityConfigurationId> {
  const hex = await hasher.sha256Hex(canonicalJson(severities));
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error('The Hasher did not return a lower-case SHA-256 hexadecimal digest.');
  }
  return `sev_${hex.slice(0, 16)}`;
}

/** Builds the ValidationConfig passed to validateCase from a checked configuration file. */
export async function createValidationConfig(
  file: ValidationConfigFile,
  hasher: Hasher,
): Promise<ValidationConfig> {
  const severities = severityConfigurationOf(file);
  return Object.freeze({
    severityConfigurationId: await severityConfigurationId(severities, hasher),
    severities: Object.freeze(severities),
    minimumInformationProfile: Object.freeze([...file.minimumInformationProfile]) as string[],
  });
}
