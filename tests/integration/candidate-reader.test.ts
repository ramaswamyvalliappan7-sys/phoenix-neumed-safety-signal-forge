// @vitest-environment node
// Task 11.4: the CandidateReader over fake-indexeddb with the real ImportService,
// ScreeningService, runWrite, and ReviewService (stub worker running the real pure
// screening pipeline). Checks the Decision D8 / Conflicts C3 selection of stored results,
// the chronology of screening attempts against committed runs (design 5.11), and that
// reading and a later full run never change stored cases or earlier results. Expected
// values are literals from the accepted Duplicate_Sample_Set documentation. All data is
// invented.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { ScreeningRun, StoredCandidatePair } from '../../src/core/types.ts';
import {
  createCandidateReader,
  latestAttemptState,
  runCompared,
  selectCurrentPairs,
} from '../../src/services/candidate-reader.ts';
import type { PnssfDatabase } from '../../src/storage/index.ts';
import { RUN_A, RUN_B, recId } from '../support/candidate.ts';
import { createRecordingHasher } from '../support/fakes.ts';
import { dumpStores } from '../support/import.ts';
import { form, reviewHarness } from '../support/review.ts';
import { GOLDEN_LISTED, goldenRanking, importSampleSet } from '../support/sample-set.ts';
import {
  createStubWorker,
  demoCase,
  screeningHarness,
  seedCases,
  type StubWorker,
} from '../support/screening.ts';
import {
  commit,
  marker,
  screeningRun,
  storedPair,
  withFreshIndexedDb,
} from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;
const RUN_C = 'run_00000000-0000-4000-8000-0000000000c3' as const;

function readerFor(db: PnssfDatabase) {
  return createCandidateReader({
    openDatabase: () => Promise.resolve(db),
    hasher: createRecordingHasher(),
  });
}

/** One ScreeningService (one clock, one runWrite) whose worker can be replaced per run. */
function switchableHarness(db: PnssfDatabase) {
  let current: StubWorker = createStubWorker();
  const harness = screeningHarness(db, { service: { startWorker: () => current.start() } });
  return {
    harness,
    use(worker: StubWorker) {
      current = worker;
    },
  };
}

async function seedSimilar(db: PnssfDatabase, n = 3): Promise<void> {
  await seedCases(
    db,
    Array.from({ length: n }, (_, i) => demoCase(recId(i + 1), `SYN-000${String(i + 1)}`)),
  );
}

function batchRun(
  id: typeof RUN_A,
  finishedAt: string,
  all: number[],
  added: number[],
): ScreeningRun {
  const run = screeningRun(id, finishedAt, all.map(recId));
  const k = added.length;
  const m = all.length - k;
  const expected = (k * (k - 1)) / 2 + k * m;
  return {
    ...run,
    scopeKind: 'batch',
    newRecordIds: added.map(recId),
    pairsCompared: expected,
    expectedPairs: expected,
  };
}

describe('Decision D8 selection of stored results (pure)', () => {
  const run1 = screeningRun(RUN_A, '2026-11-02T14:05:09.123Z', [1, 2, 3].map(recId));

  it('keeps an earlier result for a pair a later incremental run did not compare', () => {
    const run2 = batchRun(RUN_B, '2026-11-03T09:30:00.000Z', [1, 2, 3, 4], [4]);
    expect(runCompared(run2, recId(1), recId(2))).toBe(false);
    expect(runCompared(run2, recId(1), recId(4))).toBe(true);
    const selected = selectCurrentPairs(
      [run1, run2],
      [storedPair(RUN_A, 1, 2), storedPair(RUN_B, 1, 4)],
    );
    expect(selected.map((s) => [s.pair.pairKey, s.run.screeningRunId]).sort()).toEqual(
      [
        [`${recId(1)}|${recId(2)}`, RUN_A],
        [`${recId(1)}|${recId(4)}`, RUN_B],
      ].sort(),
    );
  });

  it('does not keep an earlier result when a later run compared the pair and did not list it', () => {
    const run2 = screeningRun(RUN_B, '2026-11-03T09:30:00.000Z', [1, 2, 3].map(recId));
    expect(selectCurrentPairs([run1, run2], [storedPair(RUN_A, 1, 2)])).toEqual([]);
  });

  it('never presents a decision snapshot as a candidate, nor falls back to an older listing', () => {
    const run2 = screeningRun(RUN_B, '2026-11-03T09:30:00.000Z', [1, 2, 3].map(recId));
    const snapshot: StoredCandidatePair = {
      ...storedPair(RUN_B, 1, 2, 'decision-snapshot'),
      listed: false,
    };
    expect(selectCurrentPairs([run1, run2], [storedPair(RUN_A, 1, 2), snapshot])).toEqual([]);
    const onlySnapshot = { ...storedPair(RUN_A, 2, 3, 'decision-snapshot'), listed: false };
    expect(selectCurrentPairs([run1], [onlySnapshot])).toEqual([]);
  });

  it('ignores pairs of runs that are not among the committed runs read', () => {
    expect(selectCurrentPairs([run1], [storedPair(RUN_C, 1, 2)])).toEqual([]);
  });
});

