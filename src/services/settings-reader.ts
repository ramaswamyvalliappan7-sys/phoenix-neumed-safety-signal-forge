// Read-only access to the configuration shown on the Settings page (task 13.4; design 6
// and 12.4; ADS-6.3, ADS-6.4, ADS-6.6, ADS-6.7, INT-6.14, INT-7.2).
//
// The reader only reads. It never calls runWrite, never opens a read-write transaction, and
// never asks for writer access, so it works the same in a Writer_Tab and a Read_Only_Tab.
// It reuses the accepted validateConfig, chooseActiveConfig, configurationVersion, and
// checkValidationConfigFile; it has no configuration rules of its own and it never corrects,
// replaces, or stores a configuration.
//
// Which screening configuration is in use (design 6: "the last valid configuration stored in
// the screeningConfigs store"):
//   - the bundled file, when it passes validateConfig (its Configuration_Version is computed
//     from its content);
//   - otherwise the last valid stored configuration, unchanged. A stored configuration has no
//     time of its own, so "last" is taken from the committed Screening_Runs that used it:
//     runs are searched from the newest (finishedAt, then Screening_Run_ID) and the first
//     run whose configuration is stored, passes validateConfig, and whose content-derived
//     Configuration_Version equals its stored key is used. A newer run whose configuration
//     is missing or fails these checks is skipped, never repaired;
//   - otherwise none, and duplicate screening is unavailable.
// An invalid bundled file is never reported as in use and its values are never returned.
import {
  BUNDLED_SCREENING_CONFIG,
  chooseActiveConfig,
  configurationVersion,
  validateConfig,
} from '../core/config/index.ts';
import { canonicalJson } from '../core/canonical-json.ts';
import type {
  ConfigurationVersion,
  Hasher,
  ScreeningConfig,
  ScreeningRun,
  SeverityConfigurationId,
} from '../core/types.ts';
import {
  DEFAULT_VALIDATION_CONFIG_FILE,
  checkValidationConfigFile,
  severityConfigurationId,
  severityConfigurationOf,
  type ValidationConfigFile,
} from '../core/validation/config.ts';
import { getScreeningConfig, listScreeningRuns, type PnssfDatabase } from '../storage/index.ts';

export interface ScreeningSettings {
  /** The bundled file as checked: its version when valid, every problem when not. */
  bundled: { valid: true; version: ConfigurationVersion } | { valid: false; problems: string[] };
  /**
   * The configuration screening uses. null means that no usable configuration exists:
   * duplicate screening is unavailable.
   */
  inUse: {
    source: 'bundled' | 'last-valid-stored';
    version: ConfigurationVersion;
    config: ScreeningConfig;
  } | null;
  /** The version of the last valid stored configuration, if any. */
  lastValidStoredVersion: ConfigurationVersion | null;
  /**
   * How many distinct configuration versions, used by newer runs than the last valid one,
   * were missing or not valid and so were skipped. It counts versions, not Screening_Runs.
   */
  skippedStoredConfigurations: number;
  /** false when the Local_Store could not be read. */
  storeReadable: boolean;
}

export type ValidationSettings =
  | {
      ok: true;
      file: ValidationConfigFile;
      severities: Readonly<Record<string, string>>;
      severityConfigurationId: SeverityConfigurationId;
    }
  | { ok: false; problems: string[] };

export interface SettingsData {
  screening: ScreeningSettings;
  validation: ValidationSettings;
}

export interface SettingsReader {
  readSettings(): Promise<SettingsData>;
}

/** Shown when the file is well formed but ValidationService would refuse it (task 13.2). */
export const VALIDATION_LISTS_NOT_APPLIED_PROBLEM =
  'The controlled-value lists differ from the lists that the validation rules apply, so this configuration would be refused and validation is not available with it.';

/** Runs, newest first: finishedAt descending, then Screening_Run_ID descending. */
function newestFirst(runs: readonly ScreeningRun[]): ScreeningRun[] {
  return [...runs].sort((a, b) => {
    if (a.finishedAt !== b.finishedAt) return a.finishedAt < b.finishedAt ? 1 : -1;
    if (a.screeningRunId === b.screeningRunId) return 0;
    return a.screeningRunId < b.screeningRunId ? 1 : -1;
  });
}

