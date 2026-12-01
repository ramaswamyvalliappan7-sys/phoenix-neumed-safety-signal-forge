// Item identities and the index of the existing Local_Store (task 22.1; design 9.2 step 9).
//
// An identity is the key of the IndexedDB store of the item. A Candidate_Pair uses the compound
// key (runId, pairKey), written as the JSON text of the two-element array, which cannot be
// confused with any other pair of values. The index holds the exact canonical JSON text of each
// complete stored item, so "identical content" is an exact comparison of every stored field.
// Pure. Errors carry fixed text only; no stored value is ever placed in an error.
import { canonicalJson } from '../canonical-json.ts';
import { BACKUP_ITEM_TYPES, type BackupStoreRows } from './format.ts';
import { BACKUP_IDENTIFIER_VALIDATORS, type BackupIdentifierKind } from './privacy.ts';
import type { ItemType, StoreName, StoreSnapshotIndex } from '../types.ts';

const IDENTITY: Readonly<
  Record<Exclude<ItemType, 'candidatePair'>, { field: string; kind: BackupIdentifierKind }>
> = Object.freeze({
  batch: { field: 'batchId', kind: 'batch-id' },
  case: { field: 'recordId', kind: 'record-id' },
  importReport: { field: 'reportId', kind: 'import-report-id' },
  validationRun: { field: 'validationRunId', kind: 'validation-run-id' },
  finding: { field: 'findingId', kind: 'finding-id' },
  screeningConfig: { field: 'configurationVersion', kind: 'configuration-version' },
  screeningRun: { field: 'screeningRunId', kind: 'screening-run-id' },
  reviewerComment: { field: 'commentId', kind: 'comment-id' },
  decisionEntry: { field: 'decisionEntryId', kind: 'decision-entry-id' },
});

/** The IndexedDB store that holds each item type (src/storage/schema.ts). */
export const STORE_OF_ITEM_TYPE: Readonly<Record<ItemType, StoreName>> = Object.freeze({
  batch: 'batches',
  case: 'cases',
  importReport: 'importReports',
  validationRun: 'validationRuns',
  finding: 'findings',
  screeningConfig: 'screeningConfigs',
  screeningRun: 'screeningRuns',
  candidatePair: 'candidatePairs',
  reviewerComment: 'reviewerComments',
  decisionEntry: 'decisionEntries',
});

const ROWS_OF_ITEM_TYPE: Readonly<Record<ItemType, keyof BackupStoreRows>> =
  STORE_OF_ITEM_TYPE as Readonly<Record<ItemType, keyof BackupStoreRows>>;

function own(item: Record<string, unknown>, name: string): unknown {
  return Object.hasOwn(item, name) ? item[name] : undefined;
}

/** Unambiguous compound identity of a Candidate_Pair: the JSON text of [runId, pairKey]. */
export function candidatePairIdentity(runId: string, pairKey: string): string {
  return JSON.stringify([runId, pairKey]);
}

/** The identity of an item, or null when it is not an object or lacks a text identifier. */
export function itemIdentity(type: ItemType, item: unknown): string | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
  const record = item as Record<string, unknown>;
  if (type === 'candidatePair') {
    const runId = own(record, 'runId');
    const pairKey = own(record, 'pairKey');
    return typeof runId === 'string' && typeof pairKey === 'string'
      ? candidatePairIdentity(runId, pairKey)
      : null;
  }
  const value = own(record, IDENTITY[type].field);
  return typeof value === 'string' ? value : null;
}

/** True when every identifier of the item matches its exact approved format. */
export function itemIdentityIsWellFormed(type: ItemType, item: unknown): boolean {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return false;
  const record = item as Record<string, unknown>;
  if (type === 'candidatePair') {
    return (
      BACKUP_IDENTIFIER_VALIDATORS['screening-run-id'](own(record, 'runId')) &&
      BACKUP_IDENTIFIER_VALIDATORS['pair-key'](own(record, 'pairKey'))
    );
  }
  const rule = IDENTITY[type];
  return BACKUP_IDENTIFIER_VALIDATORS[rule.kind](own(record, rule.field));
}

export const INDEX_ERROR_MALFORMED = 'A stored item has a missing or malformed identifier.';
export const INDEX_ERROR_DUPLICATE = 'Two stored items share one identity.';

/**
 * Builds the index of the existing Local_Store from one consistent snapshot. Throws an Error with
 * fixed text when an identifier is missing or malformed or two items of one type share an
 * identity. The first entry is never overwritten. The Store_Revision is kept as read (it may be
 * null); the planner refuses an unusable revision and never substitutes a default.
 */
export function buildStoreSnapshotIndex(
  rows: BackupStoreRows,
  storeRevision: number | null,
): StoreSnapshotIndex {
  const canonicalById = {} as Record<ItemType, Map<string, string>>;
  for (const type of BACKUP_ITEM_TYPES) {
    const map = new Map<string, string>();
    for (const item of rows[ROWS_OF_ITEM_TYPE[type]] as readonly unknown[]) {
      const id = itemIdentity(type, item);
      if (id === null || !itemIdentityIsWellFormed(type, item))
        throw new Error(INDEX_ERROR_MALFORMED);
      if (map.has(id)) throw new Error(INDEX_ERROR_DUPLICATE);
      map.set(id, canonicalJson(item));
    }
    canonicalById[type] = map;
  }
  return { canonicalById, storeRevision };
}
