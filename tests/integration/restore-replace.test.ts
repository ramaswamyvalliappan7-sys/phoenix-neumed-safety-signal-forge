// @vitest-environment node
// Replace local demonstration dataset from backup (owner-authorised recovery; docs/restore-replace.md)
// versus Add missing records from backup, on the real failure scenario of the demonstration:
// - the Local_Store holds an INCORRECT state: 20 cases in 3 import batches (the second
//   Duplicate_Sample_Set file was imported twice), with screening runs, a validation run, a review
//   decision, and a human comment that do not belong to the intended dataset;
// - a valid Local_Backup holds the INTENDED state: 18 cases in 2 import batches with validation,
//   screening, a recorded review decision, and a human comment.
// Both states are built once with the real services (fake-indexeddb, private factories) and copied
// into each test's own fresh store by a test harness. All data is synthetic.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BACKUP_ITEM_TYPES } from '../../src/core/backup/index.ts';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { currentDisposition, historyFor } from '../../src/core/decisions/index.ts';
import type {
  BackupFile,
  DecisionEntry,
  ItemType,
  ReadOnlyReason,
  TabRole,
} from '../../src/core/types.ts';
import { createBackupRestoreChecker } from '../../src/services/backup-restore-checker.ts';
import { createRestoreService, type RestoreOutcome } from '../../src/services/restore-service.ts';
import {
  createRunWrite,
  openPnssfDatabase,
  type PnssfDatabase,
  type WriterRole,
} from '../../src/storage/index.ts';
import type { PnssfStoreName } from '../../src/storage/schema.ts';
import { backupHarness } from '../support/backup.ts';
import { commentForm, commentHarness } from '../support/comments.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import { REFERENCE_DATE, fakeFile, importHarness } from '../support/import.ts';
import { RATIONALE_OK, reviewHarness } from '../support/review.ts';
import { nodeHasher, parsedBackup, resign, sectionArray } from '../support/restore.ts';
import { screeningHarness } from '../support/screening.ts';
import { ALL_STORES, withFreshIndexedDb } from '../support/storage.ts';
import { validationHarness } from '../support/validation.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 240_000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const D1 = 'duplicate-sample-set-1-first-import.csv';
const D2 = 'duplicate-sample-set-2-second-import.csv';
const STORE: Readonly<Record<ItemType, PnssfStoreName>> = {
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

afterEach(() => {
  vi.restoreAllMocks();
});

function sampleText(name: string): string {
  return readFileSync(path.join(root, 'public/samples', name), 'utf8');
}

type Dump = Record<PnssfStoreName, unknown[]>;

async function dump(db: PnssfDatabase): Promise<Dump> {
  const entries = await Promise.all(ALL_STORES.map(async (s) => [s, await db.getAll(s)] as const));
  return Object.fromEntries(entries) as Dump;
}
/** Every stored record of every store (including meta and operation markers) as exact canonical text. */
async function logical(db: PnssfDatabase): Promise<Record<string, string[]>> {
  const d = await dump(db);
  return Object.fromEntries(
    ALL_STORES.map((s) => [s, d[s].map((v) => canonicalJson(v)).sort()] as const),
  );
}
/** The ten backed-up stores only, as exact canonical text. */
async function dataOf(db: PnssfDatabase): Promise<Record<ItemType, string[]>> {
  const out = {} as Record<ItemType, string[]>;
  for (const type of BACKUP_ITEM_TYPES) {
    out[type] = ((await db.getAll(STORE[type])) as unknown[]).map((v) => canonicalJson(v)).sort();
  }
  return out;
}
function fileData(file: BackupFile): Record<ItemType, string[]> {
  const out = {} as Record<ItemType, string[]>;
  for (const type of BACKUP_ITEM_TYPES) {
    out[type] = sectionArray(file, type)
      .map((v) => canonicalJson(v))
      .sort();
  }
  return out;
}
async function revisionOf(db: PnssfDatabase): Promise<unknown> {
  return (await db.get('meta', 'storeRevision'))?.value;
}

/** Runs `build` against a new database in a private factory and returns all of its stores. */
async function buildPrivately<T>(build: (db: PnssfDatabase) => Promise<T>): Promise<[Dump, T]> {
  const previous = globalThis.indexedDB;
  vi.stubGlobal('indexedDB', new IDBFactory());
  const db = await openPnssfDatabase();
  try {
    const result = await build(db);
    return [await dump(db), result];
  } finally {
    db.close();
    vi.stubGlobal('indexedDB', previous);
  }
}

async function importAndScreen(
  db: PnssfDatabase,
  name: string,
  idStart: number,
  screenStart: number,
): Promise<void> {
  // No `db` dependency: this harness has no repeated-content check, so the accidental repeat of the
  // demonstration can be reproduced (the application itself would warn and ask first).
  const imported = await importHarness(db, { idStart }).service.importCaseFile({
    file: fakeFile(name, sampleText(name)),
    referenceDate: REFERENCE_DATE,
  });
  if (imported.kind !== 'committed') throw new Error(`fixture import: ${imported.kind}`);
  const screened = await screeningHarness(db, { idStart: screenStart }).service.screenAfterImport(
    imported,
  );
  if (screened.kind !== 'committed') throw new Error(`fixture screening: ${screened.kind}`);
}

async function reviewAndComment(
  db: PnssfDatabase,
  ids: { full: number; validation: number; review: number; comment: number },
  reviewer: string,
): Promise<void> {
  await validationHarness(db, { idStart: ids.validation }).service.validateAllCases({
    referenceDate: REFERENCE_DATE,
  });
  const full = await screeningHarness(db, { idStart: ids.full }).service.startFullScreeningRun();
  if (full.kind !== 'committed') throw new Error(`fixture full run: ${full.kind}`);
  const pairs = await db.getAll('candidatePairs');
  const listed = pairs.find((p) => p.listed && p.runId === full.run.screeningRunId);
  if (listed === undefined) throw new Error('fixture: no listed pair');
  const reviewed = await reviewHarness(db, { idStart: ids.review }).service.submitDisposition({
    target: { runId: listed.runId, pairKey: listed.pairKey },
    form: {
      disposition: 'Potential duplicate',
      reviewerIdentity: reviewer,
      rationale: RATIONALE_OK,
    },
  });
  if (reviewed.kind !== 'committed') throw new Error('fixture review not committed');
  const [firstCase] = await db.getAll('cases');
  if (firstCase === undefined) throw new Error('fixture: no case');
  const commented = await commentHarness(db, { idStart: ids.comment }).service.submitComment({
    recordId: firstCase.recordId,
    form: commentForm(),
  });
  if (commented.kind !== 'committed') throw new Error('fixture comment not committed');
}

let incorrect: Dump;
let backupText: string;
let backupFile: BackupFile;

beforeAll(async () => {
  // Intended dataset: D1 + D2 once each = 18 cases in 2 batches, reviewed; then a real backup.
  [, backupText] = await buildPrivately(async (db) => {
    await importAndScreen(db, D1, 0x1000, 0x100000);
    await importAndScreen(db, D2, 0x5000, 0x110000);
    await reviewAndComment(
      db,
      { full: 0x120000, validation: 0x300000, review: 0x200000, comment: 0x400000 },
      'Reviewer B (demo), drug safety physician',
    );
    const { service, downloads } = backupHarness(db);
    const outcome = await service.createBackup();
    if (outcome.kind !== 'download-started') throw new Error(`fixture backup: ${outcome.kind}`);
    const file = downloads[0];
    if (file === undefined) throw new Error('fixture backup: no download');
    return file.text;
  });
  backupFile = parsedBackup(backupText);
  // Incorrect dataset in another browser profile: other identifiers, D2 imported twice = 20 cases
  // in 3 batches, with its own runs, a decision, and a comment that must not survive replacement.
  [incorrect] = await buildPrivately(async (db) => {
    await importAndScreen(db, D1, 0x2000, 0x130000);
    await importAndScreen(db, D2, 0x6000, 0x140000);
    await importAndScreen(db, D2, 0x7000, 0x150000);
    await reviewAndComment(
      db,
      { full: 0x160000, validation: 0x310000, review: 0x210000, comment: 0x410000 },
      'Reviewer A (demo), drug safety physician',
    );
  });
}, TIMEOUT_MS);

/** Test harness: copies a built state, every store including meta and markers, into `db`. */
async function seed(db: PnssfDatabase, state: Dump): Promise<void> {
  const tx = db.transaction([...ALL_STORES], 'readwrite') as unknown as {
    objectStore: (name: string) => { put: (v: unknown) => Promise<unknown> };
    done: Promise<void>;
  };
  for (const store of ALL_STORES) {
    for (const item of state[store]) await tx.objectStore(store).put(item);
  }
  await tx.done;
}

interface Rig {
  db: PnssfDatabase;
  service: ReturnType<typeof createRestoreService>;
  writer: { role: TabRole; reason: ReadOnlyReason | null };
  notified: [number, string][];
}
async function rig(): Promise<Rig> {
  const db = await fresh.open();
  await seed(db, incorrect);
  const writer = { role: 'writer' as TabRole, reason: null as ReadOnlyReason | null };
  const role: WriterRole = { role: () => writer.role, readOnlyReason: () => writer.reason };
  const notified: [number, string][] = [];
  const checker = createBackupRestoreChecker({
    openDatabase: () => Promise.resolve(db),
    hasher: nodeHasher,
  });
  const runWrite = createRunWrite({
    db,
    writer: role,
    clock: createFixedStepClock('2026-11-09T08:00:00.000Z', 1000),
    ids: createSequentialIdGenerator(0x700000),
    tabSession: 'tab_demo_replace',
    onCommitted: (revision, kind) => {
      notified.push([revision, kind]);
    },
  });
  const service = createRestoreService({
    checker,
    replacementChecker: checker,
    runWrite,
    writer: role,
    hasher: nodeHasher,
  });
  return { db, service, writer, notified };
}
function readyReplacement(result: Awaited<ReturnType<Rig['service']['previewReplacement']>>) {
  if (result.kind !== 'ready') {
    throw new Error(
      `expected a ready replacement preview, got ${result.kind} ${JSON.stringify(result)}`,
    );
  }
  return result;
}
function replaced(outcome: RestoreOutcome) {
  if (outcome.kind !== 'replaced')
    throw new Error(`expected replaced, got ${JSON.stringify(outcome)}`);
  return outcome;
}
function textOf(file: BackupFile): string {
  return JSON.stringify(file);
}

describe('fixtures: the demonstration failure scenario', () => {
  it('the Local_Store holds 20 cases in 3 batches; the backup holds 18 cases in 2 batches with review history', () => {
    expect(incorrect.cases).toHaveLength(20);
    expect(incorrect.batches).toHaveLength(3);
    expect(incorrect.decisionEntries).toHaveLength(1);
    expect(backupFile.counts.case).toBe(18);
    expect(backupFile.counts.batch).toBe(2);
    expect(backupFile.counts.decisionEntry).toBe(1);
    expect(backupFile.counts.reviewerComment).toBe(1);
    expect(backupFile.counts.validationRun).toBeGreaterThan(0);
    expect(backupFile.counts.screeningRun).toBe(3);
    // The two datasets share no identifier: they come from separate browser profiles.
    const stored = new Set((incorrect.cases as { recordId: string }[]).map((c) => c.recordId));
    for (const c of backupFile.sections.sourceData.cases)
      expect(stored.has(c.recordId)).toBe(false);
  });
});

describe('Add missing records from backup (additive mode, unchanged)', () => {
  it(
    'previews stored-now and added counts and, when confirmed, keeps the accidental import',
    async () => {
      const { db, service } = await rig();
      const preview = await service.preview(backupText);
      if (preview.kind !== 'ready') throw new Error(preview.kind);
      expect(preview.preview.storedItems.case).toBe(20);
      expect(preview.preview.storedItems.batch).toBe(3);
      expect(preview.preview.newItems.case).toBe(18);
      expect(preview.preview.newItems.batch).toBe(2);
      const before = await dataOf(db);
      const outcome = await service.confirm({ previewId: preview.previewId, confirmed: true });
      expect(outcome.kind).toBe('committed');
      // Additive restore cannot remove anything: both datasets now sit side by side.
      const after = await dataOf(db);
      expect(after.case).toHaveLength(38);
      expect(after.batch).toHaveLength(5);
      for (const type of BACKUP_ITEM_TYPES) {
        for (const item of before[type]) expect(after[type]).toContain(item);
      }
    },
    TIMEOUT_MS,
  );
  it(
    'an additive confirmation never confirms a replacement preview, and the reverse',
    async () => {
      const { db, service } = await rig();
      const before = await logical(db);
      const replacement = readyReplacement(await service.previewReplacement(backupText));
      expect(await service.confirm({ previewId: replacement.previewId, confirmed: true })).toEqual({
        kind: 'refused',
        reason: 'wrong-mode',
      });
      const additive = await service.preview(backupText);
      if (additive.kind !== 'ready') throw new Error(additive.kind);
      expect(
        await service.confirmReplacement({ previewId: additive.previewId, typed: 'REPLACE' }),
      ).toEqual({ kind: 'refused', reason: 'wrong-mode' });
      expect(await logical(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );
});

describe('Replace local demonstration dataset from backup', () => {
  it(
    'previews the current and proposed counts and changes nothing',
    async () => {
      const { db, service } = await rig();
      const before = await logical(db);
      const result = readyReplacement(await service.previewReplacement(backupText));
      expect(result.preview.current.case).toBe(20);
      expect(result.preview.current.batch).toBe(3);
      expect(result.preview.proposed.case).toBe(18);
      expect(result.preview.proposed.batch).toBe(2);
      for (const type of BACKUP_ITEM_TYPES) {
        expect(result.preview.current[type]).toBe(incorrect[STORE[type]].length);
        expect(result.preview.proposed[type]).toBe(backupFile.counts[type]);
      }
      expect(await logical(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    'when confirmed with REPLACE, stores exactly the backup dataset in one commit',
    async () => {
      const { db, service, notified } = await rig();
      const markersBefore = (await db.getAll('operations')).map((m) => canonicalJson(m)).sort();
      const revisionBefore = (await revisionOf(db)) as number;
      const preview = readyReplacement(await service.previewReplacement(backupText));
      const outcome = replaced(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      );
      expect(outcome.removed.case).toBe(20);
      expect(outcome.removed.batch).toBe(3);
      expect(outcome.stored.case).toBe(18);
      expect(outcome.stored.batch).toBe(2);
      expect(outcome.revision).toBe(revisionBefore + 1);
      expect(notified).toEqual([[revisionBefore + 1, 'backup-replace']]);

      // Exactly the backup dataset: every item byte-for-byte at the record level, and nothing else.
      // No old batch, orphan case, stale screening run, candidate pair, finding, decision, or comment.
      expect(await dataOf(db)).toEqual(fileData(backupFile));
      const oldIds = new Set<string>();
      for (const store of ALL_STORES) {
        for (const item of incorrect[store]) oldIds.add(canonicalJson(item));
      }
      // The bundled screening configuration is the same item in both datasets; every other stored
      // item comes from the backup and none from the earlier dataset.
      for (const type of BACKUP_ITEM_TYPES.filter((t) => t !== 'screeningConfig')) {
        for (const text of (await dataOf(db))[type]) expect(oldIds.has(text), type).toBe(false);
      }
      // Every case belongs to a stored batch; every pair, decision, and comment refers to stored cases.
      const cases = await db.getAll('cases');
      const batchIds = new Set((await db.getAll('batches')).map((b) => b.batchId));
      const recordIds = new Set(cases.map((c) => c.recordId));
      for (const c of cases) expect(c.batchId !== undefined && batchIds.has(c.batchId)).toBe(true);
      for (const p of await db.getAll('candidatePairs')) {
        expect(recordIds.has(p.lowerId) && recordIds.has(p.higherId)).toBe(true);
      }
      for (const e of await db.getAll('decisionEntries')) {
        expect(e.recordIds.every((id) => recordIds.has(id))).toBe(true);
      }
      for (const c of await db.getAll('reviewerComments'))
        expect(recordIds.has(c.recordId)).toBe(true);

      // The backup's review decision keeps its identifier, timestamp, reviewer, and disposition.
      const stored = (await db.getAll('decisionEntries')) as DecisionEntry[];
      const fromFile = backupFile.sections.reviewDispositions.decisionEntries as DecisionEntry[];
      expect(stored).toEqual(fromFile);
      const [entry] = fromFile;
      if (entry === undefined) throw new Error('no entry');
      expect(currentDisposition(historyFor(entry.pairKey, stored))).toEqual(
        currentDisposition(historyFor(entry.pairKey, fromFile)),
      );

      // Markers: all earlier markers are kept unchanged; one committed 'backup-replace' marker is added.
      const markersAfter = await db.getAll('operations');
      const newMarkers = markersAfter.filter((m) => !markersBefore.includes(canonicalJson(m)));
      expect(newMarkers).toHaveLength(1);
      expect(newMarkers[0]).toMatchObject({ kind: 'backup-replace', status: 'committed' });
      expect(markersAfter).toHaveLength(markersBefore.length + 1);
      // meta keeps its schema version; reserved stores stay empty.
      expect(await db.get('meta', 'schemaVersion')).toEqual({ key: 'schemaVersion', value: 1 });
      expect(await db.getAll('aiSuggestions')).toEqual([]);
      expect(await db.getAll('humanDecisions')).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'keeps the replaced dataset after the database is closed and reopened',
    async () => {
      const { db, service } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      replaced(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      );
      const after = await logical(db);
      db.close();
      const reopened = await fresh.open();
      expect(await logical(reopened)).toEqual(after);
      expect(await dataOf(reopened)).toEqual(fileData(backupFile));
    },
    TIMEOUT_MS,
  );

  it(
    'the same file can be checked again after replacement: every item is then already present',
    async () => {
      const { service } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      replaced(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      );
      const again = await service.preview(backupText);
      if (again.kind !== 'ready') throw new Error(again.kind);
      expect(again.nothingToAdd).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'keeps the repeated-import safeguard: importing D2 again after replacement is warned about',
    async () => {
      const { db, service } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      replaced(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      );
      const before = await logical(db);
      const again = await importHarness(db, {
        idStart: 0x8000,
        service: { db },
      }).service.importCaseFile({
        file: fakeFile(D2, sampleText(D2)),
        referenceDate: REFERENCE_DATE,
      });
      expect(again.kind).toBe('repeat-detected');
      expect(await logical(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );
});

describe('Replacement: confirmation and cancellation change nothing', () => {
  it.each(['', 'replace', 'Replace', 'REPLACE ', ' REPLACE', 'REPLACED', 'yes'])(
    'refuses the typed word %j and changes nothing',
    async (typed) => {
      const { db, service } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      const before = await logical(db);
      expect(await service.confirmReplacement({ previewId: preview.previewId, typed })).toEqual({
        kind: 'not-confirmed',
      });
      expect(await logical(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );
  it(
    'cancel (discard) preserves the original store at the logical-record level and ends the preview',
    async () => {
      const { db, service } = await rig();
      const before = await logical(db);
      const preview = readyReplacement(await service.previewReplacement(backupText));
      service.discard(preview.previewId);
      expect(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      ).toEqual({ kind: 'refused', reason: 'superseded' });
      expect(await logical(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );
  it(
    'refuses in a tab that is not the Writer_Tab and changes nothing',
    async () => {
      const { db, service, writer } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      const before = await logical(db);
      writer.role = 'read-only';
      writer.reason = 'lock-held-elsewhere';
      expect(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      ).toEqual({ kind: 'not-writer', reason: 'lock-held-elsewhere' });
      expect(await logical(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );
  it(
    'refuses a second confirmation while a replacement is running, and replaces once',
    async () => {
      const { db, service } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      const first = service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' });
      const second = await service.confirmReplacement({
        previewId: preview.previewId,
        typed: 'REPLACE',
      });
      expect(second).toEqual({ kind: 'refused', reason: 'busy' });
      // Cancelling while the commit runs does not interrupt it.
      service.discard(preview.previewId);
      replaced(await first);
      expect(await dataOf(db)).toEqual(fileData(backupFile));
      const markers = (await db.getAll('operations')).filter((m) => m.kind === 'backup-replace');
      expect(markers).toHaveLength(1);
      // The preview is used up: it cannot replace a second time.
      expect(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      ).toMatchObject({ kind: 'refused' });
    },
    TIMEOUT_MS,
  );
  it(
    'a newer check started while a replacement runs stops the older commit before it writes',
    async () => {
      const { db, service } = await rig();
      const before = await dataOf(db);
      const preview = readyReplacement(await service.previewReplacement(backupText));
      const running = service.confirmReplacement({
        previewId: preview.previewId,
        typed: 'REPLACE',
      });
      const newer = service.previewReplacement(backupText);
      expect(await running).toEqual({ kind: 'refused', reason: 'superseded' });
      expect(await dataOf(db)).toEqual(before);
      const next = readyReplacement(await newer);
      replaced(await service.confirmReplacement({ previewId: next.previewId, typed: 'REPLACE' }));
      expect(await dataOf(db)).toEqual(fileData(backupFile));
    },
    TIMEOUT_MS,
  );
  it(
    'is a Stale_Write when the store changed after the preview: nothing is replaced',
    async () => {
      const { db, service } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      const [someCase] = await db.getAll('cases');
      if (someCase === undefined) throw new Error('no case');
      const comment = await commentHarness(db, { idStart: 0x420000 }).service.submitComment({
        recordId: someCase.recordId,
        form: commentForm(),
      });
      expect(comment.kind).toBe('committed');
      const before = await dataOf(db);
      const outcome = await service.confirmReplacement({
        previewId: preview.previewId,
        typed: 'REPLACE',
      });
      expect(outcome).toEqual({ kind: 'stale' });
      expect(await dataOf(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );
});

describe('Replacement: invalid or refused backups never delete anything', () => {
  function variant(change: (file: BackupFile) => void, sign = true): string {
    const file = parsedBackup(backupText);
    change(file);
    return textOf(sign ? resign(file) : file);
  }
  const VARIANTS: [string, () => string, string][] = [
    ['not JSON', () => backupText.slice(0, 200), 'json'],
    [
      'checksum mismatch',
      () =>
        variant((f) => {
          (f.sections.sourceData.batches[0] as unknown as { fileName: string }).fileName =
            'other.csv';
        }, false),
      'checksum',
    ],
    [
      'schema problem',
      () =>
        variant((f) => {
          (f.sections.sourceData.cases[0] as unknown as Record<string, unknown>).extra = 1;
        }),
      'schema',
    ],
    [
      'unsupported format version',
      () =>
        variant((f) => {
          (f as unknown as { formatVersion: number }).formatVersion = 99;
        }),
      'version',
    ],
    [
      'count mismatch',
      () =>
        variant((f) => {
          f.counts.case = 17;
        }, false),
      'counts',
    ],
    [
      'duplicate case identifier',
      () =>
        variant((f) => {
          const first = f.sections.sourceData.cases[0];
          if (first === undefined) throw new Error('no case');
          f.sections.sourceData.cases.push(structuredClone(first));
        }),
      'references',
    ],
    [
      'decision entry referring to a case that is not in the file',
      () =>
        variant((f) => {
          const entry = f.sections.reviewDispositions.decisionEntries[0];
          if (entry === undefined) throw new Error('no entry');
          const missing = entry.recordIds[0];
          f.sections.sourceData.cases = f.sections.sourceData.cases.filter(
            (c) => c.recordId !== missing,
          );
          // Keep the other references consistent so that only the decision entry's reference fails.
          f.sections.ruleOutput.candidatePairs = f.sections.ruleOutput.candidatePairs.filter(
            (p) => p.lowerId !== missing && p.higherId !== missing,
          );
          f.sections.humanComments.reviewerComments =
            f.sections.humanComments.reviewerComments.filter((c) => c.recordId !== missing);
          f.sections.ruleOutput.findings = f.sections.ruleOutput.findings.filter(
            (x) => (x as unknown as { recordId?: string }).recordId !== missing,
          );
        }),
      'references',
    ],
    [
      'privacy-rejected text in a decision rationale',
      () =>
        variant((f) => {
          const entry = f.sections.reviewDispositions.decisionEntries[0];
          if (entry === undefined) throw new Error('no entry');
          entry.rationale = 'Contact the reporter at jane.doe@example.com for follow-up.';
        }),
      'privacy',
    ],
    [
      'a file with no cases and no batches (would empty the store)',
      () =>
        variant((f) => {
          f.sections.sourceData.cases = [];
          f.sections.sourceData.batches = [];
          f.sections.ruleOutput.importReports = [];
          f.sections.ruleOutput.validationRuns = [];
          f.sections.ruleOutput.findings = [];
          f.sections.ruleOutput.screeningRuns = [];
          f.sections.ruleOutput.candidatePairs = [];
          f.sections.reviewDispositions.decisionEntries = [];
          f.sections.humanComments.reviewerComments = [];
        }),
      'counts',
    ],
  ];
  it.each(VARIANTS)(
    'refuses a backup with %s at its stage and leaves the store unchanged',
    async (_label, make, stage) => {
      const { db, service } = await rig();
      const before = await logical(db);
      const result = await service.previewReplacement(make());
      expect(result.kind).toBe('refused');
      if (result.kind !== 'refused') return;
      expect(result.refusal.stage).toBe(stage);
      // No preview exists, so nothing can be confirmed.
      expect(
        await service.confirmReplacement({ previewId: 'preview_1', typed: 'REPLACE' }),
      ).toMatchObject({ kind: 'refused' });
      expect(await logical(db)).toEqual(before);
    },
    TIMEOUT_MS,
  );
});

describe('Replacement: failures inside the commit roll everything back', () => {
  /** Makes the nth data-store request of the given method fail inside T2 (1 = first). */
  function injectAt(
    method: 'add' | 'clear',
    n: number,
    how: 'quota' | 'abort' | 'constraint',
  ): void {
    const original = IDBObjectStore.prototype[method] as (...args: unknown[]) => unknown;
    let count = 0;
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
      this: IDBObjectStore,
      ...args: unknown[]
    ) {
      const request = original.apply(this, args);
      if (this.name === 'operations' || this.name === 'meta') return request;
      count += 1;
      if (count !== n) return request;
      if (how === 'constraint' && method === 'add') return original.apply(this, args);
      const tx = this.transaction as unknown as {
        _abort: (name: string) => void;
        abort: () => void;
      };
      if (how === 'quota') tx._abort('QuotaExceededError');
      else tx.abort();
      return request;
    } as never);
  }
  const total = (): number => BACKUP_ITEM_TYPES.reduce((n, t) => n + backupFile.counts[t], 0);
  const CASES: [string, () => void, string][] = [
    ['quota error at the first added item', () => injectAt('add', 1, 'quota'), 'quota'],
    [
      'quota error at the middle added item',
      () => injectAt('add', Math.ceil(total() / 2), 'quota'),
      'quota',
    ],
    ['abort at the last added item', () => injectAt('add', total(), 'abort'), 'unknown'],
    [
      'constraint error at the 10th added item',
      () => injectAt('add', 10, 'constraint'),
      'constraint',
    ],
    ['abort while emptying the first store', () => injectAt('clear', 1, 'abort'), 'unknown'],
    ['quota error while emptying the last store', () => injectAt('clear', 10, 'quota'), 'quota'],
  ];
  it.each(CASES)(
    '%s: the earlier dataset stays exactly as it was and no partial dataset exists',
    async (_label, inject, cause) => {
      const { db, service } = await rig();
      const preview = readyReplacement(await service.previewReplacement(backupText));
      const beforeData = await dataOf(db);
      const revision = await revisionOf(db);
      inject();
      const outcome = await service.confirmReplacement({
        previewId: preview.previewId,
        typed: 'REPLACE',
      });
      vi.restoreAllMocks();
      expect(outcome).toMatchObject({ kind: 'failed', cause, uncertain: false });
      expect(await dataOf(db)).toEqual(beforeData);
      expect(await revisionOf(db)).toBe(revision);
      const markers = await db.getAll('operations');
      const mine = markers.filter((m) => m.kind === 'backup-replace');
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ status: 'failed' });
      // A retry with the same preview then replaces fully (the plan was not consumed).
      replaced(
        await service.confirmReplacement({ previewId: preview.previewId, typed: 'REPLACE' }),
      );
      expect(await dataOf(db)).toEqual(fileData(backupFile));
    },
    TIMEOUT_MS,
  );
});

describe("runWrite('backup-replace') guards", () => {
  async function bare() {
    const db = await fresh.open();
    await seed(db, incorrect);
    const runWrite = createRunWrite({
      db,
      writer: { role: () => 'writer', readOnlyReason: () => null },
      clock: createFixedStepClock('2026-11-09T08:00:00.000Z', 1000),
      ids: createSequentialIdGenerator(0x710000),
      tabSession: 'tab_demo_replace',
    });
    return { db, runWrite };
  }
  it('refuses a replacement without an expected Store_Revision before any marker or change', async () => {
    const { db, runWrite } = await bare();
    const before = await logical(db);
    const result = await runWrite('backup-replace', () =>
      Promise.resolve({
        kind: 'backup-replace',
        adds: [{ store: 'batches', items: [backupFile.sections.sourceData.batches[0]] }],
        result: null,
      }),
    );
    expect(result).toMatchObject({ kind: 'aborted', failureRecorded: false });
    expect(await logical(db)).toEqual(before);
  });
  it('refuses a replacement that holds no case (it could otherwise empty the store)', async () => {
    const { db, runWrite } = await bare();
    const beforeData = await dataOf(db);
    const revision = (await revisionOf(db)) as number;
    const result = await runWrite(
      'backup-replace',
      () =>
        Promise.resolve({
          kind: 'backup-replace',
          adds: [{ store: 'batches', items: [...backupFile.sections.sourceData.batches] }],
          result: null,
        }),
      { expectedStartRevision: revision },
    );
    expect(result).toMatchObject({ kind: 'preparation-failed' });
    expect(await dataOf(db)).toEqual(beforeData);
    expect(await revisionOf(db)).toBe(revision);
  });
  it('an additive backup-restore write never empties a store', async () => {
    const { db, runWrite } = await bare();
    const beforeData = await dataOf(db);
    const revision = (await revisionOf(db)) as number;
    const [extra] = backupFile.sections.sourceData.batches;
    const result = await runWrite(
      'backup-restore',
      () =>
        Promise.resolve({
          kind: 'backup-restore',
          adds: [{ store: 'batches', items: [extra] }],
          result: null,
        }),
      { expectedStartRevision: revision },
    );
    expect(result.kind).toBe('committed');
    const after = await dataOf(db);
    for (const type of BACKUP_ITEM_TYPES) {
      for (const item of beforeData[type]) expect(after[type]).toContain(item);
    }
    expect(after.batch).toHaveLength(beforeData.batch.length + 1);
  });
});
