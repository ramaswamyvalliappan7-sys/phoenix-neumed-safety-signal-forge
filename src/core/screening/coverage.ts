// Screening coverage, derived screening status, and result freshness of stored records
// (tasks 9.2 and 14.2; design 5.11 and 5.12; ADS-2.1, ADS-2.8, ADS-6.8, ADS-7.1, ADS-7.9,
// ADS-19.14).
//
// Pure and deterministic. Nothing here reads or writes storage, and nothing is stored: the
// status is derived from committed Screening_Runs, operation markers, and the activity of
// this tab each time it is asked for, so it cannot drift from the stored data (design 5.11).
//
// A pair is covered when a committed Screening_Run compared it under the current
// Configuration_Version, SCREENER_VERSION, and NORMALIZATION_VERSION (design 5.11):
// - a full run covers every pair among its recordIdsScreened;
// - a batch run covers every pair among its newRecordIds and every pair of one new record
//   and one other record of its recordIdsScreened.
// Runs with other versions, or with pairsCompared !== expectedPairs, cover nothing. A
// stored record is not yet screened when at least one pair of it with another stored
// record is not covered. Nothing is inferred from Case_References or case content, from the
// existence, time, or scope name of a run, from an empty or non-empty candidate list, or
// from progress messages.
//
// Derived status (design 5.11), highest precedence first:
//   1. Screening in progress: this tab runs screening, or an unconfirmed (Read_Only) tab
//      sees an unacknowledged 'started' screening marker after the latest committed run
//      (it may be running in another tab).
//   2. Screening failed: after the latest committed run, a screening marker ended 'failed'
//      or 'cancelled', or is still 'started' although this tab is the confirmed Writer_Tab
//      and runs nothing (an interrupted run). A failure before a later committed run is
//      history and does not count; a committed run never hides a later failure.
//   3. Out of date: some record is not covered under the current versions, and an earlier
//      committed run under other versions did cover a pair that is now uncovered.
//   4. Not yet screened: some record (or a single stored record with no run at all) is not
//      covered under the current versions and no earlier-version run explains it.
//   5. Screened: every stored record is covered against every other stored record by
//      committed runs under the current versions.
import type { ConfigurationVersion, RecordId, ScreeningRun, ScreeningScope } from '../types.ts';
import { expectedPairCount } from './pairs.ts';

export interface ScreeningVersions {
  configurationVersion: ConfigurationVersion;
  screenerVersion: string;
  normalizationVersion: string;
}

/** The versions stored with a Screening_Run or a Candidate_Pair. */
export interface StoredVersions {
  configurationVersion: string;
  screenerVersion: string;
  normalizationVersion: string;
}

function matchesVersions(run: StoredVersions, current: ScreeningVersions): boolean {
  return (
    run.configurationVersion === current.configurationVersion &&
    run.screenerVersion === current.screenerVersion &&
    run.normalizationVersion === current.normalizationVersion
  );
}

/**
 * The accepted-run test (design 5.10 and 5.11). A stored run covers pairs only when its
 * scope can be rebuilt from the stored fields and its counters agree with that scope:
 * - pairsCompared === expectedPairs, and both equal expectedPairCount of the rebuilt scope
 *   (full: ids = recordIdsScreened; batch: newIds = newRecordIds, existingIds = the other
 *   recordIdsScreened), so two equal but wrong counters prove nothing;
 * - Record_IDs are non-empty text and distinct (expectedPairCount refuses repeats);
 * - a full run has no newRecordIds; a batch run has newRecordIds, all listed in
 *   recordIdsScreened.
 * A run that fails the test is never corrected or changed; it simply covers nothing.
 */
export function isAccepted(run: ScreeningRun): boolean {
  try {
    if (run.pairsCompared !== run.expectedPairs) return false;
    const screened = run.recordIdsScreened;
    if (!Array.isArray(screened)) return false;
    let scope: ScreeningScope;
    if (run.scopeKind === 'full') {
      if (run.newRecordIds !== undefined) return false;
      scope = { kind: 'full', ids: [...screened] };
    } else if (run.scopeKind === 'batch') {
      const added = run.newRecordIds;
      if (!Array.isArray(added)) return false;
      const listed = new Set<RecordId>(screened);
      if (!added.every((id) => listed.has(id))) return false;
      const isNew = new Set<RecordId>(added);
      scope = {
        kind: 'batch',
        newIds: [...added],
        existingIds: screened.filter((id) => !isNew.has(id)),
      };
      // The new and existing lists must hold every listed Record_ID exactly once.
      if (scope.newIds.length + scope.existingIds.length !== screened.length) return false;
    } else {
      return false;
    }
    return run.expectedPairs === expectedPairCount(scope);
  } catch {
    return false;
  }
}

