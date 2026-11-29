// @vitest-environment node
// Property-based tests for task 9.2 (design Properties 2, 27, 30, and 31; fast-check prints
// the seed and the shrunk counterexample of any failure, so a failure can be replayed with
// `{ seed, path }`). Every generated record is an invented synthetic case.
//
// Scope of these properties in task 9.2:
// - Property 2, complete since task 14.1: normal delivery, dropped, repeated, reordered,
//   or altered messages, a worker crash at any message, a stall at any message, a cancel at
//   any message, and the stored-pair limit exceeded, with an injectable worker stub and
//   manual stall and cancel timers.
// - Property 27 (Screening_Run part; dispositions and comments are added in tasks 9.3 and
//   13.3).
// - Property 30 extended to the worker pipeline: kept pairs equal the approved pure chain.
// - Property 31 (coverage part used to choose the scope; derived statuses and messages are
//   task 14.2).
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makePairKey } from '../../src/core/ids.ts';
import {
  checkStartMessage,
  screeningMessages,
  toComparable,
  unscreenedRecordIds,
  type ScreeningCandidatesMessage,
} from '../../src/core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type PairKey,
  type RecordId,
  type ScreeningRun,
  type StoredCase,
} from '../../src/core/types.ts';
import { openPnssfDatabase, type PnssfDatabase } from '../../src/storage/index.ts';
import { CFG_VERSION, RUN_A, recId, screenPair } from '../support/candidate.ts';
import { cfg } from '../support/compare-pair.ts';
import { decId, decisionEntry } from '../support/decision.ts';
import { dumpStores, gate, storeRevision } from '../support/import.ts';
import {
  createManualTimers,
  createStubWorker,
  demoCase,
  screeningHarness,
  seedCases,
} from '../support/screening.ts';
import { commit, runId } from '../support/storage.ts';

const TIMEOUT_MS = 180_000;

afterEach(() => {
  vi.unstubAllGlobals();
});

async function freshDb(): Promise<PnssfDatabase> {
  vi.stubGlobal('indexedDB', new IDBFactory());
  return openPnssfDatabase();
}

const variants = fc.array(fc.constantFrom<'similar' | 'other'>('similar', 'other'), {
  minLength: 0,
  maxLength: 6,
});

function casesOf(list: readonly ('similar' | 'other')[], offset = 1): StoredCase[] {
  return list.map((v, i) =>
    demoCase(recId(offset + i), `SYN-${String(offset + i).padStart(4, '0')}`, v),
  );
}

type Behaviour =
  | 'normal'
  | 'drop-candidates'
  | 'repeat-candidates'
  | 'swap-last-two'
  | 'wrong-kept'
  | 'wrong-evaluated'
  | 'drop-final-progress'
  | 'other-run'
  | 'worker-error'
  | 'crash-at'
  | 'stall-at'
  | 'cancel-at'
  | 'pair-limit';

const BEHAVIOURS: readonly Behaviour[] = [
  'normal',
  'drop-candidates',
  'repeat-candidates',
  'swap-last-two',
  'wrong-kept',
  'wrong-evaluated',
  'drop-final-progress',
  'other-run',
  'worker-error',
  'crash-at',
  'stall-at',
  'cancel-at',
  'pair-limit',
];

/** Never resolves: the stub stops delivering at this message (a stalled worker). */
const NEVER = new Promise<void>(() => undefined);

const STALL_MS = 30_000;

function kindOf(m: unknown): string {
  return (m as { kind: string }).kind;
}