describe('screening attempt chronology (design 5.11)', () => {
  const run = screeningRun(RUN_A, '2026-11-03T09:00:10.000Z', [1, 2].map(recId));
  const failedAt = (endedAt: string) =>
    marker('op_f', {
      kind: 'screening-run',
      status: 'failed',
      startedAt: endedAt,
      endedAt,
      failureCause: 'worker-error',
    });

  it('pure rule: only attempts after the latest committed run count', () => {
    expect(latestAttemptState([], null)).toBe('none');
    expect(latestAttemptState([failedAt('2026-11-03T09:00:00.000Z')], run)).toBe('none');
    expect(latestAttemptState([failedAt('2026-11-03T09:00:20.000Z')], run)).toBe('failed');
    expect(latestAttemptState([failedAt('2026-11-03T09:00:00.000Z')], null)).toBe('failed');
    const started = (startedAt: string) => marker('op_s', { kind: 'screening-run', startedAt });
    expect(latestAttemptState([started('2026-11-03T09:00:20.000Z')], run)).toBe('unfinished');
    expect(latestAttemptState([started('2026-11-03T09:00:00.000Z')], run)).toBe('none');
    // Markers of other kinds never count as screening attempts.
    expect(
      latestAttemptState(
        [
          marker('op_i', {
            status: 'failed',
            endedAt: '2099-01-01T00:00:00.000Z',
            failureCause: 'stale',
          }),
        ],
        run,
      ),
    ).toBe('none');
  });

  it('no screening attempts and no committed runs', async () => {
    const db = await fresh.open();
    const empty = await readerFor(db).listCandidates();
    expect(empty).toMatchObject({
      storedCaseCount: 0,
      runs: [],
      latestRun: null,
      entries: [],
      latestAttempt: 'none',
    });
    await seedSimilar(db);
    const seeded = await readerFor(db).listCandidates();
    expect(seeded).toMatchObject({
      storedCaseCount: 3,
      latestRun: null,
      entries: [],
      latestAttempt: 'none',
      unscreenedCount: 3,
    });
  });

  it('a failed attempt followed by a committed run reports no failure', async () => {
    const db = await fresh.open();
    await seedSimilar(db);
    const s = switchableHarness(db);
    s.use(createStubWorker({ errorAfter: 0 }));
    expect((await s.harness.service.startFullScreeningRun()).kind).toBe('incomplete');
    const afterFailure = await readerFor(db).listCandidates();
    expect(afterFailure).toMatchObject({ latestAttempt: 'failed', runs: [], entries: [] });
    s.use(createStubWorker());
    const ok = await s.harness.service.startFullScreeningRun();
    if (ok.kind !== 'committed') throw new Error(ok.kind);
    const after = await readerFor(db).listCandidates();
    expect(after.latestAttempt).toBe('none');
    expect(after.latestRun?.screeningRunId).toBe(ok.run.screeningRunId);
    expect(after.entries.length).toBe(3);
  });

  it('a committed run followed by a failed attempt reports the failure and keeps the results', async () => {
    const db = await fresh.open();
    await seedSimilar(db);
    const s = switchableHarness(db);
    const ok = await s.harness.service.startFullScreeningRun();
    if (ok.kind !== 'committed') throw new Error(ok.kind);
    s.use(createStubWorker({ errorAfter: 1 }));
    expect((await s.harness.service.startFullScreeningRun()).kind).toBe('incomplete');
    const after = await readerFor(db).listCandidates();
    expect(after.latestAttempt).toBe('failed');
    expect(after.runs.map((r) => r.screeningRunId)).toEqual([ok.run.screeningRunId]);
    expect(after.entries.map((e) => e.run.screeningRunId)).toEqual(
      Array.from({ length: 3 }, () => ok.run.screeningRunId),
    );
  });

  it('an unfinished attempt after committed results keeps the earlier results', async () => {
    const db = await fresh.open();
    await seedSimilar(db);
    const ok = await screeningHarness(db).service.startFullScreeningRun();
    if (ok.kind !== 'committed') throw new Error(ok.kind);
    // An interrupted run leaves its marker 'started' (design 8.3); written here directly.
    await commit(db, ['operations'], async (tx) => {
      await tx
        .objectStore('operations')
        .add(
          marker('op_unfinished', { kind: 'screening-run', startedAt: '2026-11-05T08:00:00.000Z' }),
        );
    });
    const after = await readerFor(db).listCandidates();
    expect(after.latestAttempt).toBe('unfinished');
    expect(after.entries).toHaveLength(3);
    expect(after.entries.every((e) => e.run.screeningRunId === ok.run.screeningRunId)).toBe(true);
  });
});

