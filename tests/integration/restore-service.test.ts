// @vitest-environment node
// Task 22.2: RestoreService over the real BackupRestoreChecker, runWrite('backup-restore'), and
// fake-indexeddb (design 9.2; ADS-19.5 to ADS-19.19, ADS-20.7 to ADS-20.9). Real Task 21.1 backup
// data. All data is invented. Assertions about stored state read the actual stores.
// P39 (round trip over ten stores), P40 (idempotence and non-overwrite), P41 (zero writes),
// P42 (stale refusal, rollback, no lost writes), and P28 (combined decision history) are here.
import 'fake-indexeddb/auto';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_ITEM_TYPES } from '../../src/core/backup/index.ts';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { currentDisposition, historyFor } from '../../src/core/decisions/index.ts';
import type {
  BackupFile,
  DecisionEntry,
  Hasher,
  ItemType,
  ReadOnlyReason,
  TabRole,
} from '../../src/core/types.ts';
import {
  createBackupRestoreChecker,
  type BackupRestoreChecker,
} from '../../src/services/backup-restore-checker.ts';
import {
  createRestoreService,
  type RestoreOutcome,
  type RestorePreviewResult,
} from '../../src/services/restore-service.ts';
import {
  createRunWrite,
  getMetaRecord,
  openPnssfDatabase,
  type PnssfDatabase,
  type RunWrite,
  type WriterRole,
} from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { decId } from '../support/decision.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../support/fakes.ts';
import {
  buildRealBackup,
  nodeHasher,
  parsedBackup,
  resign,
  sectionArray,
  seedStore,
} from '../support/restore.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 240_000;
const T0 = '2026-11-02T14:05:09.123Z';
const STORE: Readonly<Record<ItemType, string>> = {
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

interface Rig {
  service: ReturnType<typeof createRestoreService>;
  writer: { role: TabRole; reason: ReadOnlyReason | null };
  notified: [number, string][];
  checker: BackupRestoreChecker;
}

function rig(
  db: PnssfDatabase,
  extra: {
    checker?: BackupRestoreChecker;
    hasher?: Hasher;
    runWrite?: RunWrite;
    active?: string | null;
    idStart?: number;
  } = {},
): Rig {
  const writer = { role: 'writer' as TabRole, reason: null as ReadOnlyReason | null };
  const role: WriterRole = { role: () => writer.role, readOnlyReason: () => writer.reason };
  const notified: [number, string][] = [];
  const checker =
    extra.checker ??
    createBackupRestoreChecker({
      openDatabase: () => Promise.resolve(db),
      hasher: nodeHasher,
      activeConfigurationVersion: (extra.active ?? null) as never,
    });
  const runWrite =
    extra.runWrite ??
    createRunWrite({
      db,
      writer: role,
      clock: createFixedStepClock(T0, 1000),
      ids: createSequentialIdGenerator(extra.idStart ?? 1),
      tabSession: 'tab_demo_1',
      onCommitted: (revision, kind) => {
        notified.push([revision, kind]);
      },
    });
  const service = createRestoreService({
    checker,
    runWrite,
    writer: role,
    hasher: extra.hasher ?? nodeHasher,
  });
  return { service, writer, notified, checker };
}

async function target(
  skip: (type: ItemType, item: Record<string, unknown>) => boolean = () => true,
  revision = 7,
): Promise<{ db: PnssfDatabase; file: BackupFile; text: string }> {
  const text = await buildRealBackup();
  const file = parsedBackup(text);
  const db = await fresh.open();
  await seedStore(db, file, { revision, skip });
  return { db, file, text };
}

async function data(db: PnssfDatabase): Promise<Record<ItemType, string[]>> {
  const out = {} as Record<ItemType, string[]>;
  for (const type of BACKUP_ITEM_TYPES) {
    const all = await db.getAll(STORE[type] as never);
    out[type] = (all as unknown[]).map((v) => canonicalJson(v)).sort();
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
async function revisionOf(db: PnssfDatabase): Promise<number | undefined> {
  return (await getMetaRecord(db, 'storeRevision'))?.value;
}
async function markersOf(db: PnssfDatabase) {
  return db.getAll('operations');
}
function ready(result: RestorePreviewResult) {
  if (result.kind !== 'ready') throw new Error(`expected a ready preview, got ${result.kind}`);
  return result;
}
function committed(outcome: RestoreOutcome) {
  if (outcome.kind !== 'committed') throw new Error(`expected committed, got ${outcome.kind}`);
  return outcome;
}
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
/** A hasher whose first call runs `hook` before hashing (used to act during preparation). */
function hookedHasher(hook: () => Promise<void> | void): Hasher {
  let fired = false;
  return {
    sha256Hex: async (text) => {
      if (!fired) {
        fired = true;
        await hook();
      }
      return nodeHasher.sha256Hex(text);
    },
  };
}
const SKIP_ALL = (): boolean => true;
const SKIP_NONE = (): boolean => false;
function addCountOf(file: BackupFile): number {
  return BACKUP_ITEM_TYPES.reduce((n, t) => n + sectionArray(file, t).length, 0);
}
/** Makes the nth data-store add fail inside T2 (1 = first). */
function injectAtAdd(n: number, how: 'quota' | 'abort' | 'constraint'): void {
  const original = IDBObjectStore.prototype.add;
  let count = 0;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['add']>
  ) {
    const request = original.apply(this, args);
    if (this.name === 'operations' || this.name === 'meta') return request;
    count += 1;
    if (count !== n) return request;
    if (how === 'constraint') return original.apply(this, args);
    const tx = this.transaction as unknown as { _abort: (name: string) => void; abort: () => void };
    if (how === 'quota') tx._abort('QuotaExceededError');
    else tx.abort();
    return request;
  });
}

describe('RestoreService: P39 round trip over the ten stores', () => {
  it(
    'restores a full backup into an empty store with identical items, one revision step, and one marker',
    async () => {
      const { db, file, text } = await target(SKIP_ALL);
      const { service, notified } = rig(db);
      const preview = ready(await service.preview(text));
      expect(preview.nothingToAdd).toBe(false);
      for (const type of BACKUP_ITEM_TYPES) {
        expect(preview.preview.newItems[type]).toBe(sectionArray(file, type).length);
        expect(sectionArray(file, type).length).toBeGreaterThan(0);
        expect(preview.preview.identicalItems[type]).toBe(0);
      }
      expect(preview.preview.conflicts).toEqual([]);
      // Nothing is stored by the preview.
      expect(await markersOf(db)).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
      const before = await data(db);
      for (const type of BACKUP_ITEM_TYPES) expect(before[type]).toEqual([]);
      const outcome = committed(
        await service.confirm({ previewId: preview.previewId, confirmed: true }),
      );
      expect(outcome.revision).toBe(8);
      expect(outcome.offerFullScreening).toBe(false);
      expect(await data(db)).toEqual(fileData(file));
      expect(await revisionOf(db)).toBe(8);
      const markers = await markersOf(db);
      expect(markers).toHaveLength(1);
      expect(markers[0]).toMatchObject({ kind: 'backup-restore', status: 'committed' });
      expect(notified).toEqual([[8, 'backup-restore']]);
      expect(addCountOf(file)).toBeGreaterThan(10);
    },
    TIMEOUT_MS,
  );
  it(
    'a second restore of the same file adds nothing, writes nothing, and creates no marker',
    async () => {
      const { db, file, text } = await target(SKIP_ALL);
      const { service } = rig(db);
      const first = ready(await service.preview(text));
      committed(await service.confirm({ previewId: first.previewId, confirmed: true }));
      const afterFirst = await data(db);
      const markersAfterFirst = await markersOf(db);
      const again = ready(await service.preview(text));
      expect(again.nothingToAdd).toBe(true);
      for (const type of BACKUP_ITEM_TYPES) {
        expect(again.preview.newItems[type]).toBe(0);
        expect(again.preview.identicalItems[type]).toBe(sectionArray(file, type).length);
      }
      const outcome = await service.confirm({ previewId: again.previewId, confirmed: true });
      expect(outcome.kind).toBe('already-present');
      expect(await data(db)).toEqual(afterFirst);
      expect(await revisionOf(db)).toBe(8);
      expect(await markersOf(db)).toEqual(markersAfterFirst);
    },
    TIMEOUT_MS,
  );
});

describe('RestoreService: P40 idempotence and non-overwrite', () => {
  it(
    'adds only the missing items and leaves every stored item byte-identical (property)',
    async () => {
      const text = await buildRealBackup();
      const file = parsedBackup(text);
      await fc.assert(
        fc.asyncProperty(fc.integer({ min: 0, max: 2 ** 30 }), async (seed) => {
          vi.stubGlobal('indexedDB', new IDBFactory());
          const db = await openPnssfDatabase();
          try {
            let index = 0;
            const missing = new Map<ItemType, number>();
            const skip = (type: ItemType): boolean => {
              index += 1;
              const out = ((index * 2654435761 + seed) >>> 3) % 3 === 0;
              if (out) missing.set(type, (missing.get(type) ?? 0) + 1);
              return out;
            };
            await seedStore(db, file, { skip });
            const stored = await data(db);
            const { service } = rig(db);
            const preview = ready(await service.preview(text));
            for (const type of BACKUP_ITEM_TYPES) {
              expect(preview.preview.newItems[type]).toBe(missing.get(type) ?? 0);
            }
            const first = await service.confirm({ previewId: preview.previewId, confirmed: true });
            expect(['committed', 'already-present']).toContain(first.kind);
            const after = await data(db);
            for (const type of BACKUP_ITEM_TYPES) {
              for (const item of stored[type]) expect(after[type]).toContain(item);
            }
            expect(after).toEqual(fileData(file));
            const revision = await revisionOf(db);
            const again = ready(await service.preview(text));
            expect(again.nothingToAdd).toBe(true);
            expect(
              (await service.confirm({ previewId: again.previewId, confirmed: true })).kind,
            ).toBe('already-present');
            expect(await data(db)).toEqual(after);
            expect(await revisionOf(db)).toBe(revision);
          } finally {
            db.close();
          }
        }),
        { numRuns: 6 },
      );
    },
    TIMEOUT_MS,
  );
  it(
    'a restore into a store that already holds cases offers a full screening run and starts none',
    async () => {
      const { db, text } = await target((type, item) => type === 'case' && item === item);
      const { service } = rig(db);
      // Keep only the first stored case missing: seed everything but cases, then add one case back.
      const file = parsedBackup(text);
      const first = sectionArray(file, 'case')[0];
      if (first === undefined) throw new Error('fixture has no case');
      await db.add('cases', first as never);
      const preview = ready(await service.preview(text));
      expect(preview.preview.willOfferFullScreening).toBe(true);
      const runsBefore = (await db.getAll('screeningRuns')).length;
      const outcome = committed(
        await service.confirm({ previewId: preview.previewId, confirmed: true }),
      );
      expect(outcome.offerFullScreening).toBe(true);
      expect((await db.getAll('screeningRuns')).length).toBe(runsBefore);
    },
    TIMEOUT_MS,
  );
});

describe('RestoreService: P41 refused files store nothing', () => {
  it(
    'refuses a file with a wrong checksum, and a conflicting item, with zero writes and no way to confirm',
    async () => {
      const { db, file, text } = await target(SKIP_NONE);
      const { service } = rig(db);
      const before = await data(db);
      const bad = parsedBackup(text);
      bad.checksum.value = '0'.repeat(64);
      const refusedChecksum = await service.preview(JSON.stringify(bad));
      expect(refusedChecksum).toMatchObject({ kind: 'refused', refusal: { stage: 'checksum' } });
      const conflicting = parsedBackup(text);
      const batch = sectionArray(conflicting, 'batch')[0];
      if (batch === undefined) throw new Error('fixture has no batch');
      batch.fileName = 'changed.csv';
      resign(conflicting);
      const refusedConflict = await service.preview(JSON.stringify(conflicting));
      expect(refusedConflict.kind).toBe('refused');
      expect(await service.confirm({ previewId: 'preview_1', confirmed: true })).toMatchObject({
        kind: 'refused',
      });
      expect(await data(db)).toEqual(before);
      expect(before).toEqual(fileData(file));
      expect(await revisionOf(db)).toBe(7);
      expect(await markersOf(db)).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe('RestoreService: confirmation, plan authenticity, and lifecycle', () => {
  it(
    'stores nothing without an explicit confirmation',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const { service } = rig(db);
      const preview = ready(await service.preview(text));
      for (const confirmed of [false, 'true', 1, undefined]) {
        const outcome = await service.confirm({
          previewId: preview.previewId,
          confirmed: confirmed as never,
        });
        expect(outcome.kind).toBe('not-confirmed');
      }
      expect(await markersOf(db)).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
    },
    TIMEOUT_MS,
  );
  it(
    'refuses a plan that planRestore did not issue (forged, copied, or foreign)',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const real = await rig(db).checker.check(text);
      if (!real.ok) throw new Error('fixture check failed');
      const forgedChecks = [
        { ok: true as const, preview: real.preview, plan: structuredClone(real.plan) },
        { ok: true as const, preview: structuredClone(real.preview), plan: real.plan },
        {
          ok: true as const,
          preview: real.preview,
          plan: {
            startRevision: 7,
            adds: [{ store: 'cases' as const, items: [{ recordId: 'x' }] }],
          },
        },
      ];
      for (const forged of forgedChecks) {
        const { service } = rig(db, { checker: { check: () => Promise.resolve(forged) } });
        const result = await service.preview(text);
        expect(result.kind).toBe('refused');
        expect(await service.confirm({ previewId: 'preview_1', confirmed: true })).toMatchObject({
          kind: 'refused',
        });
      }
      expect(await markersOf(db)).toEqual([]);
      expect((await data(db)).case).toEqual([]);
    },
    TIMEOUT_MS,
  );
  it(
    'ends the preview after a commit, so a repeated or parallel confirmation cannot insert twice',
    async () => {
      const { db, file, text } = await target(SKIP_ALL);
      const { service } = rig(db);
      const preview = ready(await service.preview(text));
      const request = { previewId: preview.previewId, confirmed: true };
      const [one, two] = await Promise.all([service.confirm(request), service.confirm(request)]);
      const kinds = [one.kind, two.kind].sort();
      expect(kinds).toEqual(['committed', 'refused']);
      expect([one, two].find((o) => o.kind === 'refused')).toMatchObject({ reason: 'busy' });
      expect(await service.confirm(request)).toMatchObject({
        kind: 'refused',
        reason: 'superseded',
      });
      expect(await data(db)).toEqual(fileData(file));
      expect(await revisionOf(db)).toBe(8);
      expect(await markersOf(db)).toHaveLength(1);
    },
    TIMEOUT_MS,
  );
  it(
    'a later preview supersedes an earlier one, and confirming the old one writes nothing',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const { service } = rig(db);
      const a = ready(await service.preview(text));
      const b = ready(await service.preview(text));
      expect(await service.confirm({ previewId: a.previewId, confirmed: true })).toMatchObject({
        kind: 'refused',
        reason: 'superseded',
      });
      expect(await markersOf(db)).toEqual([]);
      committed(await service.confirm({ previewId: b.previewId, confirmed: true }));
    },
    TIMEOUT_MS,
  );
  it(
    'discards an older check that finishes after a newer one (deferred results in reverse order)',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const probe = rig(db);
      const resultA = await probe.checker.check(text);
      const resultB = await probe.checker.check(text);
      const gates = [deferred<typeof resultA>(), deferred<typeof resultA>()];
      let calls = 0;
      const { service } = rig(db, {
        checker: {
          check: () => {
            const gate = gates[calls];
            calls += 1;
            if (gate === undefined) throw new Error('unexpected extra check');
            return gate.promise;
          },
        },
      });
      const pendingA = service.preview(text);
      const pendingB = service.preview(text);
      gates[1]?.resolve(resultB);
      const b = ready(await pendingB);
      gates[0]?.resolve(resultA);
      expect(await pendingA).toEqual({ kind: 'superseded' });
      // The older result never replaced the latest preview.
      expect(await service.confirm({ previewId: 'preview_1', confirmed: true })).toMatchObject({
        kind: 'refused',
      });
      expect(await markersOf(db)).toEqual([]);
      committed(await service.confirm({ previewId: b.previewId, confirmed: true }));
    },
    TIMEOUT_MS,
  );
  it(
    'an older accepted check finishing after a newer refusal cannot publish a preview',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const probe = rig(db);
      const resultA = await probe.checker.check(text);
      const gates = [deferred<typeof resultA>(), deferred<typeof resultA>()];
      let calls = 0;
      const { service } = rig(db, {
        checker: {
          check: () => {
            const gate = gates[calls];
            calls += 1;
            if (gate === undefined) throw new Error('unexpected extra check');
            return gate.promise;
          },
        },
      });
      const pendingA = service.preview(text);
      const pendingB = service.preview(text);
      gates[1]?.resolve({
        ok: false,
        stage: 'checksum',
        problems: ['x'],
        details: [{ code: 'checksum-mismatch', message: 'x' }],
        truncated: false,
      });
      expect((await pendingB).kind).toBe('refused');
      gates[0]?.resolve(resultA);
      expect(await pendingA).toEqual({ kind: 'superseded' });
      expect(await service.confirm({ previewId: 'preview_1', confirmed: true })).toMatchObject({
        kind: 'refused',
      });
      expect(await markersOf(db)).toEqual([]);
    },
    TIMEOUT_MS,
  );
  it(
    'reports an unexpected failure with fixed wording, no exception text, and ends the preview',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const exploding: RunWrite = () => {
        throw new Error('secret-Zed-value');
      };
      const { service } = rig(db, { runWrite: exploding });
      const preview = ready(await service.preview(text));
      const outcome = await service.confirm({ previewId: preview.previewId, confirmed: true });
      expect(outcome).toEqual({
        kind: 'failed',
        cause: 'unknown',
        message: copy.restoreFailedUnexpected,
        uncertain: true,
      });
      expect(JSON.stringify(outcome)).not.toContain('secret-Zed-value');
      expect(copy.restoreFailedUnexpected).not.toMatch(/was rolled back|was saved successfully/i);
      expect(
        await service.confirm({ previewId: preview.previewId, confirmed: true }),
      ).toMatchObject({
        kind: 'refused',
      });
    },
    TIMEOUT_MS,
  );
});