interface Coverage {
  n: number;
  position: Map<RecordId, number>;
  covered: Uint8Array;
  /** Positions of stored records listed in recordIdsScreened of an included run. */
  inIncludedRun: Set<number>;
}

/** Pair coverage of the stored records by the runs that `include` selects. */
function buildCoverage(
  storedIds: readonly RecordId[],
  runs: readonly ScreeningRun[],
  include: (run: ScreeningRun) => boolean,
): Coverage {
  const n = storedIds.length;
  const position = new Map<RecordId, number>();
  storedIds.forEach((id, i) => {
    if (position.has(id)) throw new RangeError('A stored Record_ID is listed more than once.');
    position.set(id, i);
  });
  const covered = new Uint8Array(n * n);
  const inIncludedRun = new Set<number>();
  const mark = (a: number, b: number): void => {
    covered[a * n + b] = 1;
    covered[b * n + a] = 1;
  };
  const positions = (ids: readonly RecordId[] | undefined): number[] => {
    const out = new Set<number>();
    for (const id of ids ?? []) {
      const p = position.get(id);
      if (p !== undefined) out.add(p);
    }
    return [...out];
  };
  for (const run of runs) {
    if (!include(run)) continue;
    const screened = positions(run.recordIdsScreened);
    for (const p of screened) inIncludedRun.add(p);
    if (run.scopeKind === 'full') {
      for (let i = 0; i < screened.length; i += 1) {
        for (let j = i + 1; j < screened.length; j += 1) {
          mark(screened[i] as number, screened[j] as number);
        }
      }
    } else if (run.scopeKind === 'batch') {
      const newOnes = positions(run.newRecordIds);
      const isNew = new Set(newOnes);
      const others = screened.filter((p) => !isNew.has(p));
      for (let i = 0; i < newOnes.length; i += 1) {
        const a = newOnes[i] as number;
        for (let j = i + 1; j < newOnes.length; j += 1) mark(a, newOnes[j] as number);
        for (const b of others) mark(a, b);
      }
    }
  }
  return { n, position, covered, inIncludedRun };
}

function hasUncoveredPair(c: Coverage, a: number): boolean {
  for (let b = 0; b < c.n; b += 1) {
    if (b !== a && c.covered[a * c.n + b] !== 1) return true;
  }
  return false;
}

/**
 * The stored Record_IDs (in the given order) that committed runs under the current
 * versions do not cover against every other stored Record_ID. Refuses a repeated
 * Record_ID in `storedIds`.
 */
export function unscreenedRecordIds(
  storedIds: readonly RecordId[],
  runs: readonly ScreeningRun[],
  current: ScreeningVersions,
): RecordId[] {
  const coverage = buildCoverage(
    storedIds,
    runs,
    (run) => matchesVersions(run, current) && isAccepted(run),
  );
  return storedIds.filter((_, a) => hasUncoveredPair(coverage, a));
}

/**
 * The scope of "Run screening" (design 5.11): incremental only when every earlier record is
 * Screened. Earlier records are those listed by an accepted run under the current versions;
 * the others are new. Returns null (the caller uses full scope, which compares a superset of
 * the required pairs) when there is no new record, no earlier record, or an earlier record is
 * not Screened.
 */
export function incrementalScope(
  storedIds: readonly RecordId[],
  runs: readonly ScreeningRun[],
  current: ScreeningVersions,
): { newIds: RecordId[]; existingIds: RecordId[] } | null {
  const coverage = buildCoverage(
    storedIds,
    runs,
    (run) => matchesVersions(run, current) && isAccepted(run),
  );
  const existingIds = storedIds.filter((_, i) => coverage.inIncludedRun.has(i));
  const newIds = storedIds.filter((_, i) => !coverage.inIncludedRun.has(i));
  if (newIds.length === 0 || existingIds.length === 0) return null;
  return unscreenedRecordIds(existingIds, runs, current).length === 0
    ? { newIds, existingIds }
    : null;
}
// ---------------------------------------------------------------------------------------
// Record states (design 5.11)
// ---------------------------------------------------------------------------------------

/** The state of one stored record (design 5.11). */
export type RecordScreeningState = 'screened' | 'not-yet-screened' | 'out-of-date';

