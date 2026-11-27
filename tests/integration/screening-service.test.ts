// @vitest-environment node
// Task 9.2: ScreeningService end to end against fake-indexeddb with the real runWrite and
// a stub worker that runs the real pure screening pipeline (design 5.8, 5.10, 5.11, 5.12,
// 6, 8.2; ADS-2.1, ADS-2.2, ADS-2.6, ADS-2.7, ADS-2.9, ADS-2.10, ADS-6.8, ADS-12.1).
// Every assertion about stored state reads the IndexedDB stores themselves. Timing is
// controlled with explicit promise gates, never with sleeps. Every value is invented.
//
// Limits of this environment: fake-indexeddb is in-memory; quota errors are simulated.
import { describe, expect, it, vi } from 'vitest';
import { canonicalJson } from '../../src/core/canonical-json.ts';
import { configurationVersion } from '../../src/core/config/index.ts';
import { makePairKey } from '../../src/core/ids.ts';
import { toComparable } from '../../src/core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type Hasher,
  type ReadOnlyReason,
  type RecordId,
  type ScreeningRun,
  type StoredCandidatePair,
  type StoredCase,
  type TabRole,
} from '../../src/core/types.ts';
import type { ImportOutcome } from '../../src/services/import-service.ts';
import type {
  ScreeningOutcome,
  ScreeningStatusEvent,
} from '../../src/services/screening-service.ts';
import type { OperationMarker, PnssfDatabase, WriterRole } from '../../src/storage/index.ts';
import { copy } from '../../src/ui/copy.ts';
import { recId, screenAll } from '../support/candidate.ts';
import { SYNTHETIC_ROW } from '../support/case-file.ts';
import { cfg, configWith } from '../support/compare-pair.ts';
import { decId, decisionEntry } from '../support/decision.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import {
  REFERENCE_DATE,
  csvFile,
  dumpStores,
  fakeFile,
  gate,
  importHarness,
  storeRevision,
} from '../support/import.ts';
import { createStubWorker, demoCase, screeningHarness, seedCases } from '../support/screening.ts';
import { commit, runId, screeningRun, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 60_000;

type Committed = Extract<ScreeningOutcome, { kind: 'committed' }>;
function mustCommit(outcome: unknown): Committed {
  const o = outcome as ScreeningOutcome;
  if (o.kind !== 'committed') throw new Error(`expected committed, got ${o.kind}`);
  return o;
}

function markers(db: PnssfDatabase): Promise<OperationMarker[]> {
  return db.getAll('operations');
}

async function bundledVersion(): Promise<string> {
  return configurationVersion(cfg, createRecordingHasher());
}

/** Stores other than the ones a Screening_Run may add to. */
async function untouched(db: PnssfDatabase): Promise<Record<string, unknown[]>> {
  const all: Record<string, unknown[]> = await dumpStores(db);
  delete all.meta;
  delete all.operations;
  delete all.screeningRuns;
  delete all.candidatePairs;
  delete all.screeningConfigs;
  return all;
}

/** The stores a Screening_Run may add to, without meta and operations. */
async function ruleOutput(db: PnssfDatabase) {
  return {
    runs: (await db.getAll('screeningRuns')) as ScreeningRun[],
    pairs: (await db.getAll('candidatePairs')) as StoredCandidatePair[],
    configs: await db.getAll('screeningConfigs'),
  };
}

/** Expected listed Pair_Keys, from the approved pure chain over the same cases. */
function listedKeys(cases: readonly StoredCase[]): string[] {
  return screenAll(
    cases.map((c) => toComparable(c, cfg)),
    cfg,
  )
    .filter((p) => p.listed)
    .map((p) => p.pairKey)
    .sort();
}

const S1 = demoCase(recId(1), 'SYN-0001');
const S2 = demoCase(recId(2), 'SYN-0002');
const S3 = demoCase(recId(3), 'SYN-0003');
const O4 = demoCase(recId(4), 'SYN-0004', 'other');

function mutableWriter(): WriterRole & { set: (r: TabRole) => void } {
  let role: TabRole = 'writer';
  return {
    role: () => role,
    readOnlyReason: (): ReadOnlyReason | null => (role === 'writer' ? null : 'lock-held-elsewhere'),
    set: (r) => {
      role = r;
    },
  };
}

function rows(...refs: string[]): Record<string, string>[] {
  return refs.map((ref) => ({ ...SYNTHETIC_ROW, case_reference: ref }));
}

describe('ScreeningService: successful runs', () => {
  it(
    'full run: stores one complete run and every listed pair, and nothing else changes',
    async () => {
      const db = await fresh.open();
      const cases = [S1, S2, S3, O4];
      await seedCases(db, cases);
      const before = await untouched(db);
      const h = screeningHarness(db);
      const events: ScreeningStatusEvent[] = [];
      const outcome = mustCommit(
        await h.service.startFullScreeningRun({ onStatus: (e) => events.push(e) }),
      );

      const { runs, pairs, configs } = await ruleOutput(db);
      expect(runs).toEqual([outcome.run]);
      const run = runs[0] as ScreeningRun;
      const version = await bundledVersion();
      expect(run).toEqual({
        screeningRunId: run.screeningRunId,
        scopeKind: 'full',
        recordIdsScreened: [recId(1), recId(2), recId(3), recId(4)],
        pairsCompared: 6,
        expectedPairs: 6,
        candidateCount: listedKeys(cases).length,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        configurationVersion: version,
        screenerVersion: SCREENER_VERSION,
        normalizationVersion: NORMALIZATION_VERSION,
      });
      expect(run.screeningRunId).toMatch(/^run_[0-9a-f-]{36}$/);
      expect(run.startedAt < run.finishedAt).toBe(true);
      expect(pairs.map((p) => p.pairKey).sort()).toEqual(listedKeys(cases));
      for (const p of pairs) {
        expect(p).toMatchObject({
          kind: 'candidate',
          runId: run.screeningRunId,
          runFinishedAt: run.finishedAt,
          configurationVersion: version,
          screenerVersion: SCREENER_VERSION,
          normalizationVersion: NORMALIZATION_VERSION,
          listed: true,
        });
        expect(await db.get('candidatePairs', [run.screeningRunId, p.pairKey])).toEqual(p);
      }
      expect(configs).toEqual([{ configurationVersion: version, config: cfg }]);
      expect(outcome.configurationStored).toBe(true);

      // The worker received the scope, every case of it, and the checked configuration.
      expect(h.worker.received).toHaveLength(1);
      expect(h.worker.received[0]?.scope).toEqual({ kind: 'full', ids: run.recordIdsScreened });
      expect(h.worker.received[0]?.records).toEqual(cases);
      expect(h.worker.received[0]?.config).toEqual(cfg);
      expect(h.worker.received[0]?.configurationVersion).toBe(version);
      expect(h.worker.terminated()).toBe(1);

      expect(await storeRevision(db)).toBe(1);
      expect(h.notified).toEqual([1]);
      expect(await untouched(db)).toEqual(before); // cases, decisions, reserved stores
      expect(await db.count('aiSuggestions')).toBe(0);
      expect(await db.count('humanDecisions')).toBe(0);
      expect((await markers(db)).map((m) => [m.kind, m.status])).toEqual([
        ['screening-run', 'committed'],
      ]);
      expect(events.map((e) => e.kind)).toEqual(['started', 'progress', 'completed']);
      expect(events[1]).toMatchObject({ evaluated: 6, expected: 6, text: 'Compared 6 of 6 pairs' });
    },
    TIMEOUT_MS,
  );

  it('a second full run reuses the stored configuration and leaves the first run unchanged', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2, O4]);
    const h = screeningHarness(db);
    const first = mustCommit(await h.service.startFullScreeningRun());
    const after1 = await ruleOutput(db);
    const second = mustCommit(await h.service.startFullScreeningRun());
    expect(second.configurationStored).toBe(false);
    const after2 = await ruleOutput(db);
    expect(after2.configs).toEqual(after1.configs);
    expect(after2.runs).toHaveLength(2);
    expect(after2.runs.find((r) => r.screeningRunId === first.run.screeningRunId)).toEqual(
      after1.runs[0],
    );
    for (const p of after1.pairs) {
      expect(await db.get('candidatePairs', [p.runId, p.pairKey])).toEqual(p);
    }
    expect(after2.pairs).toHaveLength(after1.pairs.length * 2);
    expect(await storeRevision(db)).toBe(2);
  });

  it('zero kept candidates: the run is stored with no Candidate_Pair', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, O4]);
    const outcome = mustCommit(await screeningHarness(db).service.startFullScreeningRun());
    expect(outcome.run).toMatchObject({ pairsCompared: 1, expectedPairs: 1, candidateCount: 0 });
    expect(await db.count('screeningRuns')).toBe(1);
    expect(await db.count('candidatePairs')).toBe(0);
  });

  it('zero expected pairs (no record, one record): a complete run with nothing compared', async () => {
    const db = await fresh.open();
    const h = screeningHarness(db);
    const empty = mustCommit(await h.service.startFullScreeningRun());
    expect(empty.run).toMatchObject({ recordIdsScreened: [], pairsCompared: 0, expectedPairs: 0 });
    await seedCases(db, [S1]);
    const one = mustCommit(await h.service.startFullScreeningRun());
    expect(one.run).toMatchObject({
      recordIdsScreened: [recId(1)],
      pairsCompared: 0,
      expectedPairs: 0,
      candidateCount: 0,
    });
    expect(h.worker.delivered.map((m) => (m as { kind: string }).kind)).toEqual(['done', 'done']);
    expect(await db.count('screeningRuns')).toBe(2);
    expect(await db.count('candidatePairs')).toBe(0);
    expect(await storeRevision(db)).toBe(2);
  });
});

