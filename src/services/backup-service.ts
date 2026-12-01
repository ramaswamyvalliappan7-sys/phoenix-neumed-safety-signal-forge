// BackupService: the user-started Local_Backup (task 21.1; design 2, 8.1, 9.1; ADS-18.1 to ADS-18.9,
// ADS-18.13, ADS-18.14, ADS-14.7).
//
// One call does, in this order, and stops at the first refusal or failure:
//  1. checks the application version text;
//  2. reads the ten backed-up stores and the Store_Revision in ONE read-only transaction
//     (export-snapshot.ts) and closes it before anything else happens;
//  3. reads the clock and builds the UTC file name (a timestamp that is not UTC ISO 8601 with
//     milliseconds stops the backup);
//  4. builds the six sections (ordering only; every stored item is kept unchanged);
//  5. runs the privacy and identifier gate on the sections: a strong OR weak privacy match, a
//     malformed or missing identifier, a malformed sort key, or a broken batch-report link refuses
//     the whole backup. Nothing is redacted;
//  6. builds the canonical JSON (a value that JSON cannot represent exactly stops the backup; it is
//     never dropped or turned into null) and its SHA-256;
//  7. assembles the file, serializes it, and refuses it when its UTF-8 size is over the limit;
//  8. re-reads the serialized text and proves it is the same canonical JSON that was hashed and
//     that the checksum still matches the parsed sections (so no stale checksum is downloaded);
//  9. only then hands the file to the browser download (an in-memory Blob; nothing is uploaded).
// A refusal or failure at any step leaves no file text for download, no Blob, and no download
// attempt.
//
// The service never calls runWrite, never asks for the writer lock, never writes an operation
// marker, and never changes the Store_Revision, so it works in a Read_Only_Tab and offline. The
// stored data is never modified. No outcome carries a stored value: a refusal carries only a path of
// trusted schema names, a Record_ID or Decision_Entry_ID (or null), and a category and strength or
// a fixed reason. The checksum detects accidental damage only; it is not proof of authenticity.
import { canonicalJson } from '../core/canonical-json.ts';
import {
  BACKUP_MEDIA_TYPE,
  assembleBackupFile,
  effectiveBackupLimit,
  backupFileName,
  buildBackupSections,
  countBackupItems,
  screenBackupSections,
  serializeBackupFile,
  sha256OfCanonical,
  utf8ByteLength,
  verifySerializedBackup,
} from '../core/backup/index.ts';
import type { ExportFile } from '../core/exports/index.ts';
import type { PrivacyCategory, PrivacyStrength } from '../core/privacy/screen.ts';
import type { BackupFile, Clock, Hasher, ItemType } from '../core/types.ts';
import type { PnssfDatabase } from '../storage/schema.ts';
import { readExportSnapshot, type ExportSnapshot } from './export-snapshot.ts';

export type BackupFailureReason =
  | 'invalid-app-version'
  | 'read-failed'
  | 'invalid-timestamp'
  | 'not-representable'
  | 'checksum-failed'
  | 'integrity-check-failed'
  | 'download-failed';

export type BackupOutcome =
  | {
      /** The browser was asked to download the file. Whether it was saved cannot be observed. */
      kind: 'download-started';
      fileName: string;
      byteLength: number;
      counts: Record<ItemType, number>;
      itemCount: number;
      storeRevision: number | null;
    }
  | {
      kind: 'refused-privacy';
      field: string;
      itemId: string | null;
      category: PrivacyCategory;
      strength: PrivacyStrength;
    }
  | {
      kind: 'refused-identifier';
      field: string;
      itemId: string | null;
      reason: 'format' | 'missing' | 'relationship' | 'malformed';
    }
  | { kind: 'refused-size'; byteLength: number; limitBytes: number }
  | { kind: 'failed'; reason: BackupFailureReason };

export interface BackupServiceDependencies {
  openDatabase: () => Promise<PnssfDatabase>;
  clock: Clock;
  hasher: Hasher;
  download: (file: ExportFile) => void;
  /** The application version, from the build metadata (src/app-version.ts). */
  appVersion: string;
  /** May only lower the 20,000,000-byte limit (used by tests); a higher value is ignored. */
  maxBytes?: number;
}

export interface BackupService {
  createBackup(): Promise<BackupOutcome>;
}

/** Major.minor.patch with an optional pre-release and build part, at most 64 characters. */
const APP_VERSION =
  /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,32})?(?:\+[0-9A-Za-z.-]{1,32})?$/;

export const BACKED_UP_STORES = [
  'batches',
  'cases',
  'importReports',
  'validationRuns',
  'findings',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'reviewerComments',
  'decisionEntries',
] as const;

export function createBackupService(deps: BackupServiceDependencies): BackupService {
  const limitBytes = effectiveBackupLimit(deps.maxBytes);
  const failed = (reason: BackupFailureReason): BackupOutcome => ({ kind: 'failed', reason });

  async function createBackup(): Promise<BackupOutcome> {
    if (!APP_VERSION.test(deps.appVersion)) return failed('invalid-app-version');
    // 2. One read-only snapshot of every backed-up store.
    let snapshot: ExportSnapshot<(typeof BACKED_UP_STORES)[number]>;
    try {
      snapshot = await readExportSnapshot(await deps.openDatabase(), BACKED_UP_STORES);
    } catch {
      return failed('read-failed');
    }
    // 3. Timestamp and file name.
    const exportedAt = deps.clock.nowUtc();
    const fileName = backupFileName(exportedAt);
    if (fileName === null) return failed('invalid-timestamp');
    // 4 and 5. Sections, then the privacy and identifier gate. Nothing is redacted.
    const sections = buildBackupSections(snapshot.stores);
    const refusal = screenBackupSections(sections);
    if (refusal !== null) {
      return refusal.kind === 'privacy'
        ? {
            kind: 'refused-privacy',
            field: refusal.field,
            itemId: refusal.itemId,
            category: refusal.category,
            strength: refusal.strength,
          }
        : {
            kind: 'refused-identifier',
            field: refusal.field,
            itemId: refusal.itemId,
            reason: refusal.reason,
          };
    }
    // 6. Canonical JSON (before JSON.stringify) and checksum.
    let canonical: string;
    try {
      canonical = canonicalJson(sections);
    } catch {
      return failed('not-representable');
    }
    let checksum: string;
    try {
      checksum = await sha256OfCanonical(canonical, deps.hasher);
    } catch {
      return failed('checksum-failed');
    }
    // 7. Assemble, serialize, and check the UTF-8 size before any Blob exists.
    let text: string;
    let file: BackupFile;
    try {
      file = assembleBackupFile({ appVersion: deps.appVersion, exportedAt, sections, checksum });
      text = serializeBackupFile(file);
    } catch {
      return failed('not-representable');
    }
    const byteLength = utf8ByteLength(text);
    if (byteLength > limitBytes) return { kind: 'refused-size', byteLength, limitBytes };
    // 8. The text must be exactly the file that was hashed, with a checksum that still matches.
    if (!(await verifySerializedBackup(text, file, deps.hasher))) {
      return failed('integrity-check-failed');
    }
    // 9. Hand the finished file to the browser download.
    try {
      deps.download({ fileName, text, mediaType: BACKUP_MEDIA_TYPE });
    } catch {
      return failed('download-failed');
    }
    const counts = countBackupItems(sections);
    return {
      kind: 'download-started',
      fileName,
      byteLength,
      counts,
      itemCount: Object.values(counts).reduce((sum, n) => sum + n, 0),
      storeRevision: snapshot.storeRevision,
    };
  }

  return Object.freeze({ createBackup });
}