/** Applies the behaviour; returns null when it cannot change this message list. */
function tamper(b: Behaviour, m: unknown[]): unknown[] | null {
  const done = m.at(-1) as Record<string, unknown>;
  const c = m.findIndex((x) => kindOf(x) === 'candidates');
  const progress = m.findLastIndex((x) => kindOf(x) === 'progress');
  switch (b) {
    case 'normal':
    case 'worker-error':
    case 'crash-at':
    case 'stall-at':
    case 'cancel-at':
    case 'pair-limit':
      return m;
    case 'drop-candidates':
      return c < 0 ? null : m.filter((_, i) => i !== c);
    case 'repeat-candidates':
      return c < 0 ? null : [...m.slice(0, c + 1), m[c], ...m.slice(c + 1)];
    case 'swap-last-two':
      return m.length < 2 ? null : [...m.slice(0, -2), done, m.at(-2)];
    case 'wrong-kept':
      return [...m.slice(0, -1), { ...done, keptCount: (done.keptCount as number) + 1 }];
    case 'wrong-evaluated':
      return [...m.slice(0, -1), { ...done, evaluated: (done.evaluated as number) + 1 }];
    case 'drop-final-progress':
      return progress < 0 ? null : m.filter((_, i) => i !== progress);
    case 'other-run':
      return m.map((x) => ({ ...(x as object), runId: runId(0xdead) }));
  }
}

function withoutOperations(d: Record<string, unknown[]>): Record<string, unknown[]> {
  const copy = { ...d };
  delete copy.operations;
  return copy;
}

