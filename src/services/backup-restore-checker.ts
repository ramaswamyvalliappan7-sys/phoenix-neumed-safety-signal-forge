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
//
// checkReplacement (owner-authorised recovery; docs/restore-replace.md) runs the SAME validator
// stages, but validates the file against an EMPTY index that carries the real Store_Revision:
// because a replacement keeps no stored item, every reference in the file (cases, runs,
// configurations, import reports) must resolve inside the file itself. The same single read-only
// snapshot gives the counts of what is stored now, so the preview's "current" counts and the
// plan's startRevision describe exactly the same stored state. The plan then holds every item of
// the file. It also only reads; the replacement itself is runWrite('backup-replace').
import {
  BACKUP_ITEM_TYPES,
  buildStoreSnapshotIndex,
  countBackupItems,
  planRestore,
  singleRefusal,
  STORE_OF_ITEM_TYPE,
  validateBackup,
  type BackupInput,
  type BackupStoreRows,
  type ReplacementCheck,
} from '../core/backup/index.ts';
import type { RestoreCheck } from '../core/backup/index.ts';
import { verifyScreeningConfigEnvelope } from '../storage/screening-configs.ts';
import type { ConfigurationVersion, Hasher, ItemType } from '../core/types.ts';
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

export interface BackupReplacementChecker {
  checkReplacement(input: BackupInput): Promise<ReplacementCheck>;
}

const UNEXPECTED =
  'The backup could not be checked because of an unexpected problem. Nothing was stored.';

function emptyRows(): BackupStoreRows {
  const rows: Record<string, unknown[]> = {};
  for (const type of BACKUP_ITEM_TYPES) rows[STORE_OF_ITEM_TYPE[type]] = [];
  return rows as unknown as BackupStoreRows;
}

export function createBackupRestoreChecker(
  deps: BackupRestoreCheckerDependencies,
): BackupRestoreChecker & BackupReplacementChecker {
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

  async function checkReplacementUnguarded(input: BackupInput): Promise<ReplacementCheck> {
    let current: Record<ItemType, number> | null = null;
    const validation = await validateBackup(input, {
      hasher: deps.hasher,
      ...(deps.maxBytes === undefined ? {} : { maxBytes: deps.maxBytes }),
      verifyConfigEnvelope: async (envelope) =>
        (await verifyScreeningConfigEnvelope(envelope, deps.hasher)).ok,
      loadExisting: async () => {
        const snapshot = await readExportSnapshot(await deps.openDatabase(), BACKED_UP_STORES);
        const counts = {} as Record<ItemType, number>;
        const stores = snapshot.stores as unknown as Record<string, readonly unknown[]>;
        for (const type of BACKUP_ITEM_TYPES) {
          counts[type] = stores[STORE_OF_ITEM_TYPE[type]]?.length ?? 0;
        }
        current = counts;
        // Nothing stored is kept by a replacement, so the file must be complete on its own.
        return buildStoreSnapshotIndex(emptyRows(), snapshot.storeRevision);
      },
    });
    if (!validation.ok) return validation;
    if (current === null) return singleRefusal('store', 'unexpected-error', UNEXPECTED);
    const proposed = countBackupItems(validation.backup.file.sections);
    if (proposed.batch === 0 || proposed.case === 0) {
      return singleRefusal(
        'counts',
        'empty-backup',
        'The backup file holds no import batch or no case, so it cannot replace the stored data. Nothing was changed.',
      );
    }
    const planned = planRestore(validation.backup, validation.backup.snapshot, {
      activeConfigurationVersion: deps.activeConfigurationVersion ?? null,
    });
    if (!planned.ok) return planned;
    // Every item of the file must be in the plan: nothing is silently left out or deduplicated.
    for (const type of BACKUP_ITEM_TYPES) {
      const store = STORE_OF_ITEM_TYPE[type];
      const inPlan = planned.plan.adds
        .filter((add) => add.store === store)
        .reduce((n, add) => n + add.items.length, 0);
      if (inPlan !== proposed[type]) return singleRefusal('store', 'unexpected-error', UNEXPECTED);
    }
    const preview = Object.freeze({
      current: Object.freeze({ ...(current as Record<ItemType, number>) }),
      proposed: Object.freeze({ ...proposed }),
      restoredConfigsForReferenceOnly: Object.freeze([
        ...planned.preview.restoredConfigsForReferenceOnly,
      ]) as ConfigurationVersion[],
    });
    return { ok: true, preview, plan: planned.plan };
  }
  /** Any unexpected exception becomes a fixed, value-free refusal; nothing is stored. */
  async function checkReplacement(input: BackupInput): Promise<ReplacementCheck> {
    try {
      return await checkReplacementUnguarded(input);
    } catch {
      return singleRefusal('store', 'unexpected-error', UNEXPECTED);
    }
  }
  return Object.freeze({ check, checkReplacement });
}
