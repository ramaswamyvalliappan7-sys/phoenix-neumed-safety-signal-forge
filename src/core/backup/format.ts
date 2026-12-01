// Backup_File format, version 1 (task 21.1; design 1, 9.1; ADS-18.1 to ADS-18.3, ADS-18.8,
// ADS-18.13, ADS-18.14).
//
// Pure functions over plain data: no storage, clock, hashing implementation, or browser API.
// The caller reads the Local_Store first (one read-only snapshot), passes the rows in, runs the
// privacy gate (privacy.ts) on the sections, and then assembles and serializes the file.
//
// What this module guarantees:
// - Every stored item is placed unchanged in exactly one section. Nothing is redacted, omitted,
//   recalculated, or converted. Only the order of each collection is fixed, on a copy of the
//   collection, so the stored records and the snapshot are not touched.
// - `counts` has the ten ItemType keys and always equals the lengths of the section arrays.
// - `aiSuggestions` and `humanDecisions` are always empty arrays in this version.
// - The checksum is SHA-256 over canonicalJson(sections), as lowercase hexadecimal. It detects
//   accidental damage only. It does not prove that a file is unaltered, because anyone who edits
//   the file can recompute it (ADS-18.14). It does not cover the header fields (exportedAt,
//   appVersion, counts, notice, disclaimer).
// - canonicalJson refuses values that JSON cannot represent exactly (undefined, NaN, Infinity,
//   class instances). That refusal is not caught here: a backup that cannot be written without
//   loss is not created. Nothing is converted to null or dropped.
// - The file text is compact JSON in UTF-8. Its byte length is checked against BACKUP_MAX_BYTES
//   before any Blob exists.
// - verifySerializedBackup proves, on the final text, that the parsed file has the same canonical
//   JSON as the object that was hashed (so nothing, including a header field, changed or was lost
//   in serialization) and that the checksum still matches the parsed sections.
import { canonicalJson } from '../canonical-json.ts';
import type {
  BackupFile,
  DecisionEntry,
  Finding,
  Hasher,
  ImportBatch,
  ImportReport,
  IsoUtc,
  ItemType,
  ReviewerComment,
  ScreeningRun,
  StoredCandidatePair,
  StoredCase,
  StoredScreeningConfig,
  ValidationRun,
} from '../types.ts';

export const BACKUP_FORMAT = 'pnssf-backup' as const;
export const BACKUP_FORMAT_VERSION = 1 as const;
/** The locked statement (ADS-18.3). */
export const BACKUP_NOTICE = 'Synthetic demonstration data only. Not a regulatory record.';
/** The disclaimer of design 9.1. */
export const BACKUP_DISCLAIMER =
  'Not encrypted. Not a regulatory-compliant audit trail. Do not store real patient information.';
export const BACKUP_MEDIA_TYPE = 'application/json;charset=utf-8';
/**
 * The largest completed Backup_File, in UTF-8 bytes: 20 MB read as 20,000,000 bytes (design 14,
 * E5; unvalidated demonstration default). The decimal reading is the smaller one, so a file that
 * fits here also fits any larger reading of "20 MB" that the restore check could use. A file of
 * exactly this many bytes is accepted; one byte more is refused.
 */
export const BACKUP_MAX_BYTES = 20_000_000;

/** The ten item types, in the order of the sections (design 9.1). */
export const BACKUP_ITEM_TYPES: readonly ItemType[] = Object.freeze([
  'batch',
  'case',
  'importReport',
  'validationRun',
  'finding',
  'screeningConfig',
  'screeningRun',
  'candidatePair',
  'reviewerComment',
  'decisionEntry',
]);

/** The stored items a backup is built from: one array per backed-up store. */
export interface BackupStoreRows {
  batches: readonly ImportBatch[];
  cases: readonly StoredCase[];
  importReports: readonly ImportReport[];
  validationRuns: readonly ValidationRun[];
  findings: readonly Finding[];
  screeningConfigs: readonly StoredScreeningConfig[];
  screeningRuns: readonly ScreeningRun[];
  candidatePairs: readonly StoredCandidatePair[];
  reviewerComments: readonly ReviewerComment[];
  decisionEntries: readonly DecisionEntry[];
}

export type BackupSections = BackupFile['sections'];

/** Comparison by UTF-16 code units, never by locale, so that the order is the same everywhere. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A sort key that tolerates a malformed item; the privacy gate refuses such an item later. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A sorted copy. The input array and its items are not changed. */
function ordered<T>(items: readonly T[], compare: (a: T, b: T) => number): T[] {
  return [...items].sort(compare);
}

/**
 * The six sections with a fixed order inside each collection: primary key for every collection,
 * except candidate pairs (Screening_Run_ID, then Pair_Key) and Decision_Entries (recordedAt, then
 * Decision_Entry_ID). The privacy gate refuses a malformed sort key, so none reaches a file.
 */
