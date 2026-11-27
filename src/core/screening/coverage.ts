// Screening coverage of stored records (task 9.2; design 5.11 and 5.12; ADS-2.1, ADS-2.8).
//
// Pure and deterministic. Used to choose the scope of the automatic run after an import:
// when any earlier stored record is not yet screened, that run uses full scope (design
// 5.11, Conflicts C15). The derived screening status shown in the interface is task 14.2.
//
// A pair is covered when a committed Screening_Run compared it under the current
// Configuration_Version, SCREENER_VERSION, and NORMALIZATION_VERSION (design 5.11):
// - a full run covers every pair among its recordIdsScreened;
// - a batch run covers every pair among its newRecordIds and every pair of one new record
//   and one other record of its recordIdsScreened.
// Runs with other versions, or with pairsCompared !== expectedPairs, cover nothing. A
// stored record is not yet screened when at least one pair of it with another stored
// record is not covered. Nothing is inferred from Case_References or case content.
import type { ConfigurationVersion, RecordId, ScreeningRun } from '../types.ts';

export interface ScreeningVersions {
  configurationVersion: ConfigurationVersion;
  screenerVersion: string;
  normalizationVersion: string;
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
  const n = storedIds.length;
  const position = new Map<RecordId, number>();
  storedIds.forEach((id, i) => {
    if (position.has(id)) throw new RangeError('A stored Record_ID is listed more than once.');
    position.set(id, i);
  });
  const covered = new Uint8Array(n * n);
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
    if (
      run.configurationVersion !== current.configurationVersion ||
      run.screenerVersion !== current.screenerVersion ||
      run.normalizationVersion !== current.normalizationVersion ||
      run.pairsCompared !== run.expectedPairs
    ) {
      continue;
    }
    if (run.scopeKind === 'full') {
      const all = positions(run.recordIdsScreened);
      for (let i = 0; i < all.length; i += 1) {
        for (let j = i + 1; j < all.length; j += 1) mark(all[i] as number, all[j] as number);
      }
    } else if (run.scopeKind === 'batch') {
      const newOnes = positions(run.newRecordIds);
      const isNew = new Set(newOnes);
      const others = positions(run.recordIdsScreened).filter((p) => !isNew.has(p));
      for (let i = 0; i < newOnes.length; i += 1) {
        const a = newOnes[i] as number;
        for (let j = i + 1; j < newOnes.length; j += 1) mark(a, newOnes[j] as number);
        for (const b of others) mark(a, b);
      }
    }
  }
  return storedIds.filter((_, a) => {
    for (let b = 0; b < n; b += 1) {
      if (b !== a && covered[a * n + b] !== 1) return true;
    }
    return false;
  });
}
