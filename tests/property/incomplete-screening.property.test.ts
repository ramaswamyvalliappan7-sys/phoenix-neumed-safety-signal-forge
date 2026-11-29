// @vitest-environment node
// Task 14.2, Property 31: Incomplete screening never appears complete (design 5.11; ADS-2.8,
// ADS-6.8, ADS-7.9, ADS-19.14). Random sequences of imports (stored records), full and batch
// runs, runs under other versions, runs with wrong counters (including equal but wrong
// counters), failed, cancelled, and left-over started markers, in the three tab activities.
// Safety direction: whenever the derived state is "screened", an independent oracle proves
// that every pair of stored records was compared by an accepted run under the current
// versions and that no later failed, cancelled, or interrupted attempt exists. fast-check
// prints the seed; the fixed seed below makes a failure reproducible.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  deriveScreeningStatus,
  type ScreeningMarkerView,
  type TabActivity,
} from '../../src/core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type RecordId,
  type ScreeningRun,
} from '../../src/core/types.ts';
import { selectCurrentPairs } from '../../src/services/candidate-reader.ts';
import { CFG_VERSION, recId } from '../support/candidate.ts';
import { runId, storedPair } from '../support/storage.ts';

const SEED = 14020031;
const CURRENT = {
  configurationVersion: CFG_VERSION,
  screenerVersion: SCREENER_VERSION,
  normalizationVersion: NORMALIZATION_VERSION,
};
const at = (minute: number): string =>
  `2026-11-02T${String(10 + Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00.000Z`;

const runSpec = fc.record({
  full: fc.boolean(),
  members: fc.subarray([0, 1, 2, 3, 4, 5]),
  newCount: fc.nat(3),
  version: fc.constantFrom('current', 'config', 'screener', 'normalization'),
  counters: fc.constantFrom('right', 'mismatch', 'equal-wrong'),
  minute: fc.integer({ min: 0, max: 50 }),
});
const markerSpec = fc.record({
  status: fc.constantFrom('started', 'failed', 'cancelled', 'committed', 'acknowledged'),
  kind: fc.constantFrom('screening-run', 'screening-run', 'import'),
  minute: fc.integer({ min: 0, max: 50 }),
});

function count(full: boolean, listed: number, added: number): number {
  return full ? (listed * (listed - 1)) / 2 : (added * (added - 1)) / 2 + added * (listed - added);
}

