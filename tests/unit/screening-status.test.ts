// Task 14.2: derived screening status (design 5.11) from stored runs and operation markers.
// Expected states are written out as literals. All data is invented.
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
import { CFG_VERSION, recId } from '../support/candidate.ts';
import { runId, screeningRun } from '../support/storage.ts';

const CURRENT = {
  configurationVersion: CFG_VERSION,
  screenerVersion: SCREENER_VERSION,
  normalizationVersion: NORMALIZATION_VERSION,
};
const IDS: RecordId[] = [recId(1), recId(2), recId(3)];
const T1 = '2026-11-02T14:01:00.000Z';
const T2 = '2026-11-02T15:00:00.000Z';
const T3 = '2026-11-02T16:00:00.000Z';

const fullRun = (n: number, at: string, ids: RecordId[] = IDS): ScreeningRun => ({
  ...screeningRun(runId(n), at, ids),
});
const marker = (extra: Partial<ScreeningMarkerView>): ScreeningMarkerView => ({
  kind: 'screening-run',
  status: 'started',
  ...extra,
});

function state(
  runs: ScreeningRun[],
  markers: ScreeningMarkerView[] = [],
  activity: TabActivity = 'idle-writer',
  storedIds: RecordId[] = IDS,
) {
  return deriveScreeningStatus({ storedIds, runs, markers, current: CURRENT, activity });
}

describe('derived screening status (task 14.2)', () => {
  it('Not yet screened: no run', () => {
    expect(state([]).state).toBe('not-yet-screened');
    expect(state([]).hasAnyRun).toBe(false);
  });

  it('Screened: a complete current full run covers every pair', () => {
    const s = state([fullRun(1, T1)]);
    expect(s.state).toBe('screened');
    expect([s.screenedCount, s.unscreenedCount]).toEqual([3, 0]);
  });

  it('a run, a timestamp, or an empty list alone never gives Screened', () => {
    expect(state([fullRun(1, T1, [IDS[0] as RecordId, IDS[1] as RecordId])]).state).toBe(
      'not-yet-screened',
    );
    expect(state([{ ...fullRun(1, T1), pairsCompared: 2, expectedPairs: 2 }]).state).toBe(
      'not-yet-screened',
    );
  });

  it('Screening in progress outranks everything; an unconfirmed tab says it may be elsewhere', () => {
    expect(state([fullRun(1, T1)], [], 'running-here')).toMatchObject({
      state: 'in-progress',
      progress: 'here',
    });
    const started = marker({ startedAt: T2 });
    expect(state([fullRun(1, T1)], [started], 'unconfirmed')).toMatchObject({
      state: 'in-progress',
      progress: 'possibly-elsewhere',
    });
  });

  it('a started marker in the confirmed Writer_Tab with nothing running is an interrupted run', () => {
    const s = state([fullRun(1, T1)], [marker({ startedAt: T2 })]);
    expect(s.state).toBe('failed');
    expect(s.failure).toEqual({ kind: 'interrupted', cause: null });
  });

  it('failed and cancelled markers after the latest run give Screening failed', () => {
    const failed = marker({ status: 'failed', startedAt: T2, endedAt: T2, failureCause: 'worker-error' });
    expect(state([fullRun(1, T1)], [failed]).failure).toEqual({ kind: 'failed', cause: 'worker-error' });
    const cancelled = marker({ status: 'cancelled', startedAt: T2, endedAt: T2, failureCause: 'cancelled' });
    expect(state([fullRun(1, T1)], [cancelled])).toMatchObject({
      state: 'failed',
      failure: { kind: 'cancelled', cause: 'cancelled' },
    });
  });

  it('an earlier failure never overrides a later complete run', () => {
    const failed = marker({ status: 'failed', startedAt: T1, endedAt: T1, failureCause: 'x' });
    expect(state([fullRun(1, T2)], [failed]).state).toBe('screened');
  });

  it('committed and acknowledged markers, and other marker kinds, change nothing', () => {
    const others: ScreeningMarkerView[] = [
      marker({ status: 'committed', startedAt: T3, endedAt: T3 }),
      marker({ status: 'acknowledged', startedAt: T3, endedAt: T3 }),
      marker({ kind: 'import', status: 'failed', startedAt: T3, endedAt: T3 }),
    ];
    expect(state([fullRun(1, T1)], others).state).toBe('screened');
  });

  it('a started marker older than the latest run is ignored', () => {
    expect(state([fullRun(1, T2)], [marker({ startedAt: T1 })]).state).toBe('screened');
  });

  it('Out of date: only a run under another version covered the pairs', () => {
    const old = { ...fullRun(1, T1), screenerVersion: 'screener-0' };
    expect(state([old])).toMatchObject({ state: 'out-of-date', outOfDateCount: 3 });
    const oldConfig = { ...fullRun(1, T1), configurationVersion: 'cfg_fedcba9876543210' as const };
    expect(state([oldConfig]).state).toBe('out-of-date');
    const oldNorm = { ...fullRun(1, T1), normalizationVersion: 'norm-0' };
    expect(state([oldNorm]).state).toBe('out-of-date');
  });

  it('a later current run restores Screened after an older-version run', () => {
    const old = { ...fullRun(1, T1), screenerVersion: 'screener-0' };
    expect(state([old, fullRun(2, T2)]).state).toBe('screened');
  });

  it('a newly stored record is not falsely Screened', () => {
    const extra = [...IDS, recId(4)];
    const s = state([fullRun(1, T1)], [], 'idle-writer', extra);
    expect(s.state).toBe('not-yet-screened');
    expect(s.screenedCount).toBe(0);
    expect(s.unscreenedCount).toBe(4);
  });

  it('a batch run completes coverage with an earlier run', () => {
    const batch: ScreeningRun = {
      ...fullRun(2, T2, [recId(4), ...IDS]),
      scopeKind: 'batch',
      newRecordIds: [recId(4)],
      pairsCompared: 3,
      expectedPairs: 3,
    };
    expect(state([fullRun(1, T1), batch], [], 'idle-writer', [...IDS, recId(4)]).state).toBe(
      'screened',
    );
    expect(state([batch], [], 'idle-writer', [...IDS, recId(4)]).state).toBe('not-yet-screened');
  });

  it('reading status changes no input', () => {
    const runs = [fullRun(1, T1)];
    const markers = [marker({ startedAt: T2 })];
    const before = JSON.stringify([runs, markers]);
    state(runs, markers);
    expect(JSON.stringify([runs, markers])).toBe(before);
  });
});