describe('Property 2 and Property 27 (Screening_Run part)', () => {
  // Feature: advanced-duplicate-screening, Property 2: A run is committed only when every pair was evaluated
  // Feature: advanced-duplicate-screening, Property 27: Screening and review never change stored cases or rule output
  // Validates: ADS-2.6, ADS-2.8, ADS-2.10, ADS-20.7, ADS-12.1
  it(
    'a run is stored iff the worker delivered every pair consistently; nothing else ever changes',
    async () => {
      const applied = new Map<Behaviour, number>();
      await fc.assert(
        fc.asyncProperty(
          variants,
          variants,
          fc.constantFrom(...BEHAVIOURS),
          fc.array(fc.tuple(fc.nat(11), fc.nat(11)), { maxLength: 3 }),
          fc.nat(3),
          fc.integer({ min: 1, max: 4 }),
          async (earlier, later, behaviour, decisions, at, limit) => {
            const db = await freshDb();
            try {
              const first = casesOf(earlier);
              await seedCases(db, first);
              mustCommit(
                await screeningHarness(db, { idStart: 0x900000 }).service.startFullScreeningRun(),
              );
              const second = casesOf(later, 1 + first.length);
              await seedCases(db, second);
              const all = [...first, ...second];
              const entries = decisions
                .filter(([a, b]) => a !== b && a < all.length && b < all.length)
                .map(([a, b], n) => {
                  const ra = all[a]?.recordId as RecordId;
                  const rb = all[b]?.recordId as RecordId;
                  return decisionEntry({
                    decisionEntryId: decId(n + 1),
                    pairKey: makePairKey(ra, rb),
                    recordIds: [ra, rb],
                  });
                });
              await commit(db, ['decisionEntries'], async (tx) => {
                for (const e of entries) await tx.objectStore('decisionEntries').add(e);
              });
              const before = await dumpStores(db);
              const revision = await storeRevision(db);
              // The effective behaviour is decided once the stub knows the real messages:
              // a crash, stall, or cancel "at" a message beyond the last one, or a limit the
              // run does not exceed, is a normal delivery.
              // Assigned inside the stub's transform, so TypeScript must not narrow it here.
              let effective = 'normal' as Behaviour;
              const release = gate();
              const worker = createStubWorker({
                transform: (m) => {
                  const t = tamper(behaviour, m);
                  const reached = at < m.length;
                  if (behaviour === 'pair-limit') {
                    effective = m.some((x) => kindOf(x) === 'stopped') ? 'pair-limit' : 'normal';
                  } else if (['crash-at', 'stall-at', 'cancel-at'].includes(behaviour)) {
                    effective = reached ? behaviour : 'normal';
                  } else {
                    effective = t !== null ? behaviour : 'normal';
                  }
                  return t ?? m;
                },
                ...(behaviour === 'worker-error' ? { errorAfter: 0 } : {}),
                ...(behaviour === 'crash-at' ? { errorAfter: at } : {}),
                ...(behaviour === 'stall-at' ? { hold: { at, until: NEVER } } : {}),
                ...(behaviour === 'cancel-at' ? { hold: { at, until: release.wait } } : {}),
              });
              const timers = createManualTimers();
              const controller = new AbortController();
              const pending = screeningHarness(db, {
                worker,
                service: {
                  scheduleTimeout: timers.schedule,
                  ...(behaviour === 'pair-limit' ? { storedPairLimit: limit } : {}),
                },
              }).service.startFullScreeningRun({ signal: controller.signal });
              if (behaviour === 'stall-at' || behaviour === 'cancel-at') {
                // Wait until the run is in progress and the stub has reached its hold point
                // (or finished, when "at" is beyond the last message).
                await vi.waitFor(() => {
                  expect(worker.startedCount()).toBe(1);
                  expect(timers.pending().length === 1 || worker.terminated() === 1).toBe(true);
                  const delivered = worker.delivered.length;
                  expect(delivered === at || worker.terminated() === 1).toBe(true);
                });
                if (effective === 'stall-at') timers.fire(STALL_MS);
                if (effective === 'cancel-at') controller.abort();
                release.open();
              }
              const outcome = await pending;
              applied.set(effective, (applied.get(effective) ?? 0) + 1);
              expect(worker.terminated()).toBe(1);
              const now = await dumpStores(db);
              // Property 27: cases, findings, decisions, earlier rule output, reserved stores.
              for (const store of [
                'cases',
                'batches',
                'findings',
                'validationRuns',
                'importReports',
                'reviewerComments',
                'decisionEntries',
              ] as const) {
                expect(now[store]).toEqual(before[store]);
              }
              expect(now.aiSuggestions).toEqual([]);
              expect(now.humanDecisions).toEqual([]);
              for (const item of before.screeningRuns)
                expect(now.screeningRuns).toContainEqual(item);
              for (const item of before.candidatePairs)
                expect(now.candidatePairs).toContainEqual(item);
              // Property 2: committed exactly for a consistent, complete delivery.
              if (effective === 'normal') {
                const committed = mustCommit(outcome);
                expect(committed.run.pairsCompared).toBe((all.length * (all.length - 1)) / 2 || 0);
                expect(committed.run.pairsCompared).toBe(committed.run.expectedPairs);
                expect(now.screeningRuns).toHaveLength(before.screeningRuns.length + 1);
                expect(await storeRevision(db)).toBe((revision ?? 0) + 1);
              } else {
                expect(outcome.kind).toBe(effective === 'cancel-at' ? 'cancelled' : 'incomplete');
                expect(withoutOperations(now)).toEqual(withoutOperations(before));
                expect(await storeRevision(db)).toBe(revision);
                // Only the operation marker changed: this run's marker is finalised in T3
                // (every earlier marker is a committed one).
                const unfinished = (
                  now.operations as { status: string; failureCause?: string }[]
                ).filter((m) => m.status !== 'committed');
                expect(now.operations).toHaveLength(before.operations.length + 1);
                expect(unfinished).toHaveLength(1);
                expect(unfinished[0]).toMatchObject(
                  effective === 'cancel-at'
                    ? { status: 'cancelled', failureCause: 'cancelled' }
                    : {
                        status: 'failed',
                        failureCause:
                          effective === 'stall-at'
                            ? 'stall'
                            : effective === 'pair-limit'
                              ? 'pair-limit'
                              : effective === 'worker-error' || effective === 'crash-at'
                                ? 'worker-error'
                                : 'count-mismatch',
                      },
                );
              }
              // No automatic retry: exactly one worker was started for this run.
              expect(worker.startedCount()).toBe(1);
            } finally {
              db.close();
            }
          },
        ),
        {
          numRuns: 100,
          // Each task 14.1 behaviour is always exercised at least once, in addition to the
          // generated cases: three similar records give three kept pairs and three messages.
          examples: (['crash-at', 'stall-at', 'cancel-at', 'pair-limit'] as const).flatMap((b) =>
            [0, 1, 2].map(
              (
                at,
              ): [
                ('similar' | 'other')[],
                ('similar' | 'other')[],
                Behaviour,
                [number, number][],
                number,
                number,
              ] => [['similar', 'similar'], ['similar'], b, [], at, at + 1],
            ),
          ),
        },
      );
      expect(applied.get('normal') ?? 0).toBeGreaterThan(0);
      for (const b of ['crash-at', 'stall-at', 'cancel-at', 'pair-limit'] as const) {
        expect(applied.get(b) ?? 0).toBeGreaterThan(0);
      }
      expect(
        BEHAVIOURS.filter((b) => b !== 'normal' && (applied.get(b) ?? 0) > 0).length,
      ).toBeGreaterThan(4);
    },
    TIMEOUT_MS,
  );
});