describe('ScreeningService: automatic run after a committed import', () => {
  it(
    'first import: batch scope; second import: new-new and new-existing pairs only',
    async () => {
      const db = await fresh.open();
      const imports = importHarness(db);
      const h = screeningHarness(db);
      const first = await imports.service.importCaseFile({
        file: csvFile(rows('SYN-0001', 'SYN-0002')),
        referenceDate: REFERENCE_DATE,
      });
      const a1 = mustCommit(await h.service.screenAfterImport(first));
      if (first.kind !== 'committed') throw new Error('import 1 not committed');
      expect(a1.run).toMatchObject({
        scopeKind: 'batch',
        batchId: first.batchId,
        newRecordIds: first.recordIds,
        recordIdsScreened: first.recordIds,
        pairsCompared: 1,
        expectedPairs: 1,
      });

      const second = await imports.service.importCaseFile({
        file: csvFile(rows('SYN-0003', 'SYN-0004')),
        referenceDate: REFERENCE_DATE,
      });
      if (second.kind !== 'committed') throw new Error('import 2 not committed');
      const casesBefore = await db.getAll('cases');
      const a2 = mustCommit(await h.service.screenAfterImport(second));
      expect(h.worker.received[1]?.scope).toEqual({
        kind: 'batch',
        newIds: second.recordIds,
        existingIds: first.recordIds,
      });
      expect(a2.run).toMatchObject({
        scopeKind: 'batch',
        batchId: second.batchId,
        newRecordIds: second.recordIds,
        recordIdsScreened: [...second.recordIds, ...first.recordIds],
        pairsCompared: 5, // 2 x 1 / 2 + 2 x 2
        expectedPairs: 5,
      });
      const existingPair = makePairKey(
        first.recordIds[0] as RecordId,
        first.recordIds[1] as RecordId,
      );
      const pairs2 = (await db.getAll('candidatePairs')).filter(
        (p) => p.runId === a2.run.screeningRunId,
      );
      expect(pairs2).toHaveLength(5); // same baseline content: every pair is listed
      expect(pairs2.map((p) => p.pairKey)).not.toContain(existingPair);
      expect(new Set(pairs2.map((p) => p.relationship))).toEqual(
        new Set(['Same_Batch', 'Cross_Import']),
      );
      expect(await db.getAll('cases')).toEqual(casesBefore);
      expect(await db.count('batches')).toBe(2); // no extra Import_Batch
      expect(await storeRevision(db)).toBe(4); // two imports, two runs
    },
    TIMEOUT_MS,
  );

  it('uses full scope when an earlier stored record is not yet screened', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, O4]); // stored earlier, never screened
    const h = screeningHarness(db);
    const imported = await importHarness(db).service.importCaseFile({
      file: csvFile(rows('SYN-0009')),
      referenceDate: REFERENCE_DATE,
    });
    if (imported.kind !== 'committed') throw new Error('import not committed');
    const outcome = mustCommit(await h.service.screenAfterImport(imported));
    expect(outcome.run.scopeKind).toBe('full');
    expect(outcome.run.newRecordIds).toBeUndefined();
    expect(outcome.run.pairsCompared).toBe(3);
    expect(h.worker.received[0]?.scope.kind).toBe('full');
  });

  it('uses full scope when earlier runs used another configuration version', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, O4]);
    const other = configWith((c) => {
      c.reportingThreshold = 41;
    });
    mustCommit(
      await screeningHarness(db, { service: { config: other } }).service.startFullScreeningRun(),
    );
    const imported = await importHarness(db).service.importCaseFile({
      file: csvFile(rows('SYN-0009')),
      referenceDate: REFERENCE_DATE,
    });
    const outcome = mustCommit(
      await screeningHarness(db, { idStart: 0x200000 }).service.screenAfterImport(imported),
    );
    expect(outcome.run.scopeKind).toBe('full');
    expect(await db.count('screeningConfigs')).toBe(2);
  });

  it('starts once per import and never for an import that was not committed or stored no case', async () => {
    const db = await fresh.open();
    const h = screeningHarness(db);
    const committed = await importHarness(db).service.importCaseFile({
      file: csvFile(rows('SYN-0001')),
      referenceDate: REFERENCE_DATE,
    });
    mustCommit(await h.service.screenAfterImport(committed));
    expect(await h.service.screenAfterImport(committed)).toEqual({
      kind: 'not-started',
      reason: 'already-started',
      message: copy.screeningAlreadyStartedForImport,
    });

    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'lock-held-elsewhere',
    };
    const notSaved = await importHarness(db, {
      writer: readOnly,
      idStart: 0x300000,
    }).service.importCaseFile({
      file: csvFile(rows('SYN-0002')),
      referenceDate: REFERENCE_DATE,
    });
    expect(notSaved.kind).toBe('not-saved');
    const refused: ImportOutcome = await importHarness(db, {
      idStart: 0x400000,
    }).service.importCaseFile({
      file: csvFile(rows('SYN-0003')),
      referenceDate: '2026-02-30',
    });
    expect(refused.kind).toBe('refused');
    const reportOnly = await importHarness(db, { idStart: 0x500000 }).service.importCaseFile({
      file: fakeFile('synthetic-cases.csv', 'unknown_column\r\nx\r\n'),
      referenceDate: REFERENCE_DATE,
    });
    expect(reportOnly).toMatchObject({ kind: 'committed', writeKind: 'import-report' });

    const revision = await storeRevision(db);
    for (const outcome of [notSaved, refused]) {
      expect(await h.service.screenAfterImport(outcome)).toEqual({
        kind: 'not-started',
        reason: 'import-not-committed',
        message: copy.screeningNotStartedImportNotSaved,
      });
    }
    expect(await h.service.screenAfterImport(reportOnly)).toEqual({
      kind: 'not-started',
      reason: 'no-stored-cases',
      message: copy.screeningNotStartedNoCases,
    });
    expect(h.worker.startedCount()).toBe(1);
    expect(await db.count('screeningRuns')).toBe(1);
    expect(await storeRevision(db)).toBe(revision);
  });

  it('a failed automatic run leaves the committed import saved', async () => {
    const db = await fresh.open();
    const imported = await importHarness(db).service.importCaseFile({
      file: csvFile(rows('SYN-0001', 'SYN-0002')),
      referenceDate: REFERENCE_DATE,
    });
    const stored = await dumpStores(db);
    const h = screeningHarness(db, { worker: createStubWorker({ errorAfter: 0 }) });
    expect((await h.service.screenAfterImport(imported)).kind).toBe('incomplete');
    const now = await dumpStores(db);
    expect(now.cases).toEqual(stored.cases);
    expect(now.batches).toEqual(stored.batches);
    expect(now.screeningRuns).toEqual([]);
    expect(await storeRevision(db)).toBe(1);
  });
});

