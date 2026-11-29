// Review correction for task 14.2: a stored Screening_Run establishes coverage only when its
// counters agree with each other AND with the pair count of its declared scope. Expected
// results are written out as literals.
import { describe, expect, it } from 'vitest';
import {
  deriveScreeningStatus,
  recordScreeningStates,
  unscreenedRecordIds,
} from '../../../src/core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type RecordId,
  type ScreeningRun,
} from '../../../src/core/types.ts';
import { CFG_VERSION, recId } from '../../support/candidate.ts';
import { runId } from '../../support/storage.ts';

const CURRENT = {
  configurationVersion: CFG_VERSION,
  screenerVersion: SCREENER_VERSION,
  normalizationVersion: NORMALIZATION_VERSION,
};
const [A, B, C] = [recId(1), recId(2), recId(3)] as [RecordId, RecordId, RecordId];

function stored(extra: Partial<ScreeningRun>): ScreeningRun {
  return {
    screeningRunId: runId(1),
    scopeKind: 'full',
    recordIdsScreened: [A, B, C],
    pairsCompared: 3,
    expectedPairs: 3,
    candidateCount: 0,
    startedAt: '2026-11-02T14:00:00.000Z',
    finishedAt: '2026-11-02T14:01:00.000Z',
    ...CURRENT,
    ...extra,
  };
}

describe('stored run completeness (task 14.2 review correction)', () => {
  it('A: a full run of A, B, C with 1 of 1 pairs does not establish coverage', () => {
    const bad = stored({ pairsCompared: 1, expectedPairs: 1 });
    expect(unscreenedRecordIds([A, B, C], [bad], CURRENT)).toEqual([A, B, C]);
    expect(recordScreeningStates([A, B, C], [bad], CURRENT)).toEqual([
      'not-yet-screened',
      'not-yet-screened',
      'not-yet-screened',
    ]);
  });

  it('B: a full run of A, B, C with 3 of 3 pairs establishes coverage', () => {
    expect(unscreenedRecordIds([A, B, C], [stored({})], CURRENT)).toEqual([]);
    expect(recordScreeningStates([A, B, C], [stored({})], CURRENT)).toEqual([
      'screened',
      'screened',
      'screened',
    ]);
  });

  it('C: a batch run with equal but wrong counters cannot establish coverage', () => {
    // Batch: one new record C and two existing records needs 0 + 1*2 = 2 pairs.
    const good = stored({
      scopeKind: 'batch',
      recordIdsScreened: [A, B, C],
      newRecordIds: [C],
      pairsCompared: 2,
      expectedPairs: 2,
    });
    const first = stored({ recordIdsScreened: [A, B], pairsCompared: 1, expectedPairs: 1 });
    expect(unscreenedRecordIds([A, B, C], [first, good], CURRENT)).toEqual([]);
    for (const wrong of [0, 1, 3]) {
      const bad = { ...good, pairsCompared: wrong, expectedPairs: wrong };
      expect(unscreenedRecordIds([A, B, C], [first, bad], CURRENT)).toEqual([A, B, C]);
    }
  });
  it('D: duplicate or inconsistent scope identifiers cannot fabricate coverage', () => {
    const cases: ScreeningRun[] = [
      stored({ recordIdsScreened: [A, A, B, C], pairsCompared: 6, expectedPairs: 6 }),
      stored({ recordIdsScreened: [A, B, C], newRecordIds: [C], pairsCompared: 3, expectedPairs: 3 }),
      stored({ scopeKind: 'batch', recordIdsScreened: [A, B, C], pairsCompared: 2, expectedPairs: 2 }),
      stored({
        scopeKind: 'batch',
        recordIdsScreened: [A, B, C],
        newRecordIds: [C, C],
        pairsCompared: 3,
        expectedPairs: 3,
      }),
      stored({
        scopeKind: 'batch',
        recordIdsScreened: [A, B],
        newRecordIds: [C],
        pairsCompared: 2,
        expectedPairs: 2,
      }),
      stored({ recordIdsScreened: ['' as RecordId, A, B], pairsCompared: 3, expectedPairs: 3 }),
      stored({ scopeKind: 'other' as 'full' }),
    ];
    for (const bad of cases) {
      expect(unscreenedRecordIds([A, B, C], [bad], CURRENT)).toEqual([A, B, C]);
    }
  });

  it('a malformed run is never changed and never makes the status Screened', () => {
    const bad = stored({ pairsCompared: 1, expectedPairs: 1 });
    const before = JSON.stringify(bad);
    const status = deriveScreeningStatus({
      storedIds: [A, B, C],
      runs: [bad],
      markers: [],
      current: CURRENT,
      activity: 'idle-writer',
    });
    expect(JSON.stringify(bad)).toBe(before);
    expect(status.state).toBe('not-yet-screened');
    expect(status.screenedCount).toBe(0);
    expect(status.hasCurrentRun).toBe(false);
  });

  it('F: accepted full and batch runs still cover as before', () => {
    const full = stored({ recordIdsScreened: [A, B], pairsCompared: 1, expectedPairs: 1 });
    const batch = stored({
      screeningRunId: runId(2),
      scopeKind: 'batch',
      recordIdsScreened: [A, B, C],
      newRecordIds: [C],
      pairsCompared: 2,
      expectedPairs: 2,
    });
    expect(unscreenedRecordIds([A, B, C], [full], CURRENT)).toEqual([A, B, C]);
    expect(unscreenedRecordIds([A, B, C], [full, batch], CURRENT)).toEqual([]);
  });
});