function mustCommit<T extends { kind: string }>(o: T): Extract<T, { kind: 'committed' }> {
  if (o.kind !== 'committed') throw new Error(`expected committed, got ${o.kind}`);
  return o as Extract<T, { kind: 'committed' }>;
}

describe('Property 30 extended to the worker pipeline', () => {
  // Feature: advanced-duplicate-screening, Property 30: Fast path and detailed path agree
  // Validates: ADS-2.6, ADS-5.5, ADS-5.8
  it(
    'kept pairs are exactly the listed pairs plus decision snapshots, equal to the pure chain',
    () => {
      fc.assert(
        fc.property(
          fc.array(fc.constantFrom<'similar' | 'other'>('similar', 'other'), {
            minLength: 2,
            maxLength: 7,
          }),
          fc.nat(6),
          fc.array(fc.tuple(fc.nat(6), fc.nat(6)), { maxLength: 4 }),
          (list, split, decisionIdx) => {
            const cases = casesOf(list);
            const ids = cases.map((c) => c.recordId);
            const k = Math.min(split, ids.length - 1) + 1;
            const scope = {
              kind: 'batch' as const,
              newIds: ids.slice(0, k),
              existingIds: ids.slice(k),
            };
            const decisionPairKeys: PairKey[] = decisionIdx
              .filter(([a, b]) => a !== b && a < ids.length && b < ids.length)
              .map(([a, b]) => makePairKey(ids[a] as RecordId, ids[b] as RecordId));
            const start = checkStartMessage({
              kind: 'start',
              runId: RUN_A,
              scope,
              records: cases,
              config: cfg,
              configurationVersion: CFG_VERSION,
              decisionPairKeys,
            });
            const kept = [...screeningMessages(start)]
              .filter((m): m is ScreeningCandidatesMessage => m.kind === 'candidates')
              .flatMap((m) => m.pairs);
            const comparable = new Map(cases.map((c) => [c.recordId, toComparable(c, cfg)]));
            const isNew = new Set(scope.newIds);
            const expected = [];
            for (let i = 0; i < ids.length; i += 1) {
              for (let j = i + 1; j < ids.length; j += 1) {
                const a = ids[i] as RecordId;
                const b = ids[j] as RecordId;
                if (!isNew.has(a) && !isNew.has(b)) continue;
                const p = screenPair(
                  comparable.get(a) as never,
                  comparable.get(b) as never,
                  cfg,
                  RUN_A,
                );
                if (p.listed || decisionPairKeys.includes(p.pairKey)) expected.push(p);
              }
            }
            const strip = (p: object) => {
              const c: Record<string, unknown> = { ...p };
              delete c.runFinishedAt;
              delete c.kind;
              return c;
            };
            const sortKey = (p: { pairKey: string }) => p.pairKey;
            expect(
              kept
                .map(strip)
                .sort((x, y) => sortKey(x as never).localeCompare(sortKey(y as never))),
            ).toEqual(
              expected
                .map(strip)
                .sort((x, y) => sortKey(x as never).localeCompare(sortKey(y as never))),
            );
            for (const p of kept) expect(p.kind).toBe(p.listed ? 'candidate' : 'decision-snapshot');
          },
        ),
        { numRuns: 100 },
      );
    },
    TIMEOUT_MS,
  );
});

