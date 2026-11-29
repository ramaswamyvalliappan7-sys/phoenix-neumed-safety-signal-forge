// Task 14.2 acceptance: eligibility of the incremental "Run screening" scope (design 5.11).
// Literal expected values; the scope rule is the one in coverage.ts (incrementalScope).
import { describe, expect, it } from 'vitest';
import { incrementalScope } from '../../../src/core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type RecordId,
  type ScreeningRun,
} from '../../../src/core/types.ts';
import { CFG_VERSION, recId } from '../../support/candidate.ts';
import { runId, screeningRun } from '../../support/storage.ts';

const CURRENT = {
  configurationVersion: CFG_VERSION,
  screenerVersion: SCREENER_VERSION,
  normalizationVersion: NORMALIZATION_VERSION,
};
const ids = (...n: number[]): RecordId[] => n.map(recId);
const full = (n: number, listed: number[], extra: Partial<ScreeningRun> = {}): ScreeningRun => ({
  ...screeningRun(runId(n), '2026-11-02T14:05:09.123Z', ids(...listed)),
  ...extra,
});

describe('incremental "Run screening" eligibility (design 5.11, task 14.2 acceptance)', () => {
  it('A: earlier records fully screened, newly added record unexamined: incremental batch scope', () => {
    const runs = [full(1, [1, 2, 3])];
    expect(incrementalScope(ids(1, 2, 3, 4), runs, CURRENT)).toEqual({
      newIds: ids(4),
      existingIds: ids(1, 2, 3),
    });
  });

  it('B: earlier records lack pair coverage and there is no new record: not eligible', () => {
    // Records 1,2 and 3,4 were each screened, but no run compared 1 with 3, 1 with 4, 2 with 3, 2 with 4.
    const runs = [full(1, [1, 2]), full(2, [3, 4])];
    expect(incrementalScope(ids(1, 2, 3, 4), runs, CURRENT)).toBeNull();
  });

  it('B2: earlier records lack pair coverage and a new record exists: not eligible (full scope needed)', () => {
    const runs = [full(1, [1, 2]), full(2, [3, 4])];
    expect(incrementalScope(ids(1, 2, 3, 4, 5), runs, CURRENT)).toBeNull();
  });

  it('C: no prior runs: not an eligible incremental scope', () => {
    expect(incrementalScope(ids(1, 2, 3), [], CURRENT)).toBeNull();
  });

  it('a run under an earlier screener version gives no earlier coverage: not eligible', () => {
    const runs = [full(1, [1, 2, 3], { screenerVersion: 'screener-0' })];
    expect(incrementalScope(ids(1, 2, 3, 4), runs, CURRENT)).toBeNull();
  });

  it('a malformed earlier run gives no earlier coverage: not eligible', () => {
    const runs = [full(1, [1, 2, 3], { pairsCompared: 1, expectedPairs: 1 })];
    expect(incrementalScope(ids(1, 2, 3, 4), runs, CURRENT)).toBeNull();
  });
});