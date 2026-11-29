// Read-only access to stored duplicate-screening results for the Duplicate candidates list
// (task 11.4; design 5.8, 5.11, 5.12, 12.4, "Data Models", Decision D8, Conflicts C3;
// ADS-7.1 to ADS-7.4, ADS-7.9, ADS-7.11, ADS-7.13).
//
// The reader only reads. It never calls runWrite, never opens a read-write transaction, and
// never asks for writer access, so it works the same in a Writer_Tab and a Read_Only_Tab.
// It shows stored rule output as stored: it never compares, scores, bands, or lists a pair
// again, and it never derives a disposition from a score.
//
// Which stored pair is shown (Decision D8, Conflicts C3): for each Pair_Key, the result of
// the most recent committed Screening_Run that compared that pair. A full run compared
// every pair among its recordIdsScreened; an incremental (batch) run compared every pair of
// at least one of its newRecordIds with another of its recordIdsScreened. The pair is shown
// only when that run stored it as a listed 'candidate'. A pair that the most recent
// comparing run did not list (or stored only as a decision snapshot) is not shown, even if
// an earlier run listed it. Decision snapshots are never shown as candidates. Every shown
// pair keeps its own Screening_Run_ID, finish time, and versions, so results of different
// runs are never presented as one run.
//
// Screening attempts (design 5.11): the latest attempt is reported as failed only when a
// failed or cancelled screening marker ended after the latest committed Screening_Run
// finished, and as unfinished only when a screening marker that is still 'started' began
// after the latest committed run finished. Earlier failures followed by a committed run are
// not reported. Committed results always stay readable.
//
// Status and freshness (task 14.2): the reader returns the screening status derived by the pure
// deriveScreeningStatus (core/screening/coverage.ts) from the same stored runs, markers, and
// cases, and a freshness label for each shown pair and for the list. Nothing is stored or
// acknowledged by reading.
//
// Reads happen in an order in which each later read includes what earlier reads saw:
// Screening_Runs, then Candidate_Pairs (pairs of runs not yet read are ignored), then
// stored cases (every screened record was stored before its run), then Decision_Entries,
// then operation markers.
import {
  BUNDLED_SCREENING_CONFIG,
  configurationVersion,
  validateConfig,
} from '../core/config/index.ts';
import { currentDisposition } from '../core/decisions/index.ts';
import {
  deriveScreeningStatus,
  listFreshness,
  pairFreshness,
  incrementalScope,
  isAccepted as isCompleteStoredRun,
  rankCandidates,
  summarizeCandidate,
  type CandidateSummary,
  type ListFreshness,
  type PairFreshness,
  type ScreeningStatus,
  type ScreeningVersions,
  type TabActivity,
} from '../core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type BatchId,
  type ConfigurationVersion,
  type DecisionEntry,
  type Hasher,
  type IsoUtc,
  type PairKey,
  type RecordId,
  type ScreeningRun,
  type ScreeningRunId,
  type SourceValue,
  type StoredCandidatePair,
} from '../core/types.ts';
import {
  getScreeningConfig,
  listDecisionEntries,
  listScreeningRuns,
  listStoredCases,
  type OperationMarker,
  type PnssfDatabase,
} from '../storage/index.ts';

/** One record of a listed pair, read from the stored case. */
export interface CandidateRecord {
  recordId: RecordId;
  /** null when no stored case with this Record_ID was found. */
  caseReference: SourceValue | null;
  /** null for a record stored without a Batch_ID ("Batch unknown", ADS-1.5). */
  batchId: BatchId | null;
  found: boolean;
}

/** One row of the Duplicate candidates list. */
export interface CandidateListEntry {
  pair: StoredCandidatePair;
  /** The Screening_Run that produced this result (the most recent run that compared it). */
  run: ScreeningRun;
  /** The lower and the higher Record_ID of the Pair_Key, in that order. */
  records: [CandidateRecord, CandidateRecord];
  /** Label of the stored band in the pair's stored configuration; null if unavailable. */
  bandLabel: string | null;
  /** Label of each applied Critical_Conflict_Rule cap band, by band id. */
  capLabels: Readonly<Record<string, string>>;
  /** The three largest positive contributions and every Conflict (rank.ts). */
  summary: CandidateSummary;
  /** Freshness of this pair's stored versions against the current ones (design 5.12). */
  freshness: PairFreshness;
  /** The Current_Disposition (latest Decision_Entry of the Pair_Key), or null. */
  currentDisposition: DecisionEntry | null;
}

export type ScreeningAttemptState =
  /** No screening attempt after the latest committed run (or no attempt at all). */
  | 'none'
  /** A screening attempt after the latest committed run failed or was cancelled. */
  | 'failed'
  /** A screening attempt after the latest committed run has not finished. */
  | 'unfinished';

