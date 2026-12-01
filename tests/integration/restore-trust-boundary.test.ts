// @vitest-environment node
// Task 22.1 trust-boundary hardening: a validated backup that is altered before planning is refused,
// every recoverable failure is a fixed value-free refusal, and duplicate JSON keys are a documented
// limitation. All data is invented. No assertion prints a rejected value.
import 'fake-indexeddb/auto';
import { IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import {
  BACKUP_ITEM_TYPES,
  planRestore,
  validateBackup,
  type RestoreCheck,
  type RestoreRefusal,
  type RestoreValidationDependencies,
  type ValidatedBackup,
} from '../../src/core/backup/index.ts';
import type { StoreSnapshotIndex } from '../../src/core/types.ts';
import { createBackupRestoreChecker } from '../../src/services/backup-restore-checker.ts';
import { dumpStores } from '../support/import.ts';
import {
  buildRealBackup,
  checkerFor,
  leaks,
  nodeHasher,
  parsedBackup,
  seedStore,
} from '../support/restore.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
afterEach(() => {
  vi.restoreAllMocks();
});

function emptyIndex(revision: number | null = 0): StoreSnapshotIndex {
  const canonicalById = {} as StoreSnapshotIndex['canonicalById'];
  for (const type of BACKUP_ITEM_TYPES) canonicalById[type] = new Map();
  return { canonicalById, storeRevision: revision };
}
function deps(
  over: Partial<RestoreValidationDependencies> = {},
  snapshot: StoreSnapshotIndex = emptyIndex(5),
): RestoreValidationDependencies {
  return {
    hasher: nodeHasher,
    verifyConfigEnvelope: () => Promise.resolve(true),
    loadExisting: () => Promise.resolve(snapshot),
    ...over,
  };
}
async function validated(
  snapshot: StoreSnapshotIndex = emptyIndex(5),
): Promise<{ backup: ValidatedBackup; snapshot: StoreSnapshotIndex }> {
  const result = await validateBackup(await buildRealBackup(), deps({}, snapshot));
  if (!result.ok) throw new Error(`expected a valid backup, got ${result.stage}`);
  return { backup: result.backup, snapshot };
}
function refusedPlan(check: RestoreCheck, code: string, stage: string): RestoreRefusal {
  expect(check.ok).toBe(false);
  if (check.ok) throw new Error('expected a refusal');
  expect(check.details[0]?.code).toBe(code);
  expect(check.stage).toBe(stage);
  expect('plan' in check).toBe(false);
  expect('preview' in check).toBe(false);
  return check;
}
function refusedCheck(check: RestoreCheck, stage: string): RestoreRefusal {
  expect(check.ok).toBe(false);
  if (check.ok) throw new Error('expected a refusal');
  expect(check.stage).toBe(stage);
  expect('plan' in check).toBe(false);
  return check;
}

describe('a validated backup is bound to what was validated', () => {
  it(
    'still produces a plan when nothing changed, also when planned twice',
    async () => {
      const { backup, snapshot } = await validated();
      const first = planRestore(backup, snapshot);
      const second = planRestore(backup, snapshot);
      expect(first.ok && second.ok).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a nested record changed after validation',
    async () => {
      const { backup, snapshot } = await validated();
      const item = backup.file.sections.sourceData.cases[0] as unknown as Record<string, unknown>;
      item.rowNumber = 999;
      refusedPlan(planRestore(backup, snapshot), 'altered-after-validation', 'checksum');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a nested value changed deep inside a candidate pair',
    async () => {
      const { backup, snapshot } = await validated();
      const pair = backup.file.sections.ruleOutput.candidatePairs[0];
      pair?.explanation.notes.push('Added after validation.');
      refusedPlan(planRestore(backup, snapshot), 'altered-after-validation', 'checksum');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses an item added to or removed from a section array',
    async () => {
      const added = await validated();
      const cases = added.backup.file.sections.sourceData.cases;
      cases.push(structuredClone(cases[0]) as (typeof cases)[number]);
      refusedPlan(
        planRestore(added.backup, added.snapshot),
        'altered-after-validation',
        'checksum',
      );
      const removed = await validated();
      removed.backup.file.sections.reviewDispositions.decisionEntries.pop();
      refusedPlan(
        planRestore(removed.backup, removed.snapshot),
        'altered-after-validation',
        'checksum',
      );
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a changed, added, or removed entry of the existing snapshot instead of deciding on it',
    async () => {
      const file = parsedBackup(await buildRealBackup());
      const caseItem = file.sections.sourceData.cases[0];
      if (caseItem === undefined) throw new Error('fixture has no case');
      const text = canonicalJson(caseItem);
      const build = () => {
        const snapshot = emptyIndex(5);
        snapshot.canonicalById.case.set(caseItem.recordId, text);
        return snapshot;
      };
      // The unaltered snapshot treats the case as already present.
      const base = await validated(build());
      const plain = planRestore(base.backup, base.snapshot);
      expect(plain.ok && plain.preview.identicalItems.case).toBe(1);
      // Changing the stored text would turn "identical" into a conflict; it is refused instead.
      const changed = await validated(build());
      changed.snapshot.canonicalById.case.set(caseItem.recordId, `${text} `);
      refusedPlan(
        planRestore(changed.backup, changed.snapshot),
        'altered-after-validation',
        'store',
      );
      // Removing the entry would turn "identical" into "new".
      const removed = await validated(build());
      removed.snapshot.canonicalById.case.delete(caseItem.recordId);
      refusedPlan(
        planRestore(removed.backup, removed.snapshot),
        'altered-after-validation',
        'store',
      );
      // Adding an entry would hide a new item.
      const added = await validated(build());
      added.snapshot.canonicalById.batch.set('bat_00000000-0000-4000-8000-0000000000aa', '{}');
      refusedPlan(planRestore(added.backup, added.snapshot), 'altered-after-validation', 'store');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses an unusable revision before anything else and a forged or foreign snapshot',
    async () => {
      const { backup, snapshot } = await validated();
      (snapshot as { storeRevision: unknown }).storeRevision = Number.NaN;
      refusedPlan(planRestore(backup, snapshot), 'store-revision', 'store');
      const other = await validated();
      refusedPlan(planRestore(other.backup, emptyIndex(5)), 'store-unreadable', 'store');
    },
    TIMEOUT_MS,
  );

  it(
    'says nothing about the content that was changed',
    async () => {
      const { backup, snapshot } = await validated();
      (backup.file.sections.sourceData.cases[0] as unknown as Record<string, unknown>).rowNumber =
        'SECRET-VALUE';
      expect(leaks(planRestore(backup, snapshot), ['SECRET-VALUE'])).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe('every recoverable failure is a fixed, value-free refusal', () => {
  it('refuses a Blob that cannot be read, without reading the store', async () => {
    const open = vi.fn(() => Promise.reject(new Error('SECRET-OPEN')));
    const blob = new Blob(['{}']);
    vi.spyOn(blob, 'arrayBuffer').mockRejectedValue(new Error('SECRET-READ'));
    const result = await validateBackup(blob, deps({ loadExisting: open }));
    const check = refusedCheck(result as RestoreCheck, 'json');
    expect(check.details[0]?.code).toBe('unreadable');
    expect(leaks(check, ['SECRET', 'Error', 'at '])).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it('refuses a Blob over the limit without reading it', async () => {
    const blob = new Blob([new Uint8Array(20_000_001)]);
    const read = vi.spyOn(blob, 'arrayBuffer');
    const check = refusedCheck((await validateBackup(blob, deps())) as RestoreCheck, 'size');
    expect(check.details[0]?.code).toBe('too-large');
    expect(read).not.toHaveBeenCalled();
  });

  it(
    'refuses a hasher that fails',
    async () => {
      const hasher = { sha256Hex: () => Promise.reject(new Error('SECRET-HASH')) };
      const check = refusedCheck(
        (await validateBackup(await buildRealBackup(), deps({ hasher }))) as RestoreCheck,
        'checksum',
      );
      expect(check.details[0]?.code).toBe('checksum-failed');
      expect(leaks(check, ['SECRET'])).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it.each([
    ['returns false', () => Promise.resolve(false)],
    ['rejects', () => Promise.reject(new Error('SECRET-VERIFY'))],
    [
      'throws',
      () => {
        throw new Error('SECRET-VERIFY');
      },
    ],
  ] as const)(
    'refuses every configuration when the verifier %s',
    async (_name, verify) => {
      const check = refusedCheck(
        (await validateBackup(
          await buildRealBackup(),
          deps({ verifyConfigEnvelope: verify }),
        )) as RestoreCheck,
        'references',
      );
      expect(check.details.map((d) => d.code)).toContain('configuration-invalid');
      expect(leaks(check, ['SECRET'])).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a store that cannot be read',
    async () => {
      const loadExisting = () => Promise.reject(new Error('SECRET-STORE'));
      const check = refusedCheck(
        (await validateBackup(await buildRealBackup(), deps({ loadExisting }))) as RestoreCheck,
        'store',
      );
      expect(check.details[0]?.code).toBe('store-unreadable');
      expect(leaks(check, ['SECRET'])).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'turns an unexpected validation exception into a fixed refusal at the running stage',
    async () => {
      const broken = { storeRevision: 1, canonicalById: {} } as unknown as StoreSnapshotIndex;
      const check = refusedCheck(
        (await validateBackup(await buildRealBackup(), deps({}, broken))) as RestoreCheck,
        'store',
      );
      expect(check.details[0]?.code).toBe('unexpected-error');
      expect(check.problems).toEqual([
        'The backup could not be checked because of an unexpected problem. Nothing was stored.',
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    'turns an unexpected planning exception into a fixed refusal with no plan',
    async () => {
      const { backup, snapshot } = await validated();
      (snapshot.canonicalById.case as { get: unknown }).get = () => {
        throw new Error('SECRET-GET');
      };
      const check = refusedPlan(planRestore(backup, snapshot), 'unexpected-error', 'id-conflict');
      expect(leaks(check, ['SECRET'])).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    'turns a failing database into a fixed refusal and writes nothing',
    async () => {
      const text = await buildRealBackup();
      const db = await fresh.open();
      await seedStore(db, parsedBackup(text));
      const before = JSON.stringify(await dumpStores(db));
      const writes = ['add', 'put', 'delete', 'clear'].map((name) =>
        vi.spyOn(IDBObjectStore.prototype, name as 'add'),
      );
      const failing = createFailingChecker();
      const check = refusedCheck(await failing.check(text), 'store');
      expect(check.details[0]?.code).toBe('store-unreadable');
      expect(leaks(check, ['SECRET'])).toEqual([]);
      const blob = new Blob([text]);
      vi.spyOn(blob, 'arrayBuffer').mockRejectedValue(new Error('SECRET-READ'));
      refusedCheck(await checkerFor(db).check(blob), 'json');
      for (const spy of writes) expect(spy).not.toHaveBeenCalled();
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
    },
    TIMEOUT_MS,
  );
});

function createFailingChecker() {
  return createBackupRestoreChecker({
    openDatabase: () => Promise.reject(new Error('SECRET-OPEN')),
    hasher: nodeHasher,
  });
}

describe('duplicate JSON object keys (documented limitation)', () => {
  it(
    'checks and hashes the parsed representation, where the last value wins',
    async () => {
      const text = await buildRealBackup();
      const match = /"rowNumber":(\d+)/.exec(text);
      if (match === null) throw new Error('fixture has no rowNumber');
      const db = await fresh.open();
      const checker = checkerFor(db);
      // The first, invalid value is overwritten by the last, valid one: the original text is NOT
      // rejected, because JSON.parse cannot report a repeated key. The restored value is the parsed one.
      const firstBad = text.replace(match[0], `"rowNumber":"bad","rowNumber":${match[1] ?? '0'}`);
      expect((await checker.check(firstBad)).ok).toBe(true);
      // The last value is the one checked: an invalid last value is refused by the schema.
      const lastBad = text.replace(match[0], `"rowNumber":${match[1] ?? '0'},"rowNumber":"bad"`);
      expect(refusedCheck(await checker.check(lastBad), 'schema').stage).toBe('schema');
    },
    TIMEOUT_MS,
  );
});