describe('ScreeningService: refusals before any marker or worker', () => {
  it('record limit: refuses with the limit and the current count, nothing written', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2, S3]);
    const before = await dumpStores(db);
    const limited = configWith((c) => {
      c.recordLimit = 2;
    });
    const h = screeningHarness(db, { service: { config: limited } });
    expect(await h.service.startFullScreeningRun()).toEqual({
      kind: 'refused',
      reason: 'record-limit',
      message:
        'Duplicate screening is limited to 2 stored records in this demonstration. There are 3 stored records. No screening was run, and earlier results are unchanged.',
      recordCount: 3,
      recordLimit: 2,
    });
    expect(h.worker.startedCount()).toBe(0);
    expect(await dumpStores(db)).toEqual(before);
    expect(h.notified).toEqual([]);
    // At the limit the run is allowed.
    const at = screeningHarness(db, {
      service: {
        config: configWith((c) => {
          c.recordLimit = 3;
        }),
      },
    });
    mustCommit(await at.service.startFullScreeningRun());
  });

  it('record limit applies to the automatic run after an import (all stored records count)', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2]);
    const imported = await importHarness(db).service.importCaseFile({
      file: csvFile(rows('SYN-0009')),
      referenceDate: REFERENCE_DATE,
    });
    const h = screeningHarness(db, {
      service: {
        config: configWith((c) => {
          c.recordLimit = 2;
        }),
      },
    });
    expect(await h.service.screenAfterImport(imported)).toMatchObject({
      kind: 'refused',
      reason: 'record-limit',
      recordCount: 3,
      recordLimit: 2,
    });
    expect(h.worker.startedCount()).toBe(0);
    expect(await db.count('screeningRuns')).toBe(0);
  });

  it('refuses a configuration that fails validation, with every problem', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2]);
    const broken = structuredClone(cfg) as unknown as { signals: { sex: { weight: number } } };
    broken.signals.sex.weight = 11; // weights no longer add up to 100
    const h = screeningHarness(db, { service: { config: broken } });
    const outcome = await h.service.startFullScreeningRun();
    expect(outcome).toMatchObject({
      kind: 'refused',
      reason: 'invalid-configuration',
      message: copy.screeningConfigurationUnavailable,
    });
    if (outcome.kind === 'refused' && outcome.reason === 'invalid-configuration') {
      expect(outcome.problems.length).toBeGreaterThan(0);
    }
    expect(h.worker.startedCount()).toBe(0);
    expect(await markers(db)).toEqual([]);
    expect(await db.count('screeningConfigs')).toBe(0);
  });

  it('refuses a configuration whose version cannot be verified', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2]);
    let n = 0;
    const unstable: Hasher = {
      sha256Hex: () => {
        n += 1;
        return Promise.resolve(String(n % 10).repeat(64));
      },
    };
    const h = screeningHarness(db, { service: { hasher: unstable } });
    expect(await h.service.startFullScreeningRun()).toMatchObject({
      kind: 'refused',
      reason: 'invalid-configuration',
    });
    expect(h.worker.startedCount()).toBe(0);
    expect(await markers(db)).toEqual([]);
  });

  it('read-only tab: refused before any marker, worker, or read of the configuration', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2]);
    const readOnly: WriterRole = {
      role: () => 'read-only',
      readOnlyReason: () => 'no-web-locks',
    };
    const h = screeningHarness(db, { writer: readOnly });
    expect(await h.service.startFullScreeningRun()).toEqual({
      kind: 'refused',
      reason: 'not-writer',
      readOnlyReason: 'no-web-locks',
      message: copy.readOnlyExplanation,
    });
    expect(h.worker.startedCount()).toBe(0);
    expect(await markers(db)).toEqual([]);
    expect(await storeRevision(db)).toBe(0);
  });
});

