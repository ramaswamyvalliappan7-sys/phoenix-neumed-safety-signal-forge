// Helpers for the restore-check tests (task 22.1). All data is synthetic.
//
// buildRealBackup runs the real services once (imports, validation, screening, review, comment, and
// the real BackupService) in a private fake-indexeddb factory and caches the file text. Every test
// then seeds its own fresh store directly from that file (a TEST harness; the application only
// writes through runWrite), so each test controls exactly what the Local_Store already holds.
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { vi } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { countBackupItems } from '../../src/core/backup/index.ts';
import type { BackupFile, Hasher, ItemType } from '../../src/core/types.ts';
import { createBackupRestoreChecker } from '../../src/services/backup-restore-checker.ts';
import { openPnssfDatabase, type PnssfDatabase } from '../../src/storage/index.ts';
import { backupFixture, backupHarness } from './backup.ts';

export const nodeHasher: Hasher = {
  sha256Hex: (text) => Promise.resolve(createHash('sha256').update(text, 'utf8').digest('hex')),
};

let cached: string | undefined;
/** The text of a real, valid Task 21.1 backup (built once per test file). */
export async function buildRealBackup(): Promise<string> {
  if (cached !== undefined) return cached;
  const previous = globalThis.indexedDB;
  vi.stubGlobal('indexedDB', new IDBFactory());
  const db = await openPnssfDatabase();
  try {
    await backupFixture(db);
    const { service, downloads } = backupHarness(db);
    const outcome = await service.createBackup();
    if (outcome.kind !== 'download-started') throw new Error(`fixture backup: ${outcome.kind}`);
    const file = downloads[0];
    if (file === undefined) throw new Error('fixture backup: no download');
    cached = file.text;
  } finally {
    db.close();
    vi.stubGlobal('indexedDB', previous);
  }
  return cached;
}

export function parsedBackup(text: string): BackupFile {
  return JSON.parse(text) as BackupFile;
}

/** Recomputes the checksum (and, unless disabled, the counts) after a deliberate change. */
export function resign(file: BackupFile, options: { counts?: boolean } = {}): BackupFile {
  if (options.counts !== false) file.counts = countBackupItems(file.sections);
  file.checksum.value = createHash('sha256')
    .update(canonicalJson(file.sections), 'utf8')
    .digest('hex');
  return file;
}

export function sectionArray(file: BackupFile, type: ItemType): Record<string, unknown>[] {
  const s = file.sections;
  const map = {
    batch: s.sourceData.batches,
    case: s.sourceData.cases,
    importReport: s.ruleOutput.importReports,
    validationRun: s.ruleOutput.validationRuns,
    finding: s.ruleOutput.findings,
    screeningConfig: s.ruleOutput.screeningConfigs,
    screeningRun: s.ruleOutput.screeningRuns,
    candidatePair: s.ruleOutput.candidatePairs,
    reviewerComment: s.humanComments.reviewerComments,
    decisionEntry: s.reviewDispositions.decisionEntries,
  } as unknown as Record<ItemType, Record<string, unknown>[]>;
  return map[type];
}

const STORE_OF: Readonly<Record<ItemType, string>> = {
  batch: 'batches',
  case: 'cases',
  importReport: 'importReports',
  validationRun: 'validationRuns',
  finding: 'findings',
  screeningConfig: 'screeningConfigs',
  screeningRun: 'screeningRuns',
  candidatePair: 'candidatePairs',
  reviewerComment: 'reviewerComments',
  decisionEntry: 'decisionEntries',
};
export const ITEM_TYPES = Object.keys(STORE_OF) as ItemType[];

/** Test harness: puts the items of `file` into a fresh store, except those `skip` selects. */
export async function seedStore(
  db: PnssfDatabase,
  file: BackupFile,
  options: {
    revision?: number;
    skip?: (type: ItemType, item: Record<string, unknown>) => boolean;
  } = {},
): Promise<void> {
  const stores = Object.values(STORE_OF);
  const tx = db.transaction([...stores, 'meta'] as never[], 'readwrite') as unknown as {
    objectStore: (name: string) => {
      add: (v: unknown) => Promise<unknown>;
      put: (v: unknown) => Promise<unknown>;
    };
    done: Promise<void>;
  };
  for (const type of ITEM_TYPES) {
    for (const item of sectionArray(file, type)) {
      if (options.skip?.(type, item) === true) continue;
      await tx.objectStore(STORE_OF[type]).add(item);
    }
  }
  await tx.objectStore('meta').put({ key: 'storeRevision', value: options.revision ?? 7 });
  await tx.done;
}

export function checkerFor(db: PnssfDatabase, extra: { maxBytes?: number } = {}) {
  return createBackupRestoreChecker({
    openDatabase: () => Promise.resolve(db),
    hasher: nodeHasher,
    ...extra,
  });
}

/** The listed secret strings that appear anywhere in the serialized value. */
export function leaks(value: unknown, secrets: readonly string[]): string[] {
  const text = JSON.stringify(value);
  return secrets.filter((s) => text.includes(s));
}
