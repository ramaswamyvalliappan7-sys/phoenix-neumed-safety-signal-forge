// Read-only access to one stored Candidate_Pair for the Comparison_View (task 11.5; design
// 5.9, 5.12, 7, 12.5, "Data Models", Decision D8; ADS-9.1, ADS-9.6, ADS-9.9, ADS-11.5,
// ADS-11.6, ADS-11.8).
//
// The reader only reads. It never calls runWrite, never opens a read-write transaction, and
// never asks for writer access, so it works the same in a Writer_Tab and a Read_Only_Tab.
// It shows stored rule output as stored: it never compares, scores, bands, lists, or
// explains a pair again, and it never derives a disposition from a score. Nothing stored is
// changed, including inconsistent records, which are reported as they are.
//
// Which result is shown: exactly the stored Candidate_Pair named by its Screening_Run_ID and
// its Pair_Key (the IndexedDB key [runId, pairKey]). A pair is never looked up by its
// Case_References, and no other run's result is ever substituted.
//
// Whether the result is current uses the candidate-list rule (Decision D8, the same
// runCompared function as the CandidateReader): the most recent committed Screening_Run
// whose recorded scope compared the two records. The result is 'current' only when that run
// is this result's run and it stored the pair as a listed 'candidate'. When no committed run
// (not even this result's own run) records a scope that covers the two records, the stored
// evidence is inconsistent and the result is reported as 'scope-unverified', never current.
//
// The pair's Decision_History is read by Pair_Key only and ordered with the accepted
// historyFor; the Current_Disposition is the accepted currentDisposition of that history.
import { currentDisposition, historyFor } from '../core/decisions/index.ts';
import { isIdentifier, isRecordId } from '../core/ids.ts';
import { toComparable } from '../core/screening/index.ts';
import type {
  AgeDerivation,
  ConfigurationVersion,
  DecisionEntry,
  PairKey,
  RecordId,
  ScreeningRun,
  ScreeningRunId,
  StoredCandidatePair,
  StoredCase,
} from '../core/types.ts';
import {
  decisionEntriesByPairKey,
  getCandidatePair,
  getScreeningConfig,
  getStoredCase,
  listScreeningRuns,
  type PnssfDatabase,
} from '../storage/index.ts';
import { runCompared } from './candidate-reader.ts';

/** One record of the compared pair, read from the stored case. */
export interface ComparisonRecord {
  recordId: RecordId;
  /** The stored case, or null when no case with this Record_ID is stored. */
  stored: StoredCase | null;
}

export type ComparisonCurrency =
  /** The current listed result for this Pair_Key (as in the Duplicate candidates list). */
  | 'current'
  /** A later Screening_Run compared the same two records; this result is earlier. */
  | 'superseded'
  /** The most recent comparing run is this run, but it did not store the pair as listed. */
  | 'not-listed'
  /** No committed run, not even this result's own run, records a scope covering the pair. */
  | 'scope-unverified';

export interface ComparisonData {
  pair: StoredCandidatePair;
  run: ScreeningRun;
  /** The lower and the higher Record_ID of the Pair_Key, in that order (Record A, B). */
  records: [ComparisonRecord, ComparisonRecord];
  currency: ComparisonCurrency;
  /** The most recent committed run whose scope compared the two records, or null. */
  latestComparingRunId: ScreeningRunId | null;
  /** Band labels by Configuration_Version and band id, for this pair and its history. */
  bandLabels: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Every Decision_Entry of the Pair_Key, oldest first (historyFor). */
  history: DecisionEntry[];
  /** The Current_Disposition of the Pair_Key (currentDisposition), or null. */
  currentDisposition: DecisionEntry | null;
  /**
   * The latest result for the Pair_Key (design 5.12, 7; ADS-11.7): the result stored by the
   * most recent committed run that compared the two records. pair is null when that run
   * stored no result for the pair. The whole value is null when no committed run compared
   * the two records.
   */
  latestResult: { runId: ScreeningRunId; pair: StoredCandidatePair | null } | null;
  /**
   * The age-group derivation of each record (ADS-3.5), produced by the accepted
   * toComparable with the stored Screening_Configuration of this result's
   * Configuration_Version. Null for a record when its case or that configuration is not
   * stored, or when no age group could be derived.
   */
  ageDerivations: [AgeDerivation | null, AgeDerivation | null];
}

export interface ComparisonReader {
  /**
   * The stored result of this Screening_Run for this Pair_Key, or null when the identifiers
   * are not well formed or no such result (or its Screening_Run) is stored.
   */
  getComparison(runId: string, pairKey: string): Promise<ComparisonData | null>;
}

