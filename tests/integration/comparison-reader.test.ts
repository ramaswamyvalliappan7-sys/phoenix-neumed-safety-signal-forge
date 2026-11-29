// @vitest-environment node
// Task 11.5: the read-only ComparisonReader (design 5.12, 7, 12.5, Decision D8; ADS-9.1,
// ADS-9.6, ADS-11.5, ADS-11.6, ADS-11.8). Stored results come from the real ScreeningService
// (stub worker running the real pure pipeline); dispositions from the real ReviewService.
// Inconsistent stored evidence (an extra run, a decision snapshot, a run whose scope does not
// cover the pair, a missing case) is planted directly in the test database to check that the
// reader reports it truthfully and changes nothing. All data is invented.
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import type { PairKey, ScreeningRun, StoredCandidatePair } from '../../src/core/types.ts';
import {
  comparisonCurrency,
  createComparisonReader,
  parsePairKey,
  type ComparisonReader,
} from '../../src/services/comparison-reader.ts';
import { getCandidatePair, getScreeningRun, type PnssfDatabase } from '../../src/storage/index.ts';
import { recId } from '../support/candidate.ts';
import { dumpStores } from '../support/import.ts';
import { form, mustCommit, reviewFixture, reviewHarness } from '../support/review.ts';
import { demoCase, screeningHarness, seedCases } from '../support/screening.ts';
import { commit, runId, withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const LATER = '2026-11-05T08:00:00.000Z';

function readerFor(db: PnssfDatabase): ComparisonReader {
  return createComparisonReader({ openDatabase: () => Promise.resolve(db) });
}

async function storedRun(db: PnssfDatabase, id: ScreeningRun['screeningRunId']) {
  const run = await getScreeningRun(db, id);
  if (run === undefined) throw new Error('run missing');
  return run;
}

async function storedPairOf(db: PnssfDatabase, id: ScreeningRun['screeningRunId'], key: PairKey) {
  const pair = await getCandidatePair(db, id, key);
  if (pair === undefined) throw new Error('pair missing');
  return pair;
}

/** Plants a further committed run and one stored pair of it (test data only). */
async function plant(db: PnssfDatabase, run: ScreeningRun, pair: StoredCandidatePair) {
  await commit(db, ['screeningRuns', 'candidatePairs'], async (tx) => {
    await tx.objectStore('screeningRuns').add(run);
    await tx.objectStore('candidatePairs').add(pair);
  });
}

function copyOfRun(base: ScreeningRun, n: number, extra: Partial<ScreeningRun> = {}): ScreeningRun {
  return {
    ...structuredClone(base),
    screeningRunId: runId(n),
    startedAt: LATER,
    finishedAt: LATER,
    ...extra,
  };
}

function copyOfPair(
  base: StoredCandidatePair,
  run: ScreeningRun,
  extra: Partial<StoredCandidatePair> = {},
): StoredCandidatePair {
  return {
    ...structuredClone(base),
    runId: run.screeningRunId,
    runFinishedAt: run.finishedAt,
    ...extra,
  };
}

describe('ComparisonReader: identifiers', () => {
  it('parses only well-formed Pair_Keys with the lower Record_ID first', () => {
    expect(parsePairKey(`${recId(1)}|${recId(2)}`)).toEqual([recId(1), recId(2)]);
    expect(parsePairKey(`${recId(2)}|${recId(1)}`)).toBeNull();
    expect(parsePairKey(`${recId(1)}|${recId(1)}`)).toBeNull();
    expect(parsePairKey(`${recId(1)}|${recId(2)}|${recId(3)}`)).toBeNull();
    expect(parsePairKey('DSS-0001|DSS-0001')).toBeNull();
    expect(parsePairKey(42)).toBeNull();
  });

  it('returns null for a malformed Screening_Run_ID or Pair_Key without opening storage', async () => {
    const open = vi.fn(() => Promise.reject(new Error('must not open')));
    const reader = createComparisonReader({ openDatabase: open });
    const key = `${recId(1)}|${recId(2)}`;
    await expect(reader.getComparison('run_x', key)).resolves.toBeNull();
    await expect(reader.getComparison(runId(1), `${recId(2)}|${recId(1)}`)).resolves.toBeNull();
    await expect(reader.getComparison(runId(1), 'SYN-0001|SYN-0002')).resolves.toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it('returns null for a missing Screening_Run or a pair the run did not store', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const key = fx.pairKeys[0] as PairKey;
    const reader = readerFor(db);
    await expect(reader.getComparison(runId(9), key)).resolves.toBeNull();
    await expect(reader.getComparison(fx.runId, `${recId(1)}|${recId(7)}`)).resolves.toBeNull();
  });
});

describe('ComparisonReader: which result is current', () => {
  it('reports a listed pair of the most recent comparing run as current, with its records', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const pair = fx.pairs[0] as StoredCandidatePair;
    const before = JSON.stringify(await dumpStores(db));
    const data = await readerFor(db).getComparison(fx.runId, pair.pairKey);
    expect(data).not.toBeNull();
    expect(data?.currency).toBe('current');
    expect(data?.latestComparingRunId).toBe(fx.runId);
    expect(data?.pair).toEqual(pair);
    expect(data?.run.screeningRunId).toBe(fx.runId);
    expect(data?.records.map((r) => r.recordId)).toEqual([pair.lowerId, pair.higherId]);
    expect(data?.records.map((r) => r.stored?.recordId)).toEqual([pair.lowerId, pair.higherId]);
    expect(data?.bandLabels[pair.configurationVersion]?.[pair.band]).toEqual(expect.any(String));
    expect(data?.history).toEqual([]);
    expect(data?.currentDisposition).toBeNull();
    expect(JSON.stringify(await dumpStores(db))).toBe(before);
  });

  it('labels a stored candidate superseded by a later run and never substitutes the later result', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const key = fx.pairKeys[0] as PairKey;
    const run1 = await storedRun(db, fx.runId);
    const later = copyOfRun(run1, 1);
    await plant(db, later, copyOfPair(await storedPairOf(db, fx.runId, key), later));
    const reader = readerFor(db);

    const earlier = await reader.getComparison(fx.runId, key);
    expect(earlier?.currency).toBe('superseded');
    expect(earlier?.latestComparingRunId).toBe(later.screeningRunId);
    expect(earlier?.pair.runId).toBe(fx.runId);
    expect(earlier?.run.screeningRunId).toBe(fx.runId);

    const latest = await reader.getComparison(later.screeningRunId, key);
    expect(latest?.currency).toBe('current');
    expect(latest?.pair.runId).toBe(later.screeningRunId);
  });

  it('a real second full run supersedes the first run for every pair', async () => {
    const db = await fresh.open();
    await seedCases(
      db,
      [1, 2, 3].map((n) => demoCase(recId(n), `SYN-000${String(n)}`)),
    );
    // One harness, so one clock: run 2 finishes after run 1.
    const harness = screeningHarness(db);
    const first = await harness.service.startFullScreeningRun();
    const second = await harness.service.startFullScreeningRun();
    if (first.kind !== 'committed' || second.kind !== 'committed') throw new Error('not committed');
    expect(second.run.finishedAt > first.run.finishedAt).toBe(true);
    const keys = (await db.getAll('candidatePairs'))
      .filter((p) => p.runId === first.run.screeningRunId)
      .map((p) => p.pairKey);
    expect(keys).toHaveLength(3);
    for (const key of keys) {
      const old = await readerFor(db).getComparison(first.run.screeningRunId, key);
      const now = await readerFor(db).getComparison(second.run.screeningRunId, key);
      expect(old?.currency).toBe('superseded');
      expect(old?.latestComparingRunId).toBe(second.run.screeningRunId);
      expect(old?.pair.runId).toBe(first.run.screeningRunId);
      expect(now?.currency).toBe('current');
    }
  });
  it('reports a decision snapshot of the most recent comparing run as not listed', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const key = fx.pairKeys[0] as PairKey;
    const later = copyOfRun(await storedRun(db, fx.runId), 2);
    const snapshot = copyOfPair(await storedPairOf(db, fx.runId, key), later, {
      kind: 'decision-snapshot',
      listed: false,
    });
    await plant(db, later, snapshot);
    const data = await readerFor(db).getComparison(later.screeningRunId, key);
    expect(data?.currency).toBe('not-listed');
    expect(data?.pair.kind).toBe('decision-snapshot');
    expect((await readerFor(db).getComparison(fx.runId, key))?.currency).toBe('superseded');
  });

  it('reports a listed candidate whose run kind is candidate but listed is false as not listed', () => {
    const run = {
      screeningRunId: runId(3),
      scopeKind: 'full',
      recordIdsScreened: [recId(1), recId(2)],
      // A complete run of two records compared one pair (counters as stored by the service).
      pairsCompared: 1,
      expectedPairs: 1,
    };
    const pair = {
      runId: runId(3),
      lowerId: recId(1),
      higherId: recId(2),
      kind: 'candidate',
      listed: false,
    };
    expect(comparisonCurrency([run as ScreeningRun], pair as StoredCandidatePair).currency).toBe(
      'not-listed',
    );
  });

  it('never reports current when the stored run does not establish that it compared the pair', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const pair = await storedPairOf(db, fx.runId, fx.pairKeys[0] as PairKey);
    const run1 = await storedRun(db, fx.runId);

    // A later full run that did not screen one of the two records, yet stored the pair.
    const narrow = copyOfRun(run1, 4, {
      recordIdsScreened: run1.recordIdsScreened.filter((id) => id !== pair.higherId),
    });
    await plant(db, narrow, copyOfPair(pair, narrow));
    const narrowData = await readerFor(db).getComparison(narrow.screeningRunId, pair.pairKey);
    expect(narrowData?.currency).toBe('scope-unverified');
    expect(narrowData?.latestComparingRunId).toBe(fx.runId);

    // A later batch run whose new records include neither record of the pair.
    const batch = copyOfRun(run1, 5, {
      scopeKind: 'batch',
      newRecordIds: [recId(99)],
      recordIdsScreened: [...run1.recordIdsScreened, recId(99)],
    });
    await plant(db, batch, copyOfPair(pair, batch));
    expect((await readerFor(db).getComparison(batch.screeningRunId, pair.pairKey))?.currency).toBe(
      'scope-unverified',
    );
    // The first run still covers the pair and is still the most recent comparing run.
    expect((await readerFor(db).getComparison(fx.runId, pair.pairKey))?.currency).toBe('current');
  });

  it('reports scope-unverified with no comparing run when no run covers the pair', () => {
    const run = { screeningRunId: runId(6), scopeKind: 'full', recordIdsScreened: [recId(1)] };
    const pair = {
      runId: runId(6),
      lowerId: recId(1),
      higherId: recId(2),
      kind: 'candidate',
      listed: true,
    };
    expect(comparisonCurrency([run as ScreeningRun], pair as StoredCandidatePair)).toEqual({
      currency: 'scope-unverified',
      latestComparingRunId: null,
    });
  });
});