export interface CandidateListData {
  storedCaseCount: number;
  /** Every committed Screening_Run, oldest first. */
  runs: ScreeningRun[];
  /** The most recently finished committed Screening_Run, or null. */
  latestRun: ScreeningRun | null;
  /** Listed pairs in the documented ranking order (ADS-7.2). */
  entries: CandidateListEntry[];
  /** Stored records not covered against every other record under the current versions. */
  unscreenedCount: number;
  /** True when shown pairs come from more than one version set or from earlier versions. */
  mixedOrEarlierVersions: boolean;
  /** The status derived from stored runs and markers (task 14.2; design 5.11). */
  status: ScreeningStatus;
  /** Freshness of the whole shown list (design 5.12). */
  listFreshness: ListFreshness;
  /** The Configuration_Version of the bundled configuration; null when it is unusable. */
  currentConfigurationVersion: ConfigurationVersion | null;
  /** The record limit of the bundled configuration; null when it is unusable. */
  recordLimit: number | null;
  /** Number of distinct Screening_Runs whose results are shown. */
  runsShown: number;
  latestAttempt: ScreeningAttemptState;
  /** True when "Run screening" is eligible: an incremental batch scope exists (design 5.11). */
  incrementalEligible: boolean;
}

export interface ListCandidatesOptions {
  /**
   * What this tab knows about screening activity (see TabActivity). Defaults to
   * 'idle-writer'. It only changes how a 'started' marker is read; nothing is written.
   */
  activity?: TabActivity;
}

export interface CandidateReader {
  listCandidates(options?: ListCandidatesOptions): Promise<CandidateListData>;
}

/** True when the run compared the pair of these two Record_IDs (see the module comment). */
export function runCompared(run: ScreeningRun, a: RecordId, b: RecordId): boolean {
  // A stored run whose counters do not match its scope proves no comparison (design 5.11).
  if (!isCompleteStoredRun(run)) return false;
  const screened = run.recordIdsScreened;
  if (!screened.includes(a) || !screened.includes(b)) return false;
  if (run.scopeKind === 'full') return true;
  const added = run.newRecordIds ?? [];
  return added.includes(a) || added.includes(b);
}

/**
 * For each Pair_Key, the stored result of the most recent run that compared the pair, kept
 * only when that run stored it as a listed candidate (Decision D8). `runs` are oldest first.
 */
export function selectCurrentPairs(
  allRuns: readonly ScreeningRun[],
  pairs: readonly StoredCandidatePair[],
): { pair: StoredCandidatePair; run: ScreeningRun }[] {
  // Only runs that pass the completeness check of coverage.ts take part; others are ignored.
  const runs = allRuns.filter(isCompleteStoredRun);
  const runIds = new Set<ScreeningRunId>(runs.map((r) => r.screeningRunId));
  const byRunAndKey = new Map<string, StoredCandidatePair>();
  const keys = new Map<PairKey, [RecordId, RecordId]>();
  for (const p of pairs) {
    if (!runIds.has(p.runId)) continue;
    byRunAndKey.set(`${p.runId}#${p.pairKey}`, p);
    keys.set(p.pairKey, [p.lowerId, p.higherId]);
  }
  const newestFirst = [...runs].reverse();
  const out: { pair: StoredCandidatePair; run: ScreeningRun }[] = [];
  for (const [pairKey, [lower, higher]] of keys) {
    const run = newestFirst.find((r) => runCompared(r, lower, higher));
    if (run === undefined) continue;
    const stored = byRunAndKey.get(`${run.screeningRunId}#${pairKey}`);
    if (stored?.kind === 'candidate' && stored.listed) out.push({ pair: stored, run });
  }
  return out;
}

/**
 * The state of screening attempts after the latest committed run (see the module comment).
 * Only markers of kind 'screening-run' are considered; markers are never changed here.
 */
export function latestAttemptState(
  markers: readonly OperationMarker[],
  latestRun: ScreeningRun | null,
): ScreeningAttemptState {
  const after = (time: IsoUtc | undefined): boolean =>
    time !== undefined && (latestRun === null || time > latestRun.finishedAt);
  const screening = markers.filter((m) => m.kind === 'screening-run');
  if (screening.some((m) => m.status === 'started' && after(m.startedAt))) return 'unfinished';
  if (
    screening.some(
      (m) => (m.status === 'failed' || m.status === 'cancelled') && after(m.endedAt ?? m.startedAt),
    )
  ) {
    return 'failed';
  }
  return 'none';
}