describe('Duplicate_Sample_Set through the CandidateReader', () => {
  it(
    'shows each pair from the most recent run that compared it, with its own run, in golden order',
    async () => {
      const db = await fresh.open();
      const set = await importSampleSet(db);
      const [run1, run2] = set.runs;
      expect([
        run1.pairsCompared,
        run1.candidateCount,
        run2.pairsCompared,
        run2.candidateCount,
      ]).toEqual([120, 7, 33, 2]);
      expect(await db.count('cases')).toBe(18);

      const before = JSON.stringify(await dumpStores(db));
      const data = await readerFor(db).listCandidates();
      expect(JSON.stringify(await dumpStores(db))).toBe(before);

      // The latest run is the incremental run of the second import; it lists only 2 pairs.
      expect(data.latestRun?.screeningRunId).toBe(run2.screeningRunId);
      expect(data.latestRun?.scopeKind).toBe('batch');
      expect(data.runsShown).toBe(2);
      expect(data.unscreenedCount).toBe(0);
      expect(data.mixedOrEarlierVersions).toBe(false);
      expect(data.latestAttempt).toBe('none');

      const expected = goldenRanking(set);
      expect(data.entries.map((e) => e.pair.pairKey)).toEqual(expected.map(set.keyOf));
      for (const [i, g] of expected.entries()) {
        const entry = data.entries[i];
        if (entry === undefined) throw new Error('entry missing');
        const run = g.run === 1 ? run1 : run2;
        expect(entry.run.screeningRunId, g.pair).toBe(run.screeningRunId);
        expect(entry.pair.runId, g.pair).toBe(run.screeningRunId);
        expect(entry.pair.runFinishedAt, g.pair).toBe(run.finishedAt);
        expect(entry.pair.kind, g.pair).toBe('candidate');
        expect(entry.pair.relationship, g.pair).toBe(g.relationship);
        expect(entry.pair.score.similarityTenths, g.pair).toBe(g.similarityTenths);
        expect(entry.pair.score.coverage, g.pair).toBe(g.coverage);
        expect(entry.bandLabel, g.pair).toBe(g.bandLabel);
        expect(entry.records.map((r) => r.caseReference?.text).sort(), g.pair).toEqual(
          [...g.references].sort(),
        );
        expect(entry.currentDisposition, g.pair).toBeNull();
      }
      expect(data.entries.filter((e) => e.run.screeningRunId === run1.screeningRunId)).toHaveLength(
        7,
      );
      expect(data.entries.filter((e) => e.run.screeningRunId === run2.screeningRunId)).toHaveLength(
        2,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'a full run compares all 153 pairs; the list then shows only that run, earlier runs unchanged',
    async () => {
      const db = await fresh.open();
      const set = await importSampleSet(db);
      const golden = GOLDEN_LISTED.find((g) => g.pair === 'A');
      if (golden === undefined) throw new Error('pair A missing');
      // A human disposition on pair A, recorded through the accepted ReviewService.
      const reviewed = await reviewHarness(db).service.submitDisposition({
        target: { runId: set.runs[0].screeningRunId, pairKey: set.keyOf(golden) },
        form: form(),
      });
      expect(reviewed.kind).toBe('committed');

      const casesBefore = JSON.stringify(await db.getAll('cases'));
      const earlierPairs = JSON.stringify(await db.getAll('candidatePairs'));
      const earlierRuns = JSON.stringify(await db.getAll('screeningRuns'));

      const full = await set.screening.service.startFullScreeningRun();
      if (full.kind !== 'committed') throw new Error(full.kind);
      expect(full.run).toMatchObject({
        scopeKind: 'full',
        pairsCompared: 153,
        expectedPairs: 153,
        candidateCount: 9,
      });
      expect(full.run.recordIdsScreened).toHaveLength(18);

      const data = await readerFor(db).listCandidates();
      expect(data.latestRun?.screeningRunId).toBe(full.run.screeningRunId);
      expect(data.runs).toHaveLength(3);
      expect(data.runsShown).toBe(1);
      expect(data.entries.map((e) => e.pair.pairKey)).toEqual(goldenRanking(set).map(set.keyOf));
      expect(data.entries.every((e) => e.run.screeningRunId === full.run.screeningRunId)).toBe(
        true,
      );
      const a = data.entries.find((e) => e.pair.pairKey === set.keyOf(golden));
      expect(a?.currentDisposition?.disposition).toBe('Potential duplicate');
      expect(data.entries.filter((e) => e.currentDisposition !== null)).toHaveLength(1);

      // Earlier runs and their stored pairs are still stored, unchanged; cases unchanged.
      const pairsNow = await db.getAll('candidatePairs');
      const earlier = pairsNow.filter((p) => p.runId !== full.run.screeningRunId);
      expect(JSON.stringify(earlier)).toBe(earlierPairs);
      expect(
        JSON.stringify((await db.getAll('screeningRuns')).filter((r) => r.scopeKind !== 'full')),
      ).toBe(earlierRuns);
      expect(JSON.stringify(await db.getAll('cases'))).toBe(casesBefore);
    },
    TIMEOUT_MS,
  );
});