async function readLastValidStored(
  openDatabase: () => Promise<PnssfDatabase>,
  hasher: Hasher,
): Promise<{
  readable: boolean;
  skipped: number;
  stored: { version: ConfigurationVersion; config: ScreeningConfig } | null;
}> {
  try {
    const db = await openDatabase();
    const runs = newestFirst(await listScreeningRuns(db));
    const tried = new Set<string>();
    let skipped = 0;
    for (const run of runs) {
      if (tried.has(run.configurationVersion)) continue;
      tried.add(run.configurationVersion);
      const record = await getScreeningConfig(db, run.configurationVersion);
      // The stored configuration is checked again, so a damaged one is never shown as valid.
      const checked = record === undefined ? null : validateConfig(record.config);
      if (
        record !== undefined &&
        checked !== null &&
        checked.ok &&
        (await configurationVersion(checked.config, hasher)) === record.configurationVersion
      ) {
        return {
          readable: true,
          skipped,
          stored: { version: record.configurationVersion, config: checked.config },
        };
      }
      skipped += 1;
    }
    return { readable: true, skipped, stored: null };
  } catch {
    // The error is not kept: it could contain stored content.
    return { readable: false, skipped: 0, stored: null };
  }
}

/** The same eligibility as ValidationService and ImportService (task 13.2). */
function checkValidationEligibility(
  input: unknown,
): { ok: true; file: ValidationConfigFile } | { ok: false; problems: string[] } {
  const checked = checkValidationConfigFile(input);
  if (!checked.ok) return checked;
  if (
    canonicalJson(checked.file.controlledValues) !==
    canonicalJson(DEFAULT_VALIDATION_CONFIG_FILE.controlledValues)
  ) {
    return { ok: false, problems: [VALIDATION_LISTS_NOT_APPLIED_PROBLEM] };
  }
  return checked;
}

/** A Settings reader over the bundled files and the Local_Store. */
export function createSettingsReader(deps: {
  openDatabase: () => Promise<PnssfDatabase>;
  hasher: Hasher;
  /** The screening configuration to check; the bundled file unless a test passes another. */
  screeningConfig?: unknown;
  /** The validation configuration file to check; the bundled file unless a test passes another. */
  validationConfig?: unknown;
}): SettingsReader {
  return Object.freeze({
    async readSettings(): Promise<SettingsData> {
      const candidate = 'screeningConfig' in deps ? deps.screeningConfig : BUNDLED_SCREENING_CONFIG;
      const { readable, skipped, stored } = await readLastValidStored(
        deps.openDatabase,
        deps.hasher,
      );
      const choice = chooseActiveConfig(candidate, stored?.config ?? null);
      let screening: ScreeningSettings;
      if (choice.status === 'candidate-accepted') {
        const version = await configurationVersion(choice.config, deps.hasher);
        screening = {
          bundled: { valid: true, version },
          inUse: { source: 'bundled', version, config: choice.config },
          lastValidStoredVersion: stored?.version ?? null,
          skippedStoredConfigurations: skipped,
          storeReadable: readable,
        };
      } else {
        screening = {
          bundled: { valid: false, problems: choice.problems },
          inUse:
            choice.status === 'last-valid-kept' && stored !== null
              ? { source: 'last-valid-stored', version: stored.version, config: choice.config }
              : null,
          lastValidStoredVersion: stored?.version ?? null,
          skippedStoredConfigurations: skipped,
          storeReadable: readable,
        };
      }
      const rawValidation =
        'validationConfig' in deps ? deps.validationConfig : DEFAULT_VALIDATION_CONFIG_FILE;
      const checked = checkValidationEligibility(rawValidation);
      const validation: ValidationSettings = checked.ok
        ? {
            ok: true,
            file: checked.file,
            severities: severityConfigurationOf(checked.file),
            severityConfigurationId: await severityConfigurationId(
              severityConfigurationOf(checked.file),
              deps.hasher,
            ),
          }
        : { ok: false, problems: checked.problems };
      return { screening, validation };
    },
  });
}
