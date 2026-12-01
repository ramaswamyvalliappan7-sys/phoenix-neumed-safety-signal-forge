// Helpers and a real-data fixture for the backup tests (task 21.1). All data is synthetic.
//
// backupFixture imports the shipped Duplicate_Sample_Set and the privacy-example sample file with
// the real ImportService, runs the real validation, three real Screening_Runs (two batch scope and
// one full scope), records one real Review_Disposition and one Reviewer_Comment, all through the
// real services with fake-indexeddb. Identifiers come from the sequential test generator, so they
// have the exact production shape (`<prefix>_<UUIDv4>`).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BackupFile, Hasher, IsoUtc, StoredCase } from '../../src/core/types.ts';
import type { ExportFile } from '../../src/core/exports/index.ts';
import { createBackupService, type BackupService } from '../../src/services/backup-service.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { commentForm, commentHarness } from './comments.ts';
import { createRecordingHasher } from './fakes.ts';
import { REFERENCE_DATE, fakeFile, importHarness } from './import.ts';
import { RATIONALE_OK, reviewHarness } from './review.ts';
import { screeningHarness } from './screening.ts';
import { validationHarness } from './validation.ts';

export const T_BACKUP = '2026-11-08T09:10:11.123Z';
export const T_BACKUP_STAMP = '20261108T091011123Z';
export const BACKUP_FILE_NAME = `pnssf_backup_${T_BACKUP_STAMP}.json`;
export const TEST_APP_VERSION = '0.1.0';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function sample(name: string): Uint8Array {
  return new Uint8Array(readFileSync(path.join(root, 'public/samples', name)));
}

export interface BackupHarness {
  service: BackupService;
  downloads: ExportFile[];
}

export function backupHarness(
  db: PnssfDatabase,
  options: {
    download?: (file: ExportFile) => void;
    hasher?: Hasher;
    maxBytes?: number;
    appVersion?: string;
    nowUtc?: string;
    openDatabase?: () => Promise<PnssfDatabase>;
  } = {},
): BackupHarness {
  const downloads: ExportFile[] = [];
  const service = createBackupService({
    openDatabase: options.openDatabase ?? (() => Promise.resolve(db)),
    clock: { nowUtc: () => (options.nowUtc ?? T_BACKUP) as IsoUtc },
    hasher: options.hasher ?? createRecordingHasher(),
    download:
      options.download ??
      ((file) => {
        downloads.push(file);
      }),
    appVersion: options.appVersion ?? TEST_APP_VERSION,
    ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
  });
  return { service, downloads };
}

/** Parses a downloaded backup and returns it. */
export function parseBackup(file: ExportFile): BackupFile {
  return JSON.parse(file.text) as BackupFile;
}

export interface BackupFixture {
  cases: StoredCase[];
}

/** Fills every one of the ten backed-up stores with real, production-shaped data. */
export async function backupFixture(db: PnssfDatabase): Promise<BackupFixture> {
  const first = await importHarness(db, { idStart: 0x1000 }).service.importCaseFile({
    file: fakeFile(
      'duplicate-sample-set-1-first-import.csv',
      sample('duplicate-sample-set-1-first-import.csv'),
    ),
    referenceDate: REFERENCE_DATE,
  });
  await screeningHarness(db, { idStart: 0x100000 }).service.screenAfterImport(first);
  const second = await importHarness(db, { idStart: 0x5000 }).service.importCaseFile({
    file: fakeFile(
      'duplicate-sample-set-2-second-import.csv',
      sample('duplicate-sample-set-2-second-import.csv'),
    ),
    referenceDate: REFERENCE_DATE,
  });
  await screeningHarness(db, { idStart: 0x110000 }).service.screenAfterImport(second);
  await importHarness(db, { idStart: 0x9000 }).service.importCaseFile({
    file: fakeFile(
      'intake-sample-2-privacy-examples.csv',
      sample('intake-sample-2-privacy-examples.csv'),
    ),
    referenceDate: REFERENCE_DATE,
  });
  await validationHarness(db, { idStart: 0x300000 }).service.validateAllCases({
    referenceDate: REFERENCE_DATE,
  });
  const full = await screeningHarness(db, { idStart: 0x120000 }).service.startFullScreeningRun();
  if (full.kind !== 'committed') throw new Error(`fixture full run not committed: ${full.kind}`);
  const pairs = await db.getAll('candidatePairs');
  const listed = pairs.find((pair) => pair.listed && pair.runId === full.run.screeningRunId);
  if (listed === undefined) throw new Error('fixture has no listed pair in the full run');
  const reviewed = await reviewHarness(db).service.submitDisposition({
    target: { runId: listed.runId, pairKey: listed.pairKey },
    form: {
      disposition: 'Potential duplicate',
      reviewerIdentity: 'Reviewer B (demo), drug safety physician',
      rationale: RATIONALE_OK,
    },
  });
  if (reviewed.kind !== 'committed') throw new Error('fixture review not committed');
  const cases = await db.getAll('cases');
  const firstCase = cases[0];
  if (firstCase === undefined) throw new Error('fixture stored no case');
  const commented = await commentHarness(db).service.submitComment({
    recordId: firstCase.recordId,
    form: commentForm(),
  });
  if (commented.kind !== 'committed') throw new Error('fixture comment not committed');
  return { cases };
}