export function buildBackupSections(rows: BackupStoreRows): BackupSections {
  return {
    sourceData: {
      batches: ordered(rows.batches, (a, b) => compareText(text(a.batchId), text(b.batchId))),
      cases: ordered(rows.cases, (a, b) => compareText(text(a.recordId), text(b.recordId))),
    },
    ruleOutput: {
      importReports: ordered(rows.importReports, (a, b) =>
        compareText(text(a.reportId), text(b.reportId)),
      ),
      validationRuns: ordered(rows.validationRuns, (a, b) =>
        compareText(text(a.validationRunId), text(b.validationRunId)),
      ),
      findings: ordered(rows.findings, (a, b) => compareText(text(a.findingId), text(b.findingId))),
      screeningConfigs: ordered(rows.screeningConfigs, (a, b) =>
        compareText(text(a.configurationVersion), text(b.configurationVersion)),
      ),
      screeningRuns: ordered(rows.screeningRuns, (a, b) =>
        compareText(text(a.screeningRunId), text(b.screeningRunId)),
      ),
      candidatePairs: ordered(
        rows.candidatePairs,
        (a, b) =>
          compareText(text(a.runId), text(b.runId)) ||
          compareText(text(a.pairKey), text(b.pairKey)),
      ),
    },
    humanComments: {
      reviewerComments: ordered(rows.reviewerComments, (a, b) =>
        compareText(text(a.commentId), text(b.commentId)),
      ),
    },
    reviewDispositions: {
      decisionEntries: ordered(
        rows.decisionEntries,
        (a, b) =>
          compareText(text(a.recordedAt), text(b.recordedAt)) ||
          compareText(text(a.decisionEntryId), text(b.decisionEntryId)),
      ),
    },
    aiSuggestions: [],
    humanDecisions: [],
  };
}

/** The number of items of each type, taken from the section arrays themselves. */
export function countBackupItems(sections: BackupSections): Record<ItemType, number> {
  return {
    batch: sections.sourceData.batches.length,
    case: sections.sourceData.cases.length,
    importReport: sections.ruleOutput.importReports.length,
    validationRun: sections.ruleOutput.validationRuns.length,
    finding: sections.ruleOutput.findings.length,
    screeningConfig: sections.ruleOutput.screeningConfigs.length,
    screeningRun: sections.ruleOutput.screeningRuns.length,
    candidatePair: sections.ruleOutput.candidatePairs.length,
    reviewerComment: sections.humanComments.reviewerComments.length,
    decisionEntry: sections.reviewDispositions.decisionEntries.length,
  };
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * SHA-256 of canonicalJson(sections), lowercase hexadecimal. Throws TypeError (from canonicalJson)
 * when a section holds a value that JSON cannot represent exactly, and Error when the hasher does
 * not return 64 lowercase hexadecimal characters. Messages never contain a value.
 */
export async function backupChecksum(sections: BackupSections, hasher: Hasher): Promise<string> {
  return sha256OfCanonical(canonicalJson(sections), hasher);
}

/** SHA-256 of an already built canonical JSON text; the digest must be 64 lowercase hex characters. */
export async function sha256OfCanonical(canonical: string, hasher: Hasher): Promise<string> {
  const digest = await hasher.sha256Hex(canonical);
  if (!SHA256_HEX.test(digest)) throw new Error('The checksum is not a SHA-256 hexadecimal value.');
  return digest;
}

/** The complete Backup_File object, with the checksum already computed. */
export function assembleBackupFile(input: {
  appVersion: string;
  exportedAt: IsoUtc;
  sections: BackupSections;
  checksum: string;
}): BackupFile {
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion: input.appVersion,
    exportedAt: input.exportedAt,
    notice: BACKUP_NOTICE,
    disclaimer: BACKUP_DISCLAIMER,
    counts: countBackupItems(input.sections),
    checksum: { algorithm: 'SHA-256', value: input.checksum },
    sections: input.sections,
  };
}

/** Compact JSON text of the file. */
export function serializeBackupFile(file: BackupFile): string {
  return JSON.stringify(file);
}

/**
 * True only when the text parses, the parsed file has exactly the canonical JSON of `file` (so no
 * property, in a section or in the header, was dropped or changed by serialization, and `file`
 * contains no undefined or other unsupported value), and SHA-256 over the canonical JSON of the
 * PARSED sections equals the stored checksum. It reads only; it never throws.
 */
export async function verifySerializedBackup(
  serialized: string,
  file: BackupFile,
  hasher: Hasher,
): Promise<boolean> {
  try {
    const parsed = JSON.parse(serialized) as BackupFile;
    if (canonicalJson(parsed) !== canonicalJson(file)) return false;
    return (await backupChecksum(parsed.sections, hasher)) === parsed.checksum.value;
  } catch {
    return false;
  }
}

/**
 * The size limit actually applied to a completed file. An override may only LOWER the limit: a
 * safe, non-negative integer is used up to BACKUP_MAX_BYTES; every other value (undefined, NaN,
 * Infinity, a negative number, a fraction, a string, or a number above the maximum) is ignored, so
 * the effective limit is never larger than BACKUP_MAX_BYTES and never NaN.
 */
export function effectiveBackupLimit(requested: unknown): number {
  return Number.isSafeInteger(requested) && (requested as number) >= 0
    ? Math.min(requested as number, BACKUP_MAX_BYTES)
    : BACKUP_MAX_BYTES;
}
/** The size of the text in UTF-8 bytes, which is the size of the downloaded file. */
export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

const FILE_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;

/**
 * `pnssf_backup_YYYYMMDDTHHMMSSmmmZ.json` (UTC, millisecond precision), or null when the value is
 * not a UTC ISO 8601 timestamp with milliseconds. No Case_Reference, file name, or stored text is
 * used. Two backups started in different milliseconds get different names; two started in the
 * same millisecond share a name, so absolute uniqueness is not guaranteed.
 */
export function backupFileName(exportedAt: IsoUtc): string | null {
  const m = FILE_TIMESTAMP.exec(exportedAt);
  if (m === null) return null;
  const ms = Date.parse(exportedAt);
  if (Number.isNaN(ms) || new Date(ms).toISOString() !== exportedAt) return null;
  return `pnssf_backup_${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}${m[6]}${m[7]}Z.json`;
}