describe('Property 31 (coverage part)', () => {
  // Feature: advanced-duplicate-screening, Property 31: Incomplete screening never appears complete
  // Validates: ADS-2.8 (coverage used to choose the automatic run's scope)
  it('a record is reported screened only if committed current-version runs cover it against every other record', () => {
    const current = {
      configurationVersion: CFG_VERSION,
      screenerVersion: SCREENER_VERSION,
      normalizationVersion: NORMALIZATION_VERSION,
    };
    const runArb = fc.record({
      full: fc.boolean(),
      members: fc.subarray([0, 1, 2, 3, 4, 5]),
      newCount: fc.nat(3),
      oldVersion: fc.boolean(),
      incomplete: fc.boolean(),
      // Counters that agree with each other but not with the scope (review correction 14.2).
      wrongEqual: fc.boolean(),
    });
    // The pair count of a stored scope, written out here (not taken from the production code).
    const rightCount = (full: boolean, listed: number, added: number): number =>
      full ? (listed * (listed - 1)) / 2 : (added * (added - 1)) / 2 + added * (listed - added);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6 }),
        fc.array(runArb, { maxLength: 5 }),
        (n, specs) => {
          const ids = Array.from({ length: n }, (_, i) => recId(i + 1));
          const all = Array.from({ length: 6 }, (_, i) => recId(i + 1));
          const runs: ScreeningRun[] = specs.map((s, r) => {
            const members = s.members.map((i) => all[i] as RecordId);
            const newIds = members.slice(0, Math.min(s.newCount, members.length));
            const base: ScreeningRun = {
              screeningRunId: runId(r + 1),
              scopeKind: s.full ? 'full' : 'batch',
              recordIdsScreened: members,
              pairsCompared: rightCount(s.full, members.length, newIds.length) + (s.wrongEqual ? 1 : 0),
              expectedPairs:
                rightCount(s.full, members.length, newIds.length) +
                (s.wrongEqual ? 1 : 0) +
                (s.incomplete ? 1 : 0),
              candidateCount: 0,
              startedAt: '2026-11-02T14:00:00.000Z',
              finishedAt: '2026-11-02T14:01:00.000Z',
              ...current,
              ...(s.oldVersion ? { screenerVersion: 'screener-0' } : {}),
            };
            if (!s.full) base.newRecordIds = newIds;
            return base;
          });
          // Oracle: explicit covered pair set.
          const covered = new Set<string>();
          for (const run of runs) {
            const m = run.recordIdsScreened;
            const news = new Set(run.newRecordIds ?? []);
            const right = rightCount(run.scopeKind === 'full', m.length, news.size);
            if (
              run.screenerVersion !== SCREENER_VERSION ||
              run.pairsCompared !== run.expectedPairs ||
              run.expectedPairs !== right
            )
              continue;
            for (const a of m) {
              for (const b of m) {
                if (a === b) continue;
                if (run.scopeKind === 'full' || news.has(a) || news.has(b))
                  covered.add(`${a}|${b}`);
              }
            }
          }
          const oracle = ids.filter((a) => ids.some((b) => b !== a && !covered.has(`${a}|${b}`)));
          expect(unscreenedRecordIds(ids, runs, current)).toEqual(oracle);
        },
      ),
      { numRuns: 500 },
    );
  });
});
