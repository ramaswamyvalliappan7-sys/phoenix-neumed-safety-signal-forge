// Identifier formats and Pair_Keys (design 1; INT-3.11, ADS-1.2, ADS-2.3, ADS-19.1).
//
// Pure functions only. Identifiers are created elsewhere through the injected
// IdGenerator; this module only checks their format and combines them.

import type {
  BatchId,
  CommentId,
  ConfigurationVersion,
  DecisionEntryId,
  PairKey,
  RecordId,
  ScreeningRunId,
  ValidationRunId,
} from './types.ts';

/** Prefixes of identifiers that carry a random UUID version 4. */
export const UUID_ID_PREFIXES = ['rec', 'bat', 'run', 'val', 'dec', 'com'] as const;
export type UuidIdPrefix = (typeof UUID_ID_PREFIXES)[number];

/** `<prefix>_<lower-case UUID version 4>` (design 1). */
export const UUID_ID_PATTERN =
  /^(rec|bat|run|val|dec|com)_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** `cfg_` followed by the first 16 lower-case hexadecimal characters of a SHA-256 hash (design 1, 6). */
export const CONFIGURATION_VERSION_PATTERN = /^cfg_[0-9a-f]{16}$/;

interface PrefixToId {
  rec: RecordId;
  bat: BatchId;
  run: ScreeningRunId;
  val: ValidationRunId;
  dec: DecisionEntryId;
  com: CommentId;
}

/** True when `value` is a well-formed identifier with the given prefix. */
export function isIdentifier<P extends UuidIdPrefix>(
  prefix: P,
  value: unknown,
): value is PrefixToId[P] {
  return typeof value === 'string' && UUID_ID_PATTERN.test(value) && value.startsWith(`${prefix}_`);
}

export function isRecordId(value: unknown): value is RecordId {
  return isIdentifier('rec', value);
}

export function isBatchId(value: unknown): value is BatchId {
  return isIdentifier('bat', value);
}

export function isConfigurationVersion(value: unknown): value is ConfigurationVersion {
  return typeof value === 'string' && CONFIGURATION_VERSION_PATTERN.test(value);
}

/**
 * Builds the Pair_Key for two different Record_IDs: the lower Record_ID first,
 * joined with "|". Ordering uses JavaScript string comparison (UTF-16 code
 * units), never locale-aware comparison, so the key is the same on every
 * device and for either argument order (ADS-2.3).
 *
 * Throws when both arguments are the same Record_ID, because a record is never
 * compared with itself.
 */
export function makePairKey(a: RecordId, b: RecordId): PairKey {
  if (a === b) {
    throw new Error('makePairKey requires two different Record_IDs.');
  }
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