describe('ScreeningService: decision snapshots and history', () => {
  it('stores a snapshot for an unlisted pair with decisions, and never changes a decision', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2, O4]);
    const unlisted = makePairKey(recId(1), recId(4));
    const listed = makePairKey(recId(1), recId(2));
    const entries = [
      decisionEntry({
        decisionEntryId: decId(1),
        pairKey: unlisted,
        recordIds: [recId(1), recId(4)],
      }),
      decisionEntry({
        decisionEntryId: decId(2),
        pairKey: listed,
        recordIds: [recId(1), recId(2)],
      }),
    ];
    await commit(db, ['decisionEntries'], async (tx) => {
      for (const e of entries) await tx.objectStore('decisionEntries').add(e);
    });
    const outcome = mustCommit(await screeningHarness(db).service.startFullScreeningRun());
    const pairs = await db.getAll('candidatePairs');
    const byKey = new Map(pairs.map((p) => [p.pairKey, p]));
    expect(byKey.get(unlisted)).toMatchObject({ kind: 'decision-snapshot', listed: false });
    expect(byKey.get(listed)).toMatchObject({ kind: 'candidate', listed: true });
    expect(pairs.filter((p) => p.pairKey === listed)).toHaveLength(1);
    expect(outcome.snapshotCount).toBe(1);
    expect(outcome.run.candidateCount).toBe(pairs.length - 1);
    expect(await db.getAll('decisionEntries')).toEqual(
      [...entries].sort((a, b) => a.decisionEntryId.localeCompare(b.decisionEntryId)),
    );
  });
});

