// Review_Disposition repository: the local demonstration Decision_History (task 8.1).
//
// The only write is appendDecision, which uses IndexedDB add(): an existing
// Decision_Entry_ID is refused, never replaced. There is no function that edits,
// deletes, or merges a Decision_Entry; a new judgment is always a new entry
// (design 7; ADS-11.2, ADS-11.3). Reads touch only the `decisionEntries` store and
// never change a stored Candidate_Pair (ADS-12.2).
import type { DecisionEntry, DecisionEntryId, PairKey } from '../core/types.ts';
import type { PnssfDatabase, PnssfWriteTransaction } from './schema.ts';

/** Appends one Decision_Entry inside the caller's read-write transaction. */
export async function appendDecision(
  tx: PnssfWriteTransaction,
  entry: DecisionEntry,
): Promise<void> {
  await tx.objectStore('decisionEntries').add(entry);
}

export function getDecisionEntry(
  db: PnssfDatabase,
  decisionEntryId: DecisionEntryId,
): Promise<DecisionEntry | undefined> {
  return db.get('decisionEntries', decisionEntryId);
}

/** Every Decision_Entry of exactly one Pair_Key (entries are located only by Pair_Key, ADS-11.8). */
export function decisionEntriesByPairKey(
  db: PnssfDatabase,
  pairKey: PairKey,
): Promise<DecisionEntry[]> {
  return db.getAllFromIndex('decisionEntries', 'by_pairKey', pairKey);
}

/** Every Decision_Entry, in ascending recorded time. */
export function listDecisionEntries(db: PnssfDatabase): Promise<DecisionEntry[]> {
  return db.getAllFromIndex('decisionEntries', 'by_recordedAt');
}
