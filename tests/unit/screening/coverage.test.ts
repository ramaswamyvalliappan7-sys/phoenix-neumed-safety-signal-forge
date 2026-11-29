// Task 9.2: coverage of stored records by committed Screening_Runs (design 5.11, 5.12).
import { describe, expect, it } from 'vitest';
import { unscreenedRecordIds } from '../../../src/core/screening/index.ts';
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
const [A, B, C, D] = [recId(1), recId(2), recId(3), recId(4)] as [
  RecordId,
  RecordId,
  RecordId,
  RecordId,
];

// A stored run has equal, correct counters unless a test overrides them: n(n-1)/2 for a full run of n
// records; k(k-1)/2 + k*m for a batch run of k new and m existing records (written out here, not
// taken from the production code).
function run(n: number, extra: Partial<ScreeningRun>): ScreeningRun {
  const screened = extra.recordIdsScreened ?? [];
  const k = extra.newRecordIds?.length ?? 0;
  const m = screened.length - k;
  const pairs =
    (extra.scopeKind ?? 'full') === 'batch'
      ? (k * (k - 1)) / 2 + k * m
      : (screened.length * (screened.length - 1)) / 2;
  return {
    screeningRunId: runId(n),
    scopeKind: 'full',
    recordIdsScreened: [],
    pairsCompared: pairs,
    expectedPairs: pairs,
    candidateCount: 0,
    startedAt: '2026-11-02T14:00:00.000Z',
    finishedAt: '2026-11-02T14:01:00.000Z',
    ...CURRENT,
    ...extra,
  };
}

describe('unscreenedRecordIds (task 9.2)', () => {
  it('treats zero or one stored record as screened (no pair exists)', () => {
    expect(unscreenedRecordIds([], [], CURRENT)).toEqual([]);
    expect(unscreenedRecordIds([A], [], CURRENT)).toEqual([]);
  });

  it('reports every record when no run exists', () => {
    expect(unscreenedRecordIds([A, B, C], [], CURRENT)).toEqual([A, B, C]);
  });

  it('a full run covers every pair among its records', () => {
    expect(
      unscreenedRecordIds([A, B, C], [run(1, { recordIdsScreened: [A, B, C] })], CURRENT),
    ).toEqual([]);
    expect(
      unscreenedRecordIds([A, B, C, D], [run(1, { recordIdsScreened: [A, B, C] })], CURRENT),
    ).toEqual([A, B, C, D]);
  });

  it('a batch run covers new-new and new-existing pairs, not existing-existing pairs', () => {
    const batch = run(2, { scopeKind: 'batch', recordIdsScreened: [C, A, B], newRecordIds: [C] });
    expect(unscreenedRecordIds([A, B, C], [batch], CURRENT)).toEqual([A, B]);
    const first = run(1, { recordIdsScreened: [A, B] });
    expect(unscreenedRecordIds([A, B, C], [first, batch], CURRENT)).toEqual([]);
  });

  it('ignores runs under other versions and runs that did not compare every pair', () => {
    const full = { recordIdsScreened: [A, B] };
    for (const r of [
      run(1, { ...full, configurationVersion: 'cfg_fedcba9876543210' }),
      run(1, { ...full, screenerVersion: 'screener-0' }),
      run(1, { ...full, normalizationVersion: 'norm-0' }),
      run(1, { ...full, pairsCompared: 0, expectedPairs: 1 }),
    ]) {
      expect(unscreenedRecordIds([A, B], [r], CURRENT)).toEqual([A, B]);
    }
  });

  it('refuses a repeated stored Record_ID', () => {
    expect(() => unscreenedRecordIds([A, A], [], CURRENT)).toThrow(RangeError);
  });
});
