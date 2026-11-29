// Read-only access to stored Import_Batches for the Batches page (task 13.2; design 3
// "Batch provenance", 12.4; ADS-1.2, ADS-1.3, ADS-1.5, ADS-1.6).
//
// The reader only reads. It never calls runWrite, never opens a read-write transaction, and
// never asks for writer access, so it works the same in a Writer_Tab and a Read_Only_Tab.
//
// What is shown for each Import_Batch is what is stored: the Batch_ID, the import timestamp,
// and the Case_File name exactly as stored after privacy screening ("[REDACTED]" for a
// flagged name; the original name is never kept, so it cannot be shown). Batches are never
// merged, also when they share a file name. The stored case count is counted from the stored
// records: the number of distinct Record_IDs whose batchId is the Batch_ID. The count that
// the Import_Batch recorded at import is returned beside it, so that a difference is shown
// rather than hidden. Records without a Batch_ID ("Batch unknown") and records whose
// Batch_ID names no stored Import_Batch are counted separately and never attributed to a
// batch.
//
// Order: import timestamp ascending (missing last), then Batch_ID in code-unit order.
import type { BatchId, ImportBatch, IsoUtc, RecordId } from '../core/types.ts';
import { listImportBatches, listStoredCases, type PnssfDatabase } from '../storage/index.ts';

/** One row of the Batches page. */
export interface BatchListEntry {
  batchId: BatchId;
  /** The screened file name as stored; null when no file name text is stored. */
  fileName: string | null;
  /** null when no import timestamp text is stored. */
  importedAt: IsoUtc | null;
  /** Distinct stored Record_IDs whose batchId is this Batch_ID. */
  storedCaseCount: number;
  /** The count recorded on the Import_Batch at import; null when not stored as a number. */
  recordedCaseCount: number | null;
}

export interface BatchListing {
  batches: BatchListEntry[];
  /** Every stored record, counted once by Record_ID. */
  totalCases: number;
  /** Stored records without a Batch_ID ("Batch unknown", ADS-1.5). */
  casesWithoutBatch: number;
  /** Stored records whose Batch_ID names no stored Import_Batch. */
  casesWithUnlistedBatch: number;
}

export interface BatchReader {
  listBatches(): Promise<BatchListing>;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

export function compareBatchEntries(a: BatchListEntry, b: BatchListEntry): number {
  if (a.importedAt !== b.importedAt) {
    if (a.importedAt === null) return 1;
    if (b.importedAt === null) return -1;
    return compareText(a.importedAt, b.importedAt);
  }
  return compareText(a.batchId, b.batchId);
}

/** Builds the listing from stored batches and cases; pure, for the reader and tests. */
export function buildBatchListing(
  batches: readonly ImportBatch[],
  cases: readonly { recordId: RecordId; batchId?: BatchId | null }[],
): BatchListing {
  const recordsByBatch = new Map<string, Set<RecordId>>();
  const allRecords = new Set<RecordId>();
  const withoutBatch = new Set<RecordId>();
  for (const record of cases) {
    allRecords.add(record.recordId);
    const batchId = record.batchId ?? null;
    if (batchId === null) {
      withoutBatch.add(record.recordId);
      continue;
    }
    let set = recordsByBatch.get(batchId);
    if (set === undefined) {
      set = new Set();
      recordsByBatch.set(batchId, set);
    }
    set.add(record.recordId);
  }
  const listed = new Set<string>();
  const entries = batches.map((batch): BatchListEntry => {
    listed.add(batch.batchId);
    const recorded: unknown = batch.storedCaseCount;
    return {
      batchId: batch.batchId,
      fileName: textOrNull(batch.fileName),
      importedAt: textOrNull(batch.importedAt),
      storedCaseCount: recordsByBatch.get(batch.batchId)?.size ?? 0,
      recordedCaseCount:
        typeof recorded === 'number' && Number.isSafeInteger(recorded) ? recorded : null,
    };
  });
  let unlisted = 0;
  for (const [batchId, set] of recordsByBatch) if (!listed.has(batchId)) unlisted += set.size;
  return {
    batches: entries.sort(compareBatchEntries),
    totalCases: allRecords.size,
    casesWithoutBatch: withoutBatch.size,
    casesWithUnlistedBatch: unlisted,
  };
}

/** A Batches page reader over the Local_Store. */
export function createBatchReader(deps: {
  openDatabase: () => Promise<PnssfDatabase>;
}): BatchReader {
  return Object.freeze({
    async listBatches(): Promise<BatchListing> {
      const db = await deps.openDatabase();
      // Batches first, then cases: a batch and its cases are committed in one transaction,
      // so every batch read here has all its cases in the later read.
      const batches = await listImportBatches(db);
      const cases = await listStoredCases(db);
      return buildBatchListing(batches, cases);
    },
  });
}
