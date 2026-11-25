// Screening_Configuration: default file, validation (rules V1 to V11), and
// Configuration_Version (task 5.1; design 5.5, 6, and 14; ADS-6.5 to ADS-6.7,
// ADS-6.9 to ADS-6.11, ADS-17.5).
//
// Every value in src/config/screening-config.json is an unvalidated demonstration
// default for scientific-lead review. None comes from a regulation, a clinical
// guideline, or any other external standard, and none has been calibrated against
// any dataset. The similarity score that these settings produce is a heuristic
// score, not a probability, and no setting can show that two reports describe one
// patient.
//
// Pure: no browser API, storage, network, clock, or random numbers. The hash for
// the Configuration_Version is computed through the injected Hasher.
//
// validateConfig never corrects a setting and never fills in a missing one. It
// returns every problem found, in a fixed order: structural problems (V1) first,
// in the order of the documented settings, then V2 to V11 in rule order. Problem
// messages name only documented setting names and entry numbers, never text taken
// from the file.
import { z } from 'zod';
import rawScreeningConfig from '../../config/screening-config.json';
import { canonicalJson } from '../canonical-json.ts';
import type {
  ConfigurationVersion,
  CriticalConflictRule,
  Hasher,
  ScreeningConfig,
  SignalId,
} from '../types.ts';

/** The comparison signals in documented order (design 5.1). */
export const SIGNAL_IDS: readonly SignalId[] = Object.freeze([
  'caseReference',
  'ageGroup',
  'sex',
  'suspectProducts',
  'eventTerms',
  'onsetDate',
  'otherDates',
  'reporterContext',
  'narrative',
]);

/** Plain-language signal names, as used in explanations (design 5.9). */
export const SIGNAL_LABELS: Readonly<Record<SignalId, string>> = Object.freeze({
  caseReference: 'Case reference',
  ageGroup: 'Patient age group',
  sex: 'Patient sex',
  suspectProducts: 'Suspect products',
  eventTerms: 'Event terms',
  onsetDate: 'Onset date',
  otherDates: 'Other dates',
  reporterContext: 'Reporter context',
  narrative: 'Narrative',
});

/** Signals that can receive a Conflict outcome (design 5.1), in documented order. */
export const CONFLICT_SIGNALS: readonly CriticalConflictRule['signal'][] = Object.freeze([
  'ageGroup',
  'sex',
  'onsetDate',
]);

type SignalSettingKey =
  | 'weight'
  | 'approximateCredit'
  | 'approximateThreshold'
  | 'conflictPenalty'
  | 'toleranceDays'
  | 'conflictDays';

/**
 * The settings each signal must have: exactly the settings its comparison rule
 * uses (design 5.3 and 5.5). A setting that a signal's rule does not use is
 * refused as unknown, so that no setting is silently ignored.
 */
export const SIGNAL_SETTING_KEYS: Readonly<Record<SignalId, readonly SignalSettingKey[]>> =
  Object.freeze({
    caseReference: ['weight'],
    ageGroup: ['weight', 'approximateCredit', 'conflictPenalty'],
    sex: ['weight', 'conflictPenalty'],
    suspectProducts: ['weight', 'approximateCredit', 'approximateThreshold'],
    eventTerms: ['weight', 'approximateCredit', 'approximateThreshold'],
    onsetDate: ['weight', 'approximateCredit', 'toleranceDays', 'conflictPenalty', 'conflictDays'],
    otherDates: ['weight', 'approximateCredit', 'toleranceDays'],
    reporterContext: ['weight'],
    narrative: ['weight', 'approximateCredit'],
  });

/** Limits of rule V11. */
export const RECORD_LIMIT_MIN = 2;
export const RECORD_LIMIT_MAX = 2000;

/** Labels shown with the configuration (design 6 and 14). */
export const SCREENING_CONFIG_TEXT = Object.freeze({
  settingsPageLabel: 'Unvalidated demonstration defaults for scientific-lead review',
  valueLabel: 'Unvalidated demonstration default; not a regulatory or clinical standard',
  approvalStatus:
    'Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification',
  heuristicScore: 'The similarity score is a heuristic score, not a probability.',
  notCalibrated:
    'No weight, threshold, penalty, age group, or date tolerance has been calibrated or checked against any dataset.',
  notIdentity:
    'No configuration value can show that two reports describe one patient. A human reviewer judges every pair.',
  noExclusion:
    'A Conflict can lower the score and cap the band, but no setting removes a pair from the list.',
  unavailable:
    'No usable screening configuration is available, so duplicate screening is unavailable until the problems listed are corrected.',
} as const);

