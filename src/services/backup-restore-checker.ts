// Restore checker (task 22.1; design 9.2 steps 1 to 10; ADS-19.1 to ADS-19.4, ADS-19.6 to ADS-19.8).
//
// Runs the Backup_Validator and planRestore on one selected file and returns a refusal or a
// Restore_Preview with its plan. It only READS the Local_Store: the existing items and the
// Store_Revision come from ONE read-only transaction (readExportSnapshot), taken only when the
// earlier stages (size, JSON, schema, version, checksum, counts) have passed. It never calls
// runWrite, never asks for the writer lock, never writes an operation marker, never changes the
// Store_Revision, and uses no network, so it works in a Read_Only_Tab and offline.
//
// Task 22.2 owns the confirmation step and the commit. The plan's startRevision is the revision of
// the snapshot; the commit must still pass the Stale_Write check of runWrite.
import {
  buildStoreSnapshotIndex,
  planRestore,
  singleRefusal,
  validateBackup,
  type BackupInput,
} from '../core/backup/index.ts';
import type { RestoreCheck } from '../core/backup/index.ts';
import { verifyScreeningConfigEnvelope } from '../storage/screening-configs.ts';
import type { ConfigurationVersion, Hasher } from '../core/types.ts';
import type { PnssfDatabase } from '../storage/schema.ts';
import { BACKED_UP_STORES } from './backup-service.ts';
import { readExportSnapshot } from './export-snapshot.ts';

export interface BackupRestoreCheckerDependencies {
  openDatabase: () => Promise<PnssfDatabase>;
  hasher: Hasher;
  /** The Configuration_Version in use, when known (restored configurations are reference only). */
  activeConfigurationVersion?: ConfigurationVersion | null;
  /** May only lower the 20,000,000-byte limit (used by tests). */
  maxBytes?: number;
}

export interface BackupRestoreChecker {
  check(input: BackupInput): Promise<RestoreCheck>;
}

export function createBackupRestoreChecker(
  deps: BackupRestoreCheckerDependencies,
): BackupRestoreChecker {
  async function checkUnguarded(input: BackupInput): Promise<RestoreCheck> {
    const validation = await validateBackup(input, {
      hasher: deps.hasher,
      ...(deps.maxBytes === undefined ? {} : { maxBytes: deps.maxBytes }),
      verifyConfigEnvelope: async (envelope) =>
        (await verifyScreeningConfigEnvelope(envelope, deps.hasher)).ok,
      loadExisting: async () => {
        const snapshot = await readExportSnapshot(await deps.openDatabase(), BACKED_UP_STORES);
        return buildStoreSnapshotIndex(snapshot.stores, snapshot.storeRevision);
      },
    });
    if (!validation.ok) return validation;
    return planRestore(validation.backup, validation.backup.snapshot, {
      activeConfigurationVersion: deps.activeConfigurationVersion ?? null,
    });
  }
  /** Any unexpected exception becomes a fixed, value-free refusal; nothing is stored. */
  async function check(input: BackupInput): Promise<RestoreCheck> {
    try {
      return await checkUnguarded(input);
    } catch {
      return singleRefusal(
        'store',
        'unexpected-error',
        'The backup could not be checked because of an unexpected problem. Nothing was stored.',
      );
    }
  }
  return Object.freeze({ check });
}
