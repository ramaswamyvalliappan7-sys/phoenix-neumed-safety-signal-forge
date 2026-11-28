// Read-only access to the whole local Decision_History for the Decision history page (task
// 11.6; design 7, 12.4; ADS-11.1, ADS-11.5, ADS-11.6, ADS-11.8, ADS-11.9, ADS-15.23).
//
// The reader only reads. It never calls runWrite, never opens a read-write transaction, and
// never asks for writer access, so it works the same in a Writer_Tab and a Read_Only_Tab.
// Every stored Decision_Entry is returned exactly as stored, in the accepted chronological
// order (chronologicalEntries: recordedAt, then Decision_Entry_ID). Nothing is merged,
// dropped, or replaced: several entries of one Pair_Key stay separate entries. The
// Current_Disposition of each Pair_Key is the accepted currentDisposition of that Pair_Key's
// historyFor; it is never derived from a score, band, or Signal_Outcome. Entries are grouped
// only by Pair_Key, never by Case_Reference.
//
// For each entry the reader also checks, with the accepted ComparisonReader, whether the
// stored result the entry cites (its own Screening_Run_ID and Pair_Key) can still be opened
// in the Comparison_View, and whether both stored cases are present. No other run's result
// is substituted for the cited one.
import { chronologicalEntries, currentDisposition, historyFor } from '../core/decisions/index.ts';
import type {
  ConfigurationVersion,
  DecisionEntry,
  DecisionEntryId,
  PairKey,
  RecordId,
} from '../core/types.ts';
import {
  getScreeningConfig,
  getStoredCase,
  listDecisionEntries,
  type PnssfDatabase,
} from '../storage/index.ts';
import { createComparisonReader } from './comparison-reader.ts';

export interface DecisionHistoryItem {
  /** The stored Decision_Entry, unchanged. */
  entry: DecisionEntry;
  /** Position of this entry within its Pair_Key's history (1 = oldest), and that count. */
  pairPosition: number;
  pairTotal: number;
  /** True when this entry is the Current_Disposition of its Pair_Key. */
  isCurrent: boolean;
  /** The Decision_Entry_ID of the Current_Disposition of this entry's Pair_Key. */
  currentEntryId: DecisionEntryId;
  /** Whether the cited stored result (Screening_Run_ID, Pair_Key) can be opened. */
  evidenceStored: boolean;
  /** Whether each stored case (Record_IDs in the entry's order) is present. */
  casesStored: [boolean, boolean];
}

export interface DecisionHistoryData {
  /** Every Decision_Entry, oldest first (chronologicalEntries). */
  items: DecisionHistoryItem[];
  /** Number of distinct Pair_Keys with at least one Decision_Entry. */
  pairCount: number;
  /** Band labels by Configuration_Version and band id. */
  bandLabels: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface DecisionHistoryReader {
  listDecisionHistory(): Promise<DecisionHistoryData>;
}

/** A Decision history reader over the Local_Store. */
export function createDecisionHistoryReader(deps: {
  openDatabase: () => Promise<PnssfDatabase>;
}): DecisionHistoryReader {
  const comparisons = createComparisonReader(deps);
  return Object.freeze({
    async listDecisionHistory(): Promise<DecisionHistoryData> {
      const db = await deps.openDatabase();
      const all = chronologicalEntries(await listDecisionEntries(db));

      const byPair = new Map<PairKey, DecisionEntry[]>();
      for (const entry of all) {
        if (!byPair.has(entry.pairKey)) byPair.set(entry.pairKey, historyFor(entry.pairKey, all));
      }

      const evidence = new Map<string, Promise<boolean>>();
      const cases = new Map<RecordId, Promise<boolean>>();
      const evidenceOf = (entry: DecisionEntry): Promise<boolean> => {
        const key = `${entry.screeningRunId}#${entry.pairKey}`;
        let found = evidence.get(key);
        if (found === undefined) {
          found = comparisons
            .getComparison(entry.screeningRunId, entry.pairKey)
            .then((data) => data !== null);
          evidence.set(key, found);
        }
        return found;
      };
      const caseOf = (recordId: RecordId): Promise<boolean> => {
        let found = cases.get(recordId);
        if (found === undefined) {
          found = getStoredCase(db, recordId).then((stored) => stored !== undefined);
          cases.set(recordId, found);
        }
        return found;
      };

      const items: DecisionHistoryItem[] = [];
      for (const entry of all) {
        const history = byPair.get(entry.pairKey) ?? [entry];
        const current = currentDisposition(history) ?? entry;
        const [evidenceStored, caseA, caseB] = await Promise.all([
          evidenceOf(entry),
          caseOf(entry.recordIds[0]),
          caseOf(entry.recordIds[1]),
        ]);
        items.push({
          entry,
          pairPosition: history.indexOf(entry) + 1,
          pairTotal: history.length,
          isCurrent: current.decisionEntryId === entry.decisionEntryId,
          currentEntryId: current.decisionEntryId,
          evidenceStored,
          casesStored: [caseA, caseB],
        });
      }

      const versions = new Set<ConfigurationVersion>(all.map((e) => e.configurationVersion));
      const bandLabels: Record<string, Record<string, string>> = {};
      for (const version of versions) {
        const stored = await getScreeningConfig(db, version);
        bandLabels[version] = Object.fromEntries(
          (stored?.config.bands ?? []).map((band) => [band.id, band.label]),
        );
      }
      return { items, pairCount: byPair.size, bandLabels };
    },
  });
}