/** Shown when a changed configuration is refused and the last valid one stays in use. */
export function lastValidKeptText(version: ConfigurationVersion): string {
  return `The screening configuration was not used because of the problems listed. Screening continues with the last valid configuration, ${version}.`;
}

// ---------------------------------------------------------------------------
// Strict schema (rule V1): every documented setting present, of the documented
// kind, and no other setting. Ranges are checked separately (V2 to V11) so that
// each problem gets its own plain-language message.
// ---------------------------------------------------------------------------

const nonBlankText = z.string().regex(/\S/);
const NULLABLE_KEYS: ReadonlySet<string> = new Set(['conflictDays', 'maxYearsExclusive']);

const SETTING_SCHEMAS: Record<SignalSettingKey, z.ZodType> = {
  weight: z.number(),
  approximateCredit: z.number(),
  approximateThreshold: z.number(),
  conflictPenalty: z.number(),
  toleranceDays: z.number(),
  conflictDays: z.number().nullable(),
};

function signalSchema(id: SignalId): z.ZodType {
  return z.strictObject(
    Object.fromEntries(SIGNAL_SETTING_KEYS[id].map((key) => [key, SETTING_SCHEMAS[key]])),
  );
}

const screeningConfigSchema = z.strictObject({
  schemaVersion: z.literal(1),
  label: nonBlankText,
  signals: z.strictObject(Object.fromEntries(SIGNAL_IDS.map((id) => [id, signalSchema(id)]))),
  adjacentAgeGroups: z.enum(['approximate', 'no_match']),
  ageGroups: z.array(
    z.strictObject({
      id: nonBlankText,
      label: nonBlankText,
      minYears: z.number(),
      maxYearsExclusive: z.number().nullable(),
    }),
  ),
  narrativeThreshold: z.number(),
  bands: z.array(z.strictObject({ id: nonBlankText, label: nonBlankText, minScore: z.number() })),
  reportingThreshold: z.number(),
  criticalConflictRules: z.array(z.strictObject({ signal: z.string(), capBand: z.string() })),
  minEvidenceCoverage: z.number(),
  recordLimit: z.number(),
});