/** The two Record_IDs of a well-formed Pair_Key (lower first, distinct), or null. */
export function parsePairKey(pairKey: unknown): [RecordId, RecordId] | null {
  if (typeof pairKey !== 'string') return null;
  const parts = pairKey.split('|');
  if (parts.length !== 2) return null;
  const [lower, higher] = parts;
  if (!isRecordId(lower) || !isRecordId(higher) || !(lower < higher)) return null;
  return [lower, higher];
}

/**
 * Whether a stored result is the current one (see the module comment). `runs` are every
 * committed Screening_Run, oldest first; `pair` is the stored result of `pair.runId`.
 */
export function comparisonCurrency(
  runs: readonly ScreeningRun[],
  pair: StoredCandidatePair,
): { currency: ComparisonCurrency; latestComparingRunId: ScreeningRunId | null } {
  const newest = [...runs].reverse().find((r) => runCompared(r, pair.lowerId, pair.higherId));
  if (newest === undefined) return { currency: 'scope-unverified', latestComparingRunId: null };
  const latestComparingRunId = newest.screeningRunId;
  if (latestComparingRunId !== pair.runId) {
    // A later run compared the pair, or this result's own run does not cover it.
    const ownRun = runs.find((r) => r.screeningRunId === pair.runId);
    const ownCovers = ownRun !== undefined && runCompared(ownRun, pair.lowerId, pair.higherId);
    return { currency: ownCovers ? 'superseded' : 'scope-unverified', latestComparingRunId };
  }
  const listed = pair.kind === 'candidate' && pair.listed;
  return { currency: listed ? 'current' : 'not-listed', latestComparingRunId };
}

/** A Comparison_View reader over the Local_Store. */
export function createComparisonReader(deps: {
  openDatabase: () => Promise<PnssfDatabase>;
}): ComparisonReader {
  return Object.freeze({
    async getComparison(runId: string, pairKey: string): Promise<ComparisonData | null> {
      const ids = parsePairKey(pairKey);
      if (!isIdentifier('run', runId) || ids === null) return null;
      const key: PairKey = `${ids[0]}|${ids[1]}`;
      const db = await deps.openDatabase();
      // Runs first, then the pair, then cases and history: each later read includes what
      // the earlier reads saw (a pair is committed with its run; cases before any run).
      const runs = await listScreeningRuns(db);
      const run = runs.find((r) => r.screeningRunId === runId);
      if (run === undefined) return null;
      const pair = await getCandidatePair(db, runId, key);
      if (
        pair === undefined ||
        pair.runId !== runId ||
        pair.pairKey !== key ||
        pair.lowerId !== ids[0] ||
        pair.higherId !== ids[1]
      ) {
        return null;
      }
      const { currency, latestComparingRunId } = comparisonCurrency(runs, pair);

      const [lower, higher] = await Promise.all([
        getStoredCase(db, ids[0]),
        getStoredCase(db, ids[1]),
      ]);
      const history = historyFor(key, await decisionEntriesByPairKey(db, key));

      let latestPair: StoredCandidatePair | null = null;
      if (latestComparingRunId === pair.runId) latestPair = pair;
      else if (latestComparingRunId !== null) {
        latestPair = (await getCandidatePair(db, latestComparingRunId, key)) ?? null;
      }

      const versions = new Set<ConfigurationVersion>([pair.configurationVersion]);
      for (const entry of history) versions.add(entry.configurationVersion);
      const bandLabels: Record<string, Record<string, string>> = {};
      let ageDerivations: ComparisonData['ageDerivations'] = [null, null];
      for (const version of versions) {
        const stored = await getScreeningConfig(db, version);
        if (version === pair.configurationVersion && stored !== undefined) {
          const config = stored.config;
          const derive = (c: StoredCase | undefined) =>
            c === undefined ? null : (toComparable(c, config).signals.ageGroup.age ?? null);
          ageDerivations = [derive(lower), derive(higher)];
        }
        bandLabels[version] = Object.fromEntries(
          (stored?.config.bands ?? []).map((band) => [band.id, band.label]),
        );
      }

      return {
        pair,
        run,
        records: [
          { recordId: ids[0], stored: lower ?? null },
          { recordId: ids[1], stored: higher ?? null },
        ],
        currency,
        latestComparingRunId,
        bandLabels,
        history,
        currentDisposition: currentDisposition(history) ?? null,
        latestResult:
          latestComparingRunId === null ? null : { runId: latestComparingRunId, pair: latestPair },
        ageDerivations,
      };
    },
  });
}
