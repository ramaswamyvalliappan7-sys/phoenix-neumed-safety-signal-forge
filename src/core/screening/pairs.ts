// Pair enumeration and Pair_Relationship (task 6.6; design 5.7, 5.8, 5.10; ADS-2.1 to
// ADS-2.6).
//
// Pure and deterministic. Enumeration lists Record_ID pairs only: it reads no case
// content, so it cannot skip a pair because of a shared Case_Reference, differing
// patient details, products, events, or dates. There is no sampling, blocking, or
// pre-filtering (ADS-2.6), and no pair is grouped or chained with another (ADS-7.10).
// Records that share a Case_Reference are separate records (ADS-2.4).
//
// The record limit (ADS-2.7) is checked by the screening service before a run starts
// (design 5.8, 5.10), not here.
import type { ComparableRecord, PairRelationship, RecordId, ScreeningScope } from '../types.ts';

/** The lists of a scope, after checking that no Record_ID appears twice in it. */
function checkedLists(scope: ScreeningScope): { first: RecordId[]; second: RecordId[] } {
  const first = scope.kind === 'full' ? scope.ids : scope.newIds;
  const second = scope.kind === 'full' ? [] : scope.existingIds;
  const seen = new Set<RecordId>();
  for (const id of [...first, ...second]) {
    const value: unknown = id;
    if (typeof value !== 'string' || value.length === 0) {
      throw new RangeError('The screening scope contains an empty or non-text Record_ID.');
    }
    if (seen.has(id)) {
      throw new RangeError(`The screening scope lists the Record_ID ${id} more than once.`);
    }
    seen.add(id);
  }
  return { first, second };
}

/** The two Record_IDs in code-unit order (lower first), as in makePairKey. */
function ordered(a: RecordId, b: RecordId): [RecordId, RecordId] {
  return b < a ? [b, a] : [a, b];
}

function* pairsOf(first: RecordId[], second: RecordId[]): Generator<[RecordId, RecordId]> {
  for (let i = 0; i < first.length; i += 1) {
    const a = first[i] as RecordId;
    for (let j = i + 1; j < first.length; j += 1) yield ordered(a, first[j] as RecordId);
  }
  for (const a of first) {
    for (const b of second) yield ordered(a, b);
  }
}

/**
 * Every pair in scope exactly once (design 5.8): full scope, every unordered pair of
 * distinct records; batch scope, every pair within newIds, then every pair of one new
 * and one existing record. Each pair is [lower Record_ID, higher Record_ID] in code-unit
 * order, so it matches makePairKey. Pairs come in a fixed order: by position in the
 * first list (lower position, then higher position), then new-by-existing pairs by
 * position. The scope is checked when this function is called: a repeated Record_ID is
 * refused with a RangeError, because it would give a record paired with itself or a
 * pair counted twice. Pairs are produced lazily, so 124,750 pairs need no pair array.
 */
export function enumeratePairs(scope: ScreeningScope): Iterable<[RecordId, RecordId]> {
  const { first, second } = checkedLists(scope);
  const firstCopy = [...first];
  const secondCopy = [...second];
  return { [Symbol.iterator]: () => pairsOf(firstCopy, secondCopy) };
}

/**
 * Number of pairs in scope (design 5.10): n(n-1)/2 for a full scope of n records;
 * k(k-1)/2 + k*m for a batch scope of k new and m existing records. Refuses a repeated
 * Record_ID, as enumeratePairs does.
 */
export function expectedPairCount(scope: ScreeningScope): number {
  const { first, second } = checkedLists(scope);
  const k = first.length;
  return (k * (k - 1)) / 2 + k * second.length;
}

function hasBatch(r: ComparableRecord): boolean {
  const value: unknown = r.batchId;
  return typeof value === 'string' && value.length > 0;
}

/**
 * Pair_Relationship from Batch_ID provenance only (design Property 3; ADS-2.5):
 * Same_Batch when both Batch_IDs are present and equal, Cross_Import when both are
 * present and different, Batch_Unknown when at least one is absent (null, undefined, or
 * empty). No Batch_ID is inferred from import time, row number, Case_Reference, or case
 * content. The result does not depend on argument order, and neither record is changed.
 */
export function classifyRelationship(a: ComparableRecord, b: ComparableRecord): PairRelationship {
  if (!hasBatch(a) || !hasBatch(b)) return 'Batch_Unknown';
  return a.batchId === b.batchId ? 'Same_Batch' : 'Cross_Import';
}