describe('Property 31: Incomplete screening never appears complete (task 14.2)', () => {
  // Feature: advanced-duplicate-screening, Property 31: Incomplete screening never appears complete
  // Validates: ADS-2.8, ADS-6.8, ADS-7.9, ADS-19.14
  it('the state is "screened" only when an independent coverage proof holds and no attempt failed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6 }),
        fc.array(runSpec, { maxLength: 6 }),
        fc.array(markerSpec, { maxLength: 4 }),
        fc.constantFrom<TabActivity>('running-here', 'idle-writer', 'unconfirmed'),
        (n, specs, markerSpecs, activity) => {
          const storedIds: RecordId[] = Array.from({ length: n }, (_, i) => recId(i + 1));
          const all: RecordId[] = Array.from({ length: 6 }, (_, i) => recId(i + 1));
          const runs: ScreeningRun[] = specs.map((s, i) => {
            const members = s.members.map((m) => all[m] as RecordId);
            const added = members.slice(0, Math.min(s.newCount, members.length));
            const right = count(s.full, members.length, added.length);
            const compared = s.counters === 'equal-wrong' ? right + 1 : right;
            const run: ScreeningRun = {
              screeningRunId: runId(i + 1),
              scopeKind: s.full ? 'full' : 'batch',
              recordIdsScreened: members,
              pairsCompared: compared,
              expectedPairs: s.counters === 'mismatch' ? compared + 1 : compared,
              candidateCount: 0,
              startedAt: at(s.minute),
              finishedAt: at(s.minute),
              ...CURRENT,
              ...(s.version === 'config' ? { configurationVersion: 'cfg_fedcba9876543210' } : {}),
              ...(s.version === 'screener' ? { screenerVersion: 'screener-0' } : {}),
              ...(s.version === 'normalization' ? { normalizationVersion: 'norm-0' } : {}),
            };
            if (!s.full) run.newRecordIds = added;
            return run;
          });
          const markers: ScreeningMarkerView[] = markerSpecs.map((m) => ({
            kind: m.kind,
            status: m.status,
            startedAt: at(m.minute),
            endedAt: at(m.minute),
            failureCause: 'x',
          }));
          const before = JSON.stringify([runs, markers]);
          const status = deriveScreeningStatus({ storedIds, runs, markers, current: CURRENT, activity });
          expect(JSON.stringify([runs, markers])).toBe(before);
          if (status.state !== 'screened') return;

          // Oracle: explicit pair set from accepted current-version runs.
          const covered = new Set<string>();
          const listedIn = new Set<RecordId>();
          let latest = '';
          for (const run of runs) {
            const members = run.recordIdsScreened;
            const added = run.newRecordIds ?? [];
            const right = count(run.scopeKind === 'full', members.length, added.length);
            if (run.pairsCompared !== right || run.expectedPairs !== right) continue;
            if (run.finishedAt > latest) latest = run.finishedAt;
            const current =
              run.configurationVersion === CURRENT.configurationVersion &&
              run.screenerVersion === CURRENT.screenerVersion &&
              run.normalizationVersion === CURRENT.normalizationVersion;
            if (!current) continue;
            for (const a of members) listedIn.add(a);
            for (const a of members) {
              for (const b of members) {
                if (a !== b && (run.scopeKind === 'full' || added.includes(a) || added.includes(b))) {
                  covered.add(`${a}|${b}`);
                }
              }
            }
          }
          for (const a of storedIds) {
            expect(listedIn.has(a) || false).toBe(true);
            for (const b of storedIds) if (a !== b) expect(covered.has(`${a}|${b}`)).toBe(true);
          }
          expect(n).toBeGreaterThan(0);
          expect(activity).not.toBe('running-here');
          for (const m of markers) {
            if (m.kind !== 'screening-run') continue;
            if (m.status === 'failed' || m.status === 'cancelled') {
              expect((m.endedAt ?? '') > latest).toBe(false);
            }
            if (m.status === 'started') expect((m.startedAt ?? '') > latest).toBe(false);
          }
        },
      ),
      { seed: SEED, numRuns: 600 },
    );
  });

  it('completeness direction: a proven complete current run with no later attempt is "screened"', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 6 }), (n) => {
        const ids: RecordId[] = Array.from({ length: n }, (_, i) => recId(i + 1));
        const run: ScreeningRun = {
          screeningRunId: runId(1),
          scopeKind: 'full',
          recordIdsScreened: ids,
          pairsCompared: (n * (n - 1)) / 2,
          expectedPairs: (n * (n - 1)) / 2,
          candidateCount: 0,
          startedAt: at(1),
          finishedAt: at(2),
          ...CURRENT,
        };
        const s = deriveScreeningStatus({
          storedIds: ids,
          runs: [run],
          markers: [],
          current: CURRENT,
          activity: 'idle-writer',
        });
        expect(s.state).toBe('screened');
      }),
      { seed: SEED, numRuns: 50 },
    );
  });
});
describe('Property 31: candidate selection ignores malformed runs (task 14.2 closure)', () => {
  it('every selected result comes from a run whose counters match its scope, and malformed runs never override', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            members: fc.subarray([1, 2, 3, 4, 5], { minLength: 2 }),
            counters: fc.constantFrom('right', 'mismatch', 'equal-wrong'),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        (specs) => {
          const runs: ScreeningRun[] = specs.map((s, i) => {
            const n = s.members.length;
            const right = (n * (n - 1)) / 2;
            const compared = s.counters === 'equal-wrong' ? right + 1 : right;
            return {
              screeningRunId: runId(i + 1),
              scopeKind: 'full',
              recordIdsScreened: s.members.map(recId),
              pairsCompared: compared,
              expectedPairs: s.counters === 'mismatch' ? compared + 1 : compared,
              candidateCount: n,
              startedAt: at(i),
              finishedAt: at(i),
              ...CURRENT,
            };
          });
          const pairs = specs.flatMap((s, i) =>
            s.members.flatMap((a, x) =>
              s.members.slice(x + 1).map((b) => storedPair(runId(i + 1), a, b)),
            ),
          );
          const validIds = new Set(
            specs.flatMap((s, i) => (s.counters === 'right' ? [runId(i + 1)] : [])),
          );
          for (const selected of selectCurrentPairs(runs, pairs)) {
            expect(validIds.has(selected.run.screeningRunId)).toBe(true);
            expect(selected.pair.runId).toBe(selected.run.screeningRunId);
          }
        },
      ),
      { seed: SEED, numRuns: 300 },
    );
  });
});