describe('RestoreService: P42 stale refusal, writer role, and rollback', () => {
  it(
    'refuses a preview made stale before T1: nothing stored, cause stale, revision unchanged',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const { service, notified } = rig(db);
      const preview = ready(await service.preview(text));
      await db.put('meta', { key: 'storeRevision', value: 8 });
      const before = await data(db);
      expect(await service.confirm({ previewId: preview.previewId, confirmed: true })).toEqual({
        kind: 'stale',
      });
      expect(await data(db)).toEqual(before);
      expect(await revisionOf(db)).toBe(8);
      expect(await markersOf(db)).toMatchObject([{ status: 'failed', failureCause: 'stale' }]);
      expect(notified).toEqual([]);
      // The stale preview cannot be retried.
      expect(
        await service.confirm({ previewId: preview.previewId, confirmed: true }),
      ).toMatchObject({
        kind: 'refused',
      });
    },
    TIMEOUT_MS,
  );
  it(
    'refuses when the revision changes during preparation (T2 recheck)',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const hasher = hookedHasher(async () => {
        await db.put('meta', { key: 'storeRevision', value: 9 });
      });
      const { service } = rig(db, { hasher });
      const preview = ready(await service.preview(text));
      expect(await service.confirm({ previewId: preview.previewId, confirmed: true })).toEqual({
        kind: 'stale',
      });
      for (const type of BACKUP_ITEM_TYPES) expect((await data(db))[type]).toEqual([]);
      expect(await revisionOf(db)).toBe(9);
      expect(await markersOf(db)).toMatchObject([{ status: 'failed', failureCause: 'stale' }]);
    },
    TIMEOUT_MS,
  );
  it(
    'a zero-add restore is refused as stale when the stored data changed after the preview',
    async () => {
      const { db, text } = await target(SKIP_NONE);
      const { service } = rig(db);
      const preview = ready(await service.preview(text));
      expect(preview.nothingToAdd).toBe(true);
      await db.put('meta', { key: 'storeRevision', value: 8 });
      expect(await service.confirm({ previewId: preview.previewId, confirmed: true })).toEqual({
        kind: 'stale',
      });
      expect(await markersOf(db)).toEqual([]);
      expect(await revisionOf(db)).toBe(8);
    },
    TIMEOUT_MS,
  );
  it(
    'a zero-add restore is refused as stale when stored content changed without a revision change',
    async () => {
      const { db, file, text } = await target(SKIP_NONE);
      const { service } = rig(db);
      const preview = ready(await service.preview(text));
      const batch = sectionArray(file, 'batch')[0];
      if (batch === undefined) throw new Error('fixture has no batch');
      await db.put('batches', { ...batch, fileName: 'other.csv' } as never);
      expect((await service.confirm({ previewId: preview.previewId, confirmed: true })).kind).toBe(
        'stale',
      );
      expect(await markersOf(db)).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
    },
    TIMEOUT_MS,
  );
  it(
    'does nothing in a read-only tab, keeps the preview, and commits after the role returns',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const { service, writer } = rig(db);
      writer.role = 'read-only';
      writer.reason = 'lock-held-elsewhere';
      const preview = ready(await service.preview(text));
      expect(await service.confirm({ previewId: preview.previewId, confirmed: true })).toEqual({
        kind: 'not-writer',
        reason: 'lock-held-elsewhere',
      });
      expect(await markersOf(db)).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
      writer.role = 'writer';
      writer.reason = null;
      committed(await service.confirm({ previewId: preview.previewId, confirmed: true }));
    },
    TIMEOUT_MS,
  );
  it(
    'stores nothing when the writer role is lost during preparation, then can retry',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const holder: { current?: Rig } = {};
      const hasher = hookedHasher(() => {
        const handle = holder.current;
        if (handle === undefined) throw new Error('rig missing');
        handle.writer.role = 'read-only';
        handle.writer.reason = 'lock-held-elsewhere';
      });
      const handle = rig(db, { hasher });
      holder.current = handle;
      const preview = ready(await handle.service.preview(text));
      const outcome = await handle.service.confirm({
        previewId: preview.previewId,
        confirmed: true,
      });
      expect(outcome).toMatchObject({ kind: 'not-writer', reason: 'lock-held-elsewhere' });
      for (const type of BACKUP_ITEM_TYPES) expect((await data(db))[type]).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
      expect(await markersOf(db)).toMatchObject([{ status: 'failed' }]);
      handle.writer.role = 'writer';
      handle.writer.reason = null;
      committed(await handle.service.confirm({ previewId: preview.previewId, confirmed: true }));
    },
    TIMEOUT_MS,
  );
  it(
    'shows a started marker and no data while the restore is in preparation (interrupted state)',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const reached = deferred<void>();
      const release = deferred<void>();
      const hasher = hookedHasher(async () => {
        reached.resolve();
        await release.promise;
      });
      const { service } = rig(db, { hasher });
      const preview = ready(await service.preview(text));
      const running = service.confirm({ previewId: preview.previewId, confirmed: true });
      await reached.promise;
      expect(await markersOf(db)).toMatchObject([{ kind: 'backup-restore', status: 'started' }]);
      for (const type of BACKUP_ITEM_TYPES) expect((await data(db))[type]).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
      release.resolve();
      committed(await running);
    },
    TIMEOUT_MS,
  );
  it(
    'refuses when a restored screening configuration cannot be re-verified',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const wrong: Hasher = { sha256Hex: () => Promise.resolve('f'.repeat(64)) };
      const { service } = rig(db, { hasher: wrong });
      const preview = ready(await service.preview(text));
      expect(await service.confirm({ previewId: preview.previewId, confirmed: true })).toEqual({
        kind: 'refused',
        reason: 'configuration-invalid',
      });
      for (const type of BACKUP_ITEM_TYPES) expect((await data(db))[type]).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
      expect(await markersOf(db)).toMatchObject([{ status: 'failed' }]);
    },
    TIMEOUT_MS,
  );
  it.each([
    ['first', 'constraint'],
    ['middle', 'constraint'],
    ['last', 'constraint'],
    ['first', 'quota'],
    ['middle', 'quota'],
    ['last', 'quota'],
    ['middle', 'abort'],
  ] as const)(
    'rolls the whole restore back when the %s insertion fails (%s)',
    async (position, how) => {
      const { db, file, text } = await target(SKIP_ALL);
      const { service, notified } = rig(db);
      const preview = ready(await service.preview(text));
      const total = BACKUP_ITEM_TYPES.reduce((n, t) => n + preview.preview.newItems[t], 0);
      const n = position === 'first' ? 1 : position === 'last' ? total : Math.ceil(total / 2);
      injectAtAdd(n, how);
      const outcome = await service.confirm({ previewId: preview.previewId, confirmed: true });
      vi.restoreAllMocks();
      expect(outcome.kind).toBe('failed');
      if (outcome.kind === 'failed') {
        expect(outcome.uncertain).toBe(false);
        expect(outcome.cause).toBe(how === 'abort' ? 'unknown' : how);
        expect(outcome.message).toBe(
          how === 'quota'
            ? copy.writeQuotaNotice
            : how === 'constraint'
              ? copy.writeConstraintNotice
              : copy.writeFailedNotice,
        );
      }
      for (const type of BACKUP_ITEM_TYPES) expect((await data(db))[type]).toEqual([]);
      expect(await revisionOf(db)).toBe(7);
      expect(notified).toEqual([]);
      expect(await markersOf(db)).toMatchObject([{ status: 'failed' }]);
      // The same preview may be retried after a certain abort; the revision check still guards it.
      const retry = committed(
        await service.confirm({ previewId: preview.previewId, confirmed: true }),
      );
      expect(retry.revision).toBe(8);
      expect(await data(db)).toEqual(fileData(file));
    },
    TIMEOUT_MS,
  );
  it(
    'never loses an earlier committed write: another tab commits first, the restore is refused',
    async () => {
      const { db, text } = await target(SKIP_ALL);
      const other = rig(db);
      const mine = rig(db, { idStart: 100 });
      const previewMine = ready(await mine.service.preview(text));
      const previewOther = ready(await other.service.preview(text));
      committed(
        await other.service.confirm({ previewId: previewOther.previewId, confirmed: true }),
      );
      const afterOther = await data(db);
      expect(
        await mine.service.confirm({ previewId: previewMine.previewId, confirmed: true }),
      ).toEqual({ kind: 'stale' });
      expect(await data(db)).toEqual(afterOther);
      expect(await revisionOf(db)).toBe(8);
    },
    TIMEOUT_MS,
  );
  it(
    'works with no network: no fetch is made while checking and restoring',
    async () => {
      const spy = vi.fn(() => Promise.reject(new Error('offline')));
      vi.stubGlobal('fetch', spy);
      const { db, text } = await target(SKIP_ALL);
      const { service } = rig(db);
      const preview = ready(await service.preview(text));
      committed(await service.confirm({ previewId: preview.previewId, confirmed: true }));
      expect(spy).not.toHaveBeenCalled();
    },
    TIMEOUT_MS,
  );
});