/**
 * The state of each stored record, in the order of `storedIds`:
 * - screened: every pair of it with another stored record is covered by committed runs under
 *   the current versions, and at least one such run lists the record (so a record is never
 *   Screened merely because there is nothing to compare it with);
 * - out-of-date: not screened, and a pair of it that is now uncovered was covered by a
 *   committed run under other versions;
 * - not-yet-screened: otherwise.
 */
export function recordScreeningStates(
  storedIds: readonly RecordId[],
  runs: readonly ScreeningRun[],
  current: ScreeningVersions,
): RecordScreeningState[] {
  const now = buildCoverage(
    storedIds,
    runs,
    (run) => matchesVersions(run, current) && isAccepted(run),
  );
  const earlier = buildCoverage(
    storedIds,
    runs,
    (run) => !matchesVersions(run, current) && isAccepted(run),
  );
  return storedIds.map((_, a): RecordScreeningState => {
    if (!hasUncoveredPair(now, a) && now.inIncludedRun.has(a)) return 'screened';
    for (let b = 0; b < now.n; b += 1) {
      if (b !== a && now.covered[a * now.n + b] !== 1 && earlier.covered[a * now.n + b] === 1) {
        return 'out-of-date';
      }
    }
    return 'not-yet-screened';
  });
}

// ---------------------------------------------------------------------------------------
// Derived screening status (design 5.11)
// ---------------------------------------------------------------------------------------

export type ScreeningState =
  'not-yet-screened' | 'in-progress' | 'screened' | 'failed' | 'out-of-date';

/**
 * What this tab knows about a screening run in progress:
 * - 'running-here': this tab's ScreeningService is between its pre-checks and its result;
 * - 'idle-writer': this tab is the confirmed Writer_Tab and runs nothing;
 * - 'unconfirmed': this tab is read-only or its writer role is not confirmed, so a 'started'
 *   marker may belong to a run in another tab.
 */
export type TabActivity = 'running-here' | 'idle-writer' | 'unconfirmed';

/** The fields of an operation marker that the status uses (OperationMarker fits). */
export interface ScreeningMarkerView {
  kind: string;
  status: string;
  startedAt?: string;
  endedAt?: string;
  failureCause?: string;
}

export interface ScreeningFailure {
  kind: 'failed' | 'cancelled' | 'interrupted';
  /** The stored failure cause of a failed or cancelled marker; null when interrupted. */
  cause: string | null;
}

export interface ScreeningStatus {
  state: ScreeningState;
  recordCount: number;
  screenedCount: number;
  notYetScreenedCount: number;
  outOfDateCount: number;
  /** Records that are not Screened (not yet screened plus out of date). */
  unscreenedCount: number;
  /** 'here' for this tab's run, 'possibly-elsewhere' for an unconfirmed tab; else 'none'. */
  progress: 'none' | 'here' | 'possibly-elsewhere';
  /** The failed, cancelled, or interrupted attempt after the latest committed run, if any. */
  failure: ScreeningFailure | null;
  /** True when at least one committed accepted run exists under the current versions. */
  hasCurrentRun: boolean;
  /** True when at least one committed run exists, whatever its versions. */
  hasAnyRun: boolean;
}

export interface ScreeningStatusInput {
  storedIds: readonly RecordId[];
  runs: readonly ScreeningRun[];
  markers: readonly ScreeningMarkerView[];
  current: ScreeningVersions;
  activity: TabActivity;
}

/** The finish time of the latest accepted committed run; a run record that is not accepted proves nothing. */
function latestFinish(runs: readonly ScreeningRun[]): string | null {
  let latest: string | null = null;
  for (const run of runs) {
    if (isAccepted(run) && (latest === null || run.finishedAt > latest)) latest = run.finishedAt;
  }
  return latest;
}

/**
 * The screening attempts after the latest committed run (design 5.11). Only markers of kind
 * 'screening-run' count; 'committed' and 'acknowledged' markers never do. A marker counts
 * when it started (if still 'started') or ended (if 'failed' or 'cancelled') after the
 * latest committed run finished.
 */