/** Unknown settings whose names suggest removing pairs from the list (design 6, V1). */
const EXCLUSION_LIKE = /exclu|suppress|hide|hidden|remove|drop|omit|filter|skip/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isWholeAtLeastZero(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/** "signals.sex.weight", "bands entry 2, minScore". Entries are counted from 1. */
function describePath(path: readonly PropertyKey[]): string {
  let text = '';
  let afterEntry = false;
  for (const segment of path) {
    if (typeof segment === 'number') {
      text = `${text} entry ${segment + 1}`;
      afterEntry = true;
    } else {
      const name = String(segment);
      text = text === '' ? name : `${text}${afterEntry ? ', ' : '.'}${name}`;
      afterEntry = false;
    }
  }
  return text === '' ? 'Screening configuration' : text;
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let current: unknown = input;
  for (const segment of path) {
    if (typeof segment === 'number') {
      current = Array.isArray(current) ? (current as unknown[])[segment] : undefined;
    } else if (isRecord(current) && Object.hasOwn(current, String(segment))) {
      current = current[String(segment)];
    } else {
      return undefined;
    }
  }
  return current;
}

function expectedKind(expected: string, key: PropertyKey | undefined): string {
  if (expected === 'number') {
    return typeof key === 'string' && NULLABLE_KEYS.has(key) ? 'a number or null' : 'a number';
  }
  if (expected === 'string') return 'text';
  if (expected === 'array') return 'a list';
  if (expected === 'object') return 'a group of settings';
  return 'a value of the documented kind';
}

function describeIssue(issue: z.core.$ZodIssue, input: unknown): string[] {
  const where = describePath(issue.path);
  const key = issue.path.at(-1);
  const parentPath = issue.path.slice(0, -1);
  const parent = valueAt(input, parentPath);
  if (typeof key === 'string' && isRecord(parent) && !Object.hasOwn(parent, key)) {
    return [`V1: ${describePath(parentPath)}: the required setting "${key}" is missing.`];
  }
  switch (issue.code) {
    case 'unrecognized_keys': {
      const messages: string[] = [];
      if (issue.keys.some((key) => EXCLUSION_LIKE.test(key))) {
        messages.push(
          `V1: ${where}: a setting that would exclude, suppress, or hide pairs is not allowed. ${SCREENING_CONFIG_TEXT.noExclusion}`,
        );
      }
      if (issue.keys.some((key) => !EXCLUSION_LIKE.test(key))) {
        messages.push(`V1: ${where}: a setting that is not documented is present.`);
      }
      return messages;
    }
    case 'invalid_type':
      return [`V1: ${where}: must be ${expectedKind(issue.expected, key)}.`];
    case 'invalid_value':
      return [
        `V1: ${where}: must be ${issue.values.map((value) => JSON.stringify(value)).join(' or ')}.`,
      ];
    case 'invalid_format':
      return [`V1: ${where}: must be text that is not blank.`];
    default:
      return [`V1: ${where}: this setting does not have the documented form.`];
  }
}

// ---------------------------------------------------------------------------
// Range checks V2 to V11, read defensively from the input so that they are
// reported even when V1 also finds problems. A value of the wrong kind is
// reported once, by V1, and skipped here.
// ---------------------------------------------------------------------------

function checkRanges(input: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const signals = isRecord(input.signals) ? input.signals : {};
  const setting = (id: SignalId, key: SignalSettingKey): unknown => {
    const entry = signals[id];
    return isRecord(entry) ? entry[key] : undefined;
  };
  const name = (id: SignalId, key: SignalSettingKey): string =>
    `${SIGNAL_LABELS[id]} (signals.${id}.${key})`;
  const signalsWith = (key: SignalSettingKey): SignalId[] =>
    SIGNAL_IDS.filter((id) => SIGNAL_SETTING_KEYS[id].includes(key));

  // V2: every weight is a whole number, 0 or more.
  for (const id of SIGNAL_IDS) {
    const weight = setting(id, 'weight');
    if (isNumber(weight) && !isWholeAtLeastZero(weight)) {
      problems.push(`V2: The weight of ${name(id, 'weight')} must be a whole number, 0 or more.`);
    }
  }

  // V3: weights add up to exactly 100 (checked when every weight is a number).
  const weights = SIGNAL_IDS.map((id) => setting(id, 'weight'));
  if (weights.every(isNumber) && weights.reduce((sum, weight) => sum + weight, 0) !== 100) {
    problems.push('V3: The signal weights must add up to exactly 100 points.');
  }

  // V4: every Conflict_Penalty is a whole number, 0 or more (0 is allowed).
  for (const id of signalsWith('conflictPenalty')) {
    const penalty = setting(id, 'conflictPenalty');
    if (isNumber(penalty) && !isWholeAtLeastZero(penalty)) {
      problems.push(
        `V4: The conflict penalty of ${name(id, 'conflictPenalty')} must be a whole number of points, 0 or more.`,
      );
    }
  }

  // V5: every approximateCredit is greater than 0 and less than 1.
  for (const id of signalsWith('approximateCredit')) {
    const credit = setting(id, 'approximateCredit');
    if (isNumber(credit) && !(credit > 0 && credit < 1)) {
      problems.push(
        `V5: The approximate-match credit of ${name(id, 'approximateCredit')} must be greater than 0 and less than 1.`,
      );
    }
  }

  // V6: similarity thresholds in (0, 1]; toleranceDays whole, 0 or more;
  // conflictDays null or greater than toleranceDays.
  for (const id of signalsWith('approximateThreshold')) {
    const threshold = setting(id, 'approximateThreshold');
    if (isNumber(threshold) && !(threshold > 0 && threshold <= 1)) {
      problems.push(
        `V6: The similarity threshold of ${name(id, 'approximateThreshold')} must be greater than 0 and at most 1.`,
      );
    }
  }
  if (isNumber(input.narrativeThreshold)) {
    const threshold = input.narrativeThreshold;
    if (!(threshold > 0 && threshold <= 1)) {
      problems.push(
        'V6: The narrative word-overlap threshold (narrativeThreshold) must be greater than 0 and at most 1.',
      );
    }
  }
  for (const id of signalsWith('toleranceDays')) {
    const tolerance = setting(id, 'toleranceDays');
    if (isNumber(tolerance) && !isWholeAtLeastZero(tolerance)) {
      problems.push(
        `V6: The date tolerance of ${name(id, 'toleranceDays')} must be a whole number of days, 0 or more.`,
      );
    }
  }
  for (const id of signalsWith('conflictDays')) {
    const conflictDays = setting(id, 'conflictDays');
    const tolerance = setting(id, 'toleranceDays');
    if (isNumber(conflictDays) && isNumber(tolerance) && !(conflictDays > tolerance)) {
      problems.push(
        `V6: The conflict rule of ${name(id, 'conflictDays')} must be null (rule turned off) or a number of days greater than the date tolerance.`,
      );
    }
  }

  // V7: 0 < reportingThreshold <= 100.
  if (isNumber(input.reportingThreshold)) {
    const threshold = input.reportingThreshold;
    if (!(threshold > 0 && threshold <= 100)) {
      problems.push(
        'V7: The Reporting_Threshold (reportingThreshold) must be greater than 0 and at most 100 points.',
      );
    }
  }

  // V8: bands.
  const bandIds = new Set<string>();
  if (Array.isArray(input.bands)) {
    const bands = input.bands as unknown[];
    if (bands.length === 0) {
      problems.push('V8: At least one Similarity_Band is required (bands).');
    }
    let previous: number | undefined;
    let ascending = true;
    let duplicateId = false;
    bands.forEach((band, index) => {
      if (!isRecord(band)) return;
      const minScore = band.minScore;
      if (isNumber(minScore)) {
        if (index === 0 && minScore !== 0) {
          problems.push(
            'V8: The first Similarity_Band must start at 0 points (bands entry 1, minScore).',
          );
        }
        if (minScore > 100) {
          problems.push(
            `V8: Every Similarity_Band must start at 100 points or less (bands entry ${index + 1}, minScore).`,
          );
        }
        if (previous !== undefined && !(minScore > previous)) ascending = false;
        previous = minScore;
      }
      if (typeof band.id === 'string') {
        if (bandIds.has(band.id)) duplicateId = true;
        bandIds.add(band.id);
      }
    });
    if (!ascending) {
      problems.push(
        'V8: Similarity_Band starting scores (bands, minScore) must be in strictly ascending order.',
      );
    }
    if (duplicateId) {
      problems.push('V8: Every Similarity_Band must have a different identifier (bands, id).');
    }
  }

  // V9: each Critical_Conflict_Rule names a signal that can be a Conflict and a band
  // that exists. The highest band is allowed and means "no cap".
  if (Array.isArray(input.criticalConflictRules)) {
    (input.criticalConflictRules as unknown[]).forEach((rule, index) => {
      if (!isRecord(rule)) return;
      const where = `criticalConflictRules entry ${index + 1}`;
      if (
        typeof rule.signal === 'string' &&
        !(CONFLICT_SIGNALS as readonly string[]).includes(rule.signal)
      ) {
        problems.push(
          `V9: ${where}: the signal must be one that can be a Conflict: ${CONFLICT_SIGNALS.join(', ')}.`,
        );
      }
      if (
        typeof rule.capBand === 'string' &&
        Array.isArray(input.bands) &&
        !bandIds.has(rule.capBand)
      ) {
        problems.push(`V9: ${where}: the band cap must name a configured Similarity_Band.`);
      }
    });
  }

  // V10: age groups start at 0, are contiguous, do not overlap, and the last has
  // no upper bound.
  if (Array.isArray(input.ageGroups)) {
    const groups = (input.ageGroups as unknown[]).filter(isRecord);
    if ((input.ageGroups as unknown[]).length === 0) {
      problems.push('V10: At least one age group is required (ageGroups).');
    }
    groups.forEach((group, index) => {
      const where = `ageGroups entry ${index + 1}`;
      const min = group.minYears;
      const max = group.maxYearsExclusive;
      const last = index === groups.length - 1;
      if (index === 0 && isNumber(min) && min !== 0) {
        problems.push(`V10: ${where}: the first age group must start at 0 years.`);
      }
      if (last && max !== null && max !== undefined) {
        problems.push(`V10: ${where}: the last age group must have no upper bound (null).`);
      }
      if (!last && max === null) {
        problems.push(`V10: ${where}: only the last age group may have no upper bound.`);
      }
      if (isNumber(min) && isNumber(max) && !(max > min)) {
        problems.push(`V10: ${where}: the upper bound must be greater than the lower bound.`);
      }
      const next = groups[index + 1];
      if (next !== undefined && isNumber(max) && isNumber(next.minYears) && next.minYears !== max) {
        problems.push(
          `V10: ${where}: the next age group must start exactly where this one ends, with no gap or overlap.`,
        );
      }
    });
  }

  // V11: minEvidenceCoverage in [0, 100]; recordLimit whole, 2 to 2,000.
  if (isNumber(input.minEvidenceCoverage)) {
    const coverage = input.minEvidenceCoverage;
    if (!(coverage >= 0 && coverage <= 100)) {
      problems.push(
        'V11: The minimum Evidence_Coverage (minEvidenceCoverage) must be from 0 to 100 points.',
      );
    }
  }
  if (isNumber(input.recordLimit)) {
    const limit = input.recordLimit;
    if (!(Number.isInteger(limit) && limit >= RECORD_LIMIT_MIN && limit <= RECORD_LIMIT_MAX)) {
      problems.push(
        'V11: The record limit (recordLimit) must be a whole number from 2 to 2,000 records.',
      );
    }
  }

  return problems;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export type ConfigCheck = { ok: true; config: ScreeningConfig } | { ok: false; problems: string[] };

/**
 * Checks a Screening_Configuration against the strict schema (V1) and rules V2 to
 * V11 (design 6). Returns a fresh, deeply frozen copy, or every problem found.
 * The input is never changed and nothing is corrected or filled in.
 */
export function validateConfig(input: unknown): ConfigCheck {
  if (!isRecord(input)) {
    return {
      ok: false,
      problems: ['V1: Screening configuration: must be a group of settings (a JSON object).'],
    };
  }
  const parsed = screeningConfigSchema.safeParse(input);
  const problems = parsed.success
    ? []
    : parsed.error.issues.flatMap((issue) => describeIssue(issue, input));
  problems.push(...checkRanges(input));
  if (!parsed.success || problems.length > 0) return { ok: false, problems };
  return { ok: true, config: deepFreeze(parsed.data as ScreeningConfig) };
}

export type ActiveConfigChoice =
  | { status: 'candidate-accepted'; config: ScreeningConfig; problems: [] }
  | { status: 'last-valid-kept'; config: ScreeningConfig; problems: string[] }
  | { status: 'unavailable'; config: null; problems: string[] };

/**
 * Decides which configuration screening uses (design 6): the candidate if it is
 * valid; otherwise the last valid configuration, unchanged; otherwise none.
 */
export function chooseActiveConfig(
  candidate: unknown,
  lastValid: ScreeningConfig | null,
): ActiveConfigChoice {
  const checked = validateConfig(candidate);
  if (checked.ok) return { status: 'candidate-accepted', config: checked.config, problems: [] };
  if (lastValid !== null) {
    return { status: 'last-valid-kept', config: lastValid, problems: checked.problems };
  }
  return { status: 'unavailable', config: null, problems: checked.problems };
}

export const CONFIGURATION_VERSION_PATTERN = /^cfg_[0-9a-f]{16}$/;

export function isConfigurationVersion(value: unknown): value is ConfigurationVersion {
  return typeof value === 'string' && CONFIGURATION_VERSION_PATTERN.test(value);
}

/**
 * Configuration_Version: `cfg_` plus the first 16 hexadecimal characters of the
 * SHA-256 hash of the canonical JSON of the configuration (keys sorted, no
 * whitespace; design 6). It identifies the settings only. It is not an approval
 * or a statement about the quality of the settings.
 */
export async function configurationVersion(
  cfg: ScreeningConfig,
  h: Hasher,
): Promise<ConfigurationVersion> {
  const hex = await h.sha256Hex(canonicalJson(cfg));
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error('The Hasher did not return a lower-case SHA-256 hexadecimal digest.');
  }
  return `cfg_${hex.slice(0, 16)}`;
}

/** The bundled file src/config/screening-config.json, as read (not yet checked). */
export const BUNDLED_SCREENING_CONFIG: unknown = rawScreeningConfig;

/** Checks the bundled demonstration defaults. */
export function validateBundledConfig(): ConfigCheck {
  return validateConfig(BUNDLED_SCREENING_CONFIG);
}