describe('RestoreService: decision history (P28) and configurations', () => {
  function extraEntry(base: DecisionEntry, id: string, shiftMs: number): DecisionEntry {
    return {
      ...base,
      decisionEntryId: id as never,
      recordedAt: new Date(Date.parse(base.recordedAt) + shiftMs).toISOString() as never,
    };
  }
  const LARGER = 'dec_ffffffff-ffff-4fff-8fff-ffffffffffff';
  const SMALLER = 'dec_00000000-0000-4000-8000-000000000001';
  it.each([
    ['an older entry', decId(1), -86_400_000],
    ['a newer entry', decId(2), 86_400_000],
    ['a tie with a larger id', LARGER, 0],
    ['a tie with a smaller id', SMALLER, 0],
  ] as const)(
    'appends %s and derives the Current_Disposition from the combined history',
    async (_label, id, shift) => {
      const { db, file } = await target(SKIP_NONE);
      const entries = sectionArray(file, 'decisionEntry') as unknown as DecisionEntry[];
      const base = entries[0];
      if (base === undefined) throw new Error('fixture has no decision entry');
      const added = extraEntry(base, id, shift);
      const before = await db.getAll('decisionEntries');
      const bigger = parsedBackup(JSON.stringify(file));
      sectionArray(bigger, 'decisionEntry').push(added as never);
      resign(bigger);
      const { service } = rig(db);
      const preview = ready(await service.preview(JSON.stringify(bigger)));
      expect(preview.preview.newItems.decisionEntry).toBe(1);
      committed(await service.confirm({ previewId: preview.previewId, confirmed: true }));
      const all = await db.getAll('decisionEntries');
      expect(all).toHaveLength(before.length + 1);
      for (const item of before)
        expect(all.map((v) => canonicalJson(v))).toContain(canonicalJson(item));
      const history = historyFor(base.pairKey, all);
      const oracle = history
        .slice()
        .sort((a, b) =>
          a.recordedAt === b.recordedAt
            ? a.decisionEntryId < b.decisionEntryId
              ? -1
              : 1
            : Date.parse(a.recordedAt) - Date.parse(b.recordedAt),
        )
        .at(-1);
      expect(currentDisposition(all.filter((e) => e.pairKey === base.pairKey))).toEqual(oracle);
      expect(history.at(-1)).toEqual(oracle);
      // The restored entry keeps its identifier and timestamp exactly.
      expect(all.find((e) => e.decisionEntryId === id)).toEqual(added);
    },
    TIMEOUT_MS,
  );
  it(
    'stores a restored configuration for reference only and keeps the configuration in use',
    async () => {
      const text = await buildRealBackup();
      const file = parsedBackup(text);
      const original = sectionArray(file, 'screeningConfig')[0] as unknown as {
        configurationVersion: string;
        config: Record<string, unknown>;
      };
      const active = original.configurationVersion;
      const changed = structuredClone(original.config) as { minEvidenceCoverage: number };
      changed.minEvidenceCoverage = changed.minEvidenceCoverage === 50 ? 49 : 50;
      const { configurationVersion } = await import('../../src/core/config/index.ts');
      const historical = {
        configurationVersion: await configurationVersion(changed as never, nodeHasher),
        config: changed,
      };
      sectionArray(file, 'screeningConfig').push(historical as never);
      resign(file);
      const db = await fresh.open();
      await seedStore(db, parsedBackup(text), { skip: (type) => type === 'screeningConfig' });
      const { service } = rig(db, { active });
      const preview = ready(await service.preview(JSON.stringify(file)));
      expect(preview.preview.restoredConfigsForReferenceOnly).toEqual([
        historical.configurationVersion,
      ]);
      const outcome = committed(
        await service.confirm({ previewId: preview.previewId, confirmed: true }),
      );
      expect(outcome.configurationsForReferenceOnly).toEqual([historical.configurationVersion]);
      const stored = (await db.getAll('screeningConfigs'))
        .map((c) => c.configurationVersion)
        .sort();
      expect(stored).toEqual([active, historical.configurationVersion].sort());
    },
    TIMEOUT_MS,
  );
});