describe('ComparisonReader: stored cases and history', () => {
  it('reports a missing stored case as missing and leaves every store unchanged', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const pair = fx.pairs[0] as StoredCandidatePair;
    // Test data only: remove the stored cases to simulate inconsistent storage.
    await commit(db, ['cases'], async (tx) => {
      await tx.objectStore('cases').delete(pair.higherId);
    });
    const before = JSON.stringify(await dumpStores(db));
    const one = await readerFor(db).getComparison(fx.runId, pair.pairKey);
    expect(one?.records.map((r) => r.stored === null)).toEqual([false, true]);
    await commit(db, ['cases'], async (tx) => {
      await tx.objectStore('cases').delete(pair.lowerId);
    });
    const both = await readerFor(db).getComparison(fx.runId, pair.pairKey);
    expect(both?.records.map((r) => r.stored)).toEqual([null, null]);
    expect(both?.records.map((r) => r.recordId)).toEqual([pair.lowerId, pair.higherId]);
    expect(both?.pair).toEqual(pair);
    expect(JSON.stringify((await dumpStores(db)).candidatePairs)).toBe(
      JSON.stringify(JSON.parse(before).candidatePairs),
    );
  });

  it('returns the complete chronological history of the Pair_Key only, and its latest entry', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const [k1, k2] = fx.pairKeys as [PairKey, PairKey];
    const h = reviewHarness(db);
    const first = mustCommit(
      await h.service.submitDisposition({ target: { runId: fx.runId, pairKey: k1 }, form: form() }),
    );
    mustCommit(
      await h.service.submitDisposition({
        target: { runId: fx.runId, pairKey: k2 },
        form: form({ disposition: 'Not a duplicate' }),
      }),
    );
    const third = mustCommit(
      await h.service.submitDisposition({
        target: { runId: fx.runId, pairKey: k1 },
        form: form({ disposition: 'Insufficient information' }),
      }),
    );
    const data = await readerFor(db).getComparison(fx.runId, k1);
    expect(data?.history).toEqual([first.entry, third.entry]);
    expect(data?.currentDisposition).toEqual(third.entry);
    expect(data?.history.every((e) => e.pairKey === k1)).toBe(true);
    expect(data?.bandLabels[first.entry.configurationVersion]).toBeDefined();
  });
});