async function currentConfiguration(
  hasher: Hasher,
): Promise<{ version: ConfigurationVersion; recordLimit: number } | null> {
  try {
    const checked = validateConfig(BUNDLED_SCREENING_CONFIG);
    return checked.ok
      ? {
          version: await configurationVersion(checked.config, hasher),
          recordLimit: checked.config.recordLimit,
        }
      : null;
  } catch {
    return null;
  }
}

/** A Duplicate candidates reader over the Local_Store. */
export function createCandidateReader(deps: {
  openDatabase: () => Promise<PnssfDatabase>;
  hasher: Hasher;
}): CandidateReader {
  return Object.freeze({
    async listCandidates(options?: ListCandidatesOptions): Promise<CandidateListData> {
      const db = await deps.openDatabase();
      const storedRuns = await listScreeningRuns(db);
      // Runs that fail the completeness check never give pairs, a latest run, or provenance.
      const runs = storedRuns.filter(isCompleteStoredRun);
      const storedPairs = await db.getAll('candidatePairs');
      const cases = await listStoredCases(db);
      const decisions = await listDecisionEntries(db);
      const markers = await db.getAll('operations');
      const configuration = await currentConfiguration(deps.hasher);
      const current = configuration?.version ?? null;
      const currentVersions: ScreeningVersions | null =
        current === null
          ? null
          : {
              configurationVersion: current,
              screenerVersion: SCREENER_VERSION,
              normalizationVersion: NORMALIZATION_VERSION,
            };

      const caseById = new Map(cases.map((c) => [c.recordId, c]));
      const recordOf = (id: RecordId): CandidateRecord => {
        const c = caseById.get(id);
        return {
          recordId: id,
          caseReference: c?.caseReference ?? null,
          batchId: c?.batchId ?? null,
          found: c !== undefined,
        };
      };
      const entriesByKey = new Map<PairKey, DecisionEntry[]>();
      for (const e of decisions) {
        entriesByKey.set(e.pairKey, [...(entriesByKey.get(e.pairKey) ?? []), e]);
      }
      const bandLabels = new Map<string, Map<string, string>>();
      const labelsFor = async (version: ConfigurationVersion): Promise<Map<string, string>> => {
        let labels = bandLabels.get(version);
        if (labels === undefined) {
          const stored = await getScreeningConfig(db, version);
          labels = new Map((stored?.config.bands ?? []).map((b) => [b.id, b.label]));
          bandLabels.set(version, labels);
        }
        return labels;
      };

      const selected = selectCurrentPairs(runs, storedPairs);
      const byKey = new Map(selected.map((s) => [s.pair.pairKey, s]));
      const entries: CandidateListEntry[] = [];
      for (const ranked of rankCandidates(selected.map((s) => s.pair))) {
        const chosen = byKey.get(ranked.pairKey);
        if (chosen === undefined) continue;
        const { pair, run } = chosen;
        const labels = await labelsFor(pair.configurationVersion);
        const capLabels: Record<string, string> = {};
        for (const cap of pair.appliedCaps) {
          const label = labels.get(cap.capBand);
          if (label !== undefined) capLabels[cap.capBand] = label;
        }
        entries.push({
          pair,
          run,
          records: [recordOf(pair.lowerId), recordOf(pair.higherId)],
          bandLabel: labels.get(pair.band) ?? null,
          capLabels,
          summary: summarizeCandidate(pair),
          freshness: pairFreshness(pair, currentVersions),
          currentDisposition: currentDisposition(entriesByKey.get(pair.pairKey) ?? []) ?? null,
        });
      }

      // An unusable bundled configuration has no version, so no run counts as current.
      const status = deriveScreeningStatus({
        storedIds: cases.map((c) => c.recordId),
        runs: storedRuns,
        markers,
        current: currentVersions ?? {
          configurationVersion: 'cfg_unavailable',
          screenerVersion: SCREENER_VERSION,
          normalizationVersion: NORMALIZATION_VERSION,
        },
        activity: options?.activity ?? 'idle-writer',
      });
      const shownFreshness = listFreshness(
        entries.map((e) => e.pair),
        currentVersions,
      );
      const mixedOrEarlierVersions = shownFreshness !== 'none' && shownFreshness !== 'current';
      const latestRun = runs[runs.length - 1] ?? null;

      return {
        storedCaseCount: cases.length,
        runs,
        latestRun,
        entries,
        unscreenedCount: status.unscreenedCount,
        mixedOrEarlierVersions,
        status,
        listFreshness: shownFreshness,
        currentConfigurationVersion: current,
        recordLimit: configuration?.recordLimit ?? null,
        runsShown: new Set(entries.map((e) => e.run.screeningRunId)).size,
        latestAttempt: latestAttemptState(markers, latestRun),
        incrementalEligible:
          currentVersions !== null &&
          incrementalScope(cases.map((c) => c.recordId), runs, currentVersions) !== null,
      };
    },
  });
}