describe('RestoreService: write path discipline', () => {
  it('opens no transaction and uses no put, delete, or clear: runWrite is the only write path', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(path.join(here, '../../src/services/restore-service.ts'), 'utf8');
    const code = source
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/\.transaction\(|\.objectStore\(|\.put\(|\.delete\(|\.clear\(/);
    expect(code).toContain("'backup-restore'");
    expect(code).toContain('expectedStartRevision: plan.startRevision');
  });
});

describe('RestoreService: a finishing confirmation never erases a newer pending preview', () => {
  /** The real runWrite, with optional pauses before it starts and after the final preparation. */
  function pausingRunWrite(
    db: PnssfDatabase,
    gates: { before?: Promise<void>; after?: Promise<void>; reached?: () => void },
  ): RunWrite {
    const real = createRunWrite({
      db,
      writer: { role: () => 'writer', readOnlyReason: () => null },
      clock: createFixedStepClock(T0, 1000),
      ids: createSequentialIdGenerator(),
      tabSession: 'tab_demo_1',
    });
    return (async (kind, prepare, options) => {
      if (gates.before !== undefined) await gates.before;
      return real(
        kind,
        async (ctx) => {
          const prepared = await prepare(ctx);
          gates.reached?.();
          if (gates.after !== undefined) await gates.after;
          return prepared;
        },
        options,
      );
    }) as RunWrite;
  }
  it(
    'keeps preview B pending when confirmation A commits after B was accepted, and B stays subject to the revision check',
    async () => {
      const { db, file, text } = await target(SKIP_ALL);
      const release = deferred<void>();
      const reached = deferred<void>();
      const runWrite = pausingRunWrite(db, {
        after: release.promise,
        reached: () => reached.resolve(),
      });
      const { service } = rig(db, { runWrite });
      const a = ready(await service.preview(text));
      const runningA = service.confirm({ previewId: a.previewId, confirmed: true });
      // A has passed its final preparation check and is waiting just before its transaction.
      await reached.promise;
      expect(await markersOf(db)).toMatchObject([{ status: 'started' }]);
      const b = ready(await service.preview(text));
      expect(b.previewId).not.toBe(a.previewId);
      release.resolve();
      // A reports its real result: it did commit.
      const outcomeA = committed(await runningA);
      expect(outcomeA.revision).toBe(8);
      expect(await data(db)).toEqual(fileData(file));
      const afterA = await data(db);
      // B was not erased (it is not reported as unknown or superseded) and is refused as stale.
      expect(await service.confirm({ previewId: b.previewId, confirmed: true })).toEqual({
        kind: 'stale',
      });
      expect(await data(db)).toEqual(afterA);
      expect(await revisionOf(db)).toBe(8);
      expect(await markersOf(db)).toMatchObject([
        { status: 'committed' },
        { status: 'failed', failureCause: 'stale' },
      ]);
      // B ended with its own stale result and cannot be confirmed again.
      expect(await service.confirm({ previewId: b.previewId, confirmed: true })).toMatchObject({
        kind: 'refused',
        reason: 'superseded',
      });
    },
    TIMEOUT_MS,
  );
  it(
    'keeps preview B pending when confirmation A ends as stale, and B can then commit',
    async () => {
      const { db, file, text } = await target(SKIP_ALL);
      const release = deferred<void>();
      const runWrite = pausingRunWrite(db, { before: release.promise });
      const { service } = rig(db, { runWrite });
      const a = ready(await service.preview(text));
      const runningA = service.confirm({ previewId: a.previewId, confirmed: true });
      // The stored data changes, then a new preview B is accepted against the new revision.
      await db.put('meta', { key: 'storeRevision', value: 8 });
      const b = ready(await service.preview(text));
      release.resolve();
      expect(await runningA).toEqual({ kind: 'stale' });
      expect(await markersOf(db)).toMatchObject([{ status: 'failed', failureCause: 'stale' }]);
      for (const type of BACKUP_ITEM_TYPES) expect((await data(db))[type]).toEqual([]);
      // B was not erased by A's stale cleanup and still commits against the current revision.
      const outcomeB = committed(
        await service.confirm({ previewId: b.previewId, confirmed: true }),
      );
      expect(outcomeB.revision).toBe(9);
      expect(await data(db)).toEqual(fileData(file));
    },
    TIMEOUT_MS,
  );
});