export function screeningAttempts(
  markers: readonly ScreeningMarkerView[],
  runs: readonly ScreeningRun[],
): { started: boolean; failure: ScreeningFailure | null } {
  const latest = latestFinish(runs);
  const after = (time: string | undefined): time is string =>
    time !== undefined && (latest === null || time > latest);
  const screening = markers.filter((m) => m.kind === 'screening-run');
  const started = screening.some((m) => m.status === 'started' && after(m.startedAt));
  let newest: { time: string; marker: ScreeningMarkerView } | null = null;
  for (const m of screening) {
    if (m.status !== 'failed' && m.status !== 'cancelled') continue;
    const time = m.endedAt ?? m.startedAt;
    if (!after(time)) continue;
    if (newest === null || time > newest.time) newest = { time, marker: m };
  }
  const failure: ScreeningFailure | null =
    newest === null
      ? null
      : newest.marker.status === 'cancelled'
        ? { kind: 'cancelled', cause: newest.marker.failureCause ?? 'cancelled' }
        : { kind: 'failed', cause: newest.marker.failureCause ?? 'unknown' };
  return { started, failure };
}

/** Derives the screening status of the store. Never writes, acknowledges, or changes anything. */
export function deriveScreeningStatus(input: ScreeningStatusInput): ScreeningStatus {
  const { storedIds, runs, markers, current, activity } = input;
  const states = recordScreeningStates(storedIds, runs, current);
  const count = (s: RecordScreeningState): number => states.filter((x) => x === s).length;
  const screenedCount = count('screened');
  const notYetScreenedCount = count('not-yet-screened');
  const outOfDateCount = count('out-of-date');
  const attempts = screeningAttempts(markers, runs);

  let progress: ScreeningStatus['progress'] = 'none';
  let failure: ScreeningFailure | null = null;
  if (activity === 'running-here') progress = 'here';
  else if (attempts.started && activity === 'unconfirmed') progress = 'possibly-elsewhere';
  else if (attempts.started) failure = { kind: 'interrupted', cause: null };
  else failure = attempts.failure;

  let state: ScreeningState;
  if (progress !== 'none') state = 'in-progress';
  else if (failure !== null) state = 'failed';
  else if (outOfDateCount > 0) state = 'out-of-date';
  else if (notYetScreenedCount > 0 || storedIds.length === 0) state = 'not-yet-screened';
  else state = 'screened';

  return {
    state,
    recordCount: storedIds.length,
    screenedCount,
    notYetScreenedCount,
    outOfDateCount,
    unscreenedCount: notYetScreenedCount + outOfDateCount,
    progress,
    failure,
    hasCurrentRun: runs.some((r) => matchesVersions(r, current) && isAccepted(r)),
    hasAnyRun: runs.length > 0,
  };
}

// ---------------------------------------------------------------------------------------
// Result freshness (design 5.12)
// ---------------------------------------------------------------------------------------

export type VersionPart = 'configuration' | 'screener' | 'normalization';

/**
 * Freshness of one shown pair against the current versions:
 * - current: all three stored versions equal the current ones;
 * - historical: at least one differs (named in `differing`); the result is kept as stored and
 *   never rescored;
 * - cannot-be-established: the current versions are unavailable or a stored version is empty.
 */
export interface PairFreshness {
  kind: 'current' | 'historical' | 'cannot-be-established';
  differing: VersionPart[];
}

export function pairFreshness(
  stored: StoredVersions,
  current: ScreeningVersions | null,
): PairFreshness {
  const empty = (v: string): boolean => v.length === 0;
  if (
    current === null ||
    empty(stored.configurationVersion) ||
    empty(stored.screenerVersion) ||
    empty(stored.normalizationVersion)
  ) {
    return { kind: 'cannot-be-established', differing: [] };
  }
  const differing: VersionPart[] = [];
  if (stored.configurationVersion !== current.configurationVersion) differing.push('configuration');
  if (stored.screenerVersion !== current.screenerVersion) differing.push('screener');
  if (stored.normalizationVersion !== current.normalizationVersion) differing.push('normalization');
  return { kind: differing.length === 0 ? 'current' : 'historical', differing };
}

/**
 * Freshness of the whole shown list: 'none' for no pairs; 'cannot-be-established' when the
 * current versions are unavailable; 'mixed' when the shown pairs come from more than one
 * combination of versions; otherwise 'current' or 'historical' for the one combination.
 */
export type ListFreshness = 'none' | 'current' | 'historical' | 'mixed' | 'cannot-be-established';

export function listFreshness(
  shown: readonly StoredVersions[],
  current: ScreeningVersions | null,
): ListFreshness {
  if (shown.length === 0) return 'none';
  if (current === null) return 'cannot-be-established';
  const combinations = new Set(
    shown.map((v) => `${v.configurationVersion}|${v.screenerVersion}|${v.normalizationVersion}`),
  );
  if (combinations.size > 1) return 'mixed';
  const [only] = shown;
  return only !== undefined && matchesVersions(only, current) ? 'current' : 'historical';
}
