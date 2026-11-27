// Stored Screening_Configurations (design 6 and "Data Models"; task 8.1, scientific lead
// decision Q7). Part of the Rule_Output domain: the configuration provenance of runs.
//
// Version integrity. A configuration may be stored only after
// verifyScreeningConfigEnvelope has checked, BEFORE any write transaction, that
// (1) the nested configuration passes the existing strict validator (validateConfig), and
// (2) the Configuration_Version computed by the existing configurationVersion function
// (SHA-256 of canonical JSON) equals the envelope's configurationVersion.
// The hashing is asynchronous and must never run inside runWrite's commit transaction
// (task 8.2). addScreeningConfig is synchronous up to its IndexedDB request and accepts
// only an envelope object returned by verifyScreeningConfigEnvelope in this session;
// the verified envelope and its configuration are deeply frozen, so they cannot change
// between verification and storage. An identifier on its own is never accepted as
// evidence that a configuration and its version match.
//
// The stored record is add-only: an existing Configuration_Version is refused by
// IndexedDB add(), never replaced. There is no update, delete, or merge function.
//
// Open point for task 21.1 (backup): design 9.1 lists `ruleOutput.screeningConfigs` as an
// array of ScreeningConfig, while this store holds StoredScreeningConfig envelopes. How
// envelopes map to the backup format must be decided in task 21.1; the locked design is
// not changed here, and no backup or restore logic exists yet.
import {
  configurationVersion,
  isConfigurationVersion,
  validateConfig,
} from '../core/config/index.ts';
import type { ConfigurationVersion, Hasher, StoredScreeningConfig } from '../core/types.ts';
import type { PnssfDatabase, PnssfWriteTransaction } from './schema.ts';

declare const verifiedBrand: unique symbol;
/** A StoredScreeningConfig returned by verifyScreeningConfigEnvelope (deeply frozen). */
export type VerifiedScreeningConfig = Readonly<StoredScreeningConfig> & {
  readonly [verifiedBrand]: true;
};

export type ScreeningConfigEnvelopeCheck =
  { ok: true; envelope: VerifiedScreeningConfig } | { ok: false; problems: string[] };

const verified = new WeakSet<object>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks a configuration envelope before it may be stored: exactly the fields
 * configurationVersion and config; config passes validateConfig; and the
 * Configuration_Version computed from config equals configurationVersion.
 * The input is never changed. Run this before the write transaction.
 */
export async function verifyScreeningConfigEnvelope(
  input: unknown,
  hasher: Hasher,
): Promise<ScreeningConfigEnvelopeCheck> {
  if (!isRecord(input)) {
    return { ok: false, problems: ['The stored configuration must be a group of settings.'] };
  }
  const keys = Object.keys(input).sort();
  if (keys.length !== 2 || keys[0] !== 'config' || keys[1] !== 'configurationVersion') {
    return {
      ok: false,
      problems: [
        'The stored configuration must contain exactly a Configuration_Version and a configuration.',
      ],
    };
  }
  const claimed: unknown = input.configurationVersion;
  if (!isConfigurationVersion(claimed)) {
    return {
      ok: false,
      problems: ['The Configuration_Version must be "cfg_" followed by 16 hexadecimal characters.'],
    };
  }
  const checked = validateConfig(input.config);
  if (!checked.ok) return { ok: false, problems: checked.problems };
  const computed: ConfigurationVersion = await configurationVersion(checked.config, hasher);
  if (computed !== claimed) {
    return {
      ok: false,
      problems: [
        `The Configuration_Version ${claimed} does not match the configuration, whose version is ${computed}. Nothing was stored.`,
      ],
    };
  }
  const envelope = Object.freeze({
    configurationVersion: computed,
    config: checked.config,
  }) as VerifiedScreeningConfig;
  verified.add(envelope);
  return { ok: true, envelope };
}

/**
 * Adds one verified configuration envelope inside the caller's read-write transaction.
 * Refuses any object that verifyScreeningConfigEnvelope did not return.
 */
export async function addScreeningConfig(
  tx: PnssfWriteTransaction,
  envelope: VerifiedScreeningConfig,
): Promise<void> {
  if (!verified.has(envelope)) {
    throw new Error(
      'Only a configuration checked by verifyScreeningConfigEnvelope can be stored. Nothing was stored.',
    );
  }
  const record: StoredScreeningConfig = {
    configurationVersion: envelope.configurationVersion,
    config: envelope.config,
  };
  await tx.objectStore('screeningConfigs').add(record);
}

export function getScreeningConfig(
  db: PnssfDatabase,
  version: ConfigurationVersion,
): Promise<StoredScreeningConfig | undefined> {
  return db.get('screeningConfigs', version);
}

/** Every stored configuration, in Configuration_Version order. */
export function listScreeningConfigs(db: PnssfDatabase): Promise<StoredScreeningConfig[]> {
  return db.getAll('screeningConfigs');
}