describe('ScreeningService: failures store nothing and keep earlier results', () => {
  async function withEarlierRun() {
    const db = await fresh.open();
    await seedCases(db, [S1, S2, S3, O4]);
    mustCommit(await screeningHarness(db, { idStart: 0x900000 }).service.startFullScreeningRun());
    return { db, before: await dumpStores(db), revision: await storeRevision(db) };
  }

  async function expectUnchanged(db: PnssfDatabase, before: Record<string, unknown[]>) {
    const now: Record<string, unknown[]> = await dumpStores(db);
    const was: Record<string, unknown[]> = { ...before };
    delete now.operations;
    delete was.operations;
    expect(now).toEqual(was);
  }

  const tampered: [string, (m: unknown[]) => unknown[]][] = [
    [
      'a candidates message is missing',
      (m) => m.filter((x) => (x as { kind: string }).kind !== 'candidates'),
    ],
    ['a candidates message is repeated', (m) => [...m.slice(0, 2), m[1], ...m.slice(2)]],
    [
      'done reports a wrong keptCount',
      (m) =>
        m.map((x) =>
          (x as { kind: string }).kind === 'done' ? { ...(x as object), keptCount: 99 } : x,
        ),
    ],
    [
      'done reports a wrong evaluated count',
      (m) =>
        m.map((x) =>
          (x as { kind: string }).kind === 'done' ? { ...(x as object), evaluated: 5 } : x,
        ),
    ],
    [
      'a message belongs to another run',
      (m) => m.map((x) => ({ ...(x as object), runId: runId(77) })),
    ],
    ['a malformed message arrives', (m) => [42, ...m]],
  ];
  for (const [name, transform] of tampered) {
    it(`incomplete worker result (${name}): refused, nothing stored`, async () => {
      const { db, before, revision } = await withEarlierRun();
      const h = screeningHarness(db, { worker: createStubWorker({ transform }) });
      const events: ScreeningStatusEvent[] = [];
      const outcome = await h.service.startFullScreeningRun({ onStatus: (e) => events.push(e) });
      expect(outcome).toMatchObject({ kind: 'incomplete', message: copy.screeningIncomplete });
      expect(outcome.kind === 'incomplete' && outcome.write).toMatchObject({
        kind: 'preparation-failed',
        failureCause: 'count-mismatch',
        failureRecorded: true,
      });
      await expectUnchanged(db, before);
      expect(await storeRevision(db)).toBe(revision);
      expect(h.notified).toEqual([]);
      expect(events.at(-1)).toEqual({ kind: 'failed', message: copy.screeningIncomplete });
      expect((await markers(db)).filter((m) => m.status !== 'committed')).toMatchObject([
        { status: 'failed', failureCause: 'count-mismatch' },
      ]);
    });
  }

  for (const [name, options] of [
    ['a worker error event', { errorAfter: 1 }],
    ['a worker that cannot start', { failToStart: true }],
  ] as const) {
    it(`${name}: refused as incomplete, nothing stored`, async () => {
      const { db, before, revision } = await withEarlierRun();
      const outcome = await screeningHarness(db, {
        worker: createStubWorker(options),
      }).service.startFullScreeningRun();
      expect(outcome).toMatchObject({
        kind: 'incomplete',
        message: copy.screeningIncomplete,
        write: { kind: 'preparation-failed', failureCause: 'worker-error' },
      });
      await expectUnchanged(db, before);
      expect(await storeRevision(db)).toBe(revision);
      expect((await markers(db)).filter((m) => m.status !== 'committed')).toMatchObject([
        { status: 'failed', failureCause: 'worker-error' },
      ]);
    });
  }
  it('earlier results stay stored and readable while a run is in progress', async () => {
    const { db, before } = await withEarlierRun();
    const release = gate();
    const h = screeningHarness(db, {
      worker: createStubWorker({ hold: { at: 1, until: release.wait } }),
    });
    const events: ScreeningStatusEvent[] = [];
    const pending = h.service.startFullScreeningRun({ onStatus: (e) => events.push(e) });
    await vi.waitFor(() => {
      expect(h.worker.delivered).toHaveLength(1);
    });
    expect(h.service.isRunning()).toBe(true);
    expect(events.map((e) => e.kind)).toEqual(['started', 'progress']);
    await expectUnchanged(db, before);
    expect(await h.service.startFullScreeningRun()).toEqual({
      kind: 'refused',
      reason: 'already-running',
      message: copy.screeningAlreadyRunning,
    });
    release.open();
    mustCommit(await pending);
    expect(h.service.isRunning()).toBe(false);
    expect(await db.count('screeningRuns')).toBe(2);
  });

  it('Stale_Write: another write during preparation refuses the run', async () => {
    const { db } = await withEarlierRun();
    const release = gate();
    const h = screeningHarness(db, {
      worker: createStubWorker({ hold: { at: 0, until: release.wait } }),
    });
    const pending = h.service.startFullScreeningRun();
    await vi.waitFor(() => {
      expect(h.worker.received).toHaveLength(1);
    });
    const other = await fresh.open();
    const imported = await importHarness(other, { idStart: 0xa00000 }).service.importCaseFile({
      file: csvFile(rows('SYN-0010')),
      referenceDate: REFERENCE_DATE,
    });
    expect(imported.kind).toBe('committed');
    const beforeRelease = await dumpStores(db);
    release.open();
    const outcome = await pending;
    expect(outcome).toMatchObject({ kind: 'not-saved', write: { kind: 'stale' } });
    expect(outcome.kind === 'not-saved' && outcome.message).toBe(copy.writeStaleNotice);
    const now: Record<string, unknown[]> = await dumpStores(db);
    const was: Record<string, unknown[]> = { ...beforeRelease };
    delete now.operations;
    delete was.operations;
    expect(now).toEqual(was);
    expect(h.notified).toEqual([]);
  });

  it('writer role lost during preparation: no commit transaction, nothing stored', async () => {
    const { db, before, revision } = await withEarlierRun();
    const writer = mutableWriter();
    const release = gate();
    const h = screeningHarness(db, {
      writer,
      worker: createStubWorker({ hold: { at: 0, until: release.wait } }),
    });
    const pending = h.service.startFullScreeningRun();
    await vi.waitFor(() => {
      expect(h.worker.received).toHaveLength(1);
    });
    writer.set('read-only');
    release.open();
    const outcome = await pending;
    expect(outcome).toMatchObject({
      kind: 'not-saved',
      message: copy.readOnlyExplanation,
      write: { kind: 'not-writer', failureRecorded: true },
    });
    await expectUnchanged(db, before);
    expect(await storeRevision(db)).toBe(revision);
  });

  it('ConstraintError in the commit transaction: rolled back, earlier run unchanged', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2]);
    // The service takes the operation identifier first, then the run identifier.
    const clash = runId(0x100001);
    await commit(db, ['screeningRuns'], async (tx) => {
      await tx
        .objectStore('screeningRuns')
        .add(screeningRun(clash, '2026-11-01T10:00:00.000Z', [recId(1), recId(2)]));
    });
    const before = await dumpStores(db);
    const outcome = await screeningHarness(db).service.startFullScreeningRun();
    expect(outcome).toMatchObject({
      kind: 'not-saved',
      message: copy.writeConstraintNotice,
      write: { kind: 'aborted', cause: 'constraint' },
    });
    await expectUnchanged(db, before);
    expect(await storeRevision(db)).toBe(0);
  });

  it('simulated quota error in the commit transaction: rolled back, nothing stored', async () => {
    const { db, before, revision } = await withEarlierRun();
    const original = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      const request = original.apply(this, args);
      if (this.name === 'candidatePairs') {
        (this.transaction as unknown as { _abort: (name: string) => void })._abort(
          'QuotaExceededError',
        );
      }
      return request;
    });
    const outcome = await screeningHarness(db).service.startFullScreeningRun();
    vi.restoreAllMocks();
    expect(outcome).toMatchObject({
      kind: 'not-saved',
      message: copy.writeQuotaNotice,
      write: { kind: 'aborted', cause: 'quota' },
    });
    await expectUnchanged(db, before);
    expect(await storeRevision(db)).toBe(revision);
  });

  it('commits exactly one Store_Revision increment and stores the configuration only once', async () => {
    const db = await fresh.open();
    await seedCases(db, [S1, S2]);
    const writes: string[][] = [];
    const original = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      if (args[1] === 'readwrite')
        writes.push([...(typeof args[0] === 'string' ? [args[0]] : args[0])].sort());
      return original.apply(this, args);
    });
    mustCommit(await screeningHarness(db).service.startFullScreeningRun());
    vi.restoreAllMocks();
    expect(writes).toEqual([
      ['meta', 'operations'],
      ['candidatePairs', 'meta', 'operations', 'screeningConfigs', 'screeningRuns'],
    ]);
    expect(await storeRevision(db)).toBe(1);
    expect(canonicalJson((await db.getAll('screeningConfigs'))[0])).toBe(
      canonicalJson({ configurationVersion: await bundledVersion(), config: cfg }),
    );
  });
});
