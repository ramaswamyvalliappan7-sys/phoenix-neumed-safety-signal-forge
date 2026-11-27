// Source_Data repository: Import_Batches and stored Synthetic_Cases (task 8.1).
//
// Each case keeps its Source_Data exactly as screened, with its intake Normalized_Values
// in a separate field (INT-3.1, INT-3.5). Reads touch only the `batches` or `cases` store,
// so reading a case never reads findings, Candidate_Pairs, comments, or dispositions.
// Writes use IndexedDB add(), which refuses an existing key; there is no function that
// edits, replaces, merges, or deletes a batch or a case (ADS-20.11).
//
// The repository does not screen text. Privacy screening happens before a write, in the
// import service (task 9.1); storing a value here does not make it safe.
import type { BatchId, ImportBatch, IsoUtc, RecordId, StoredCase } from '../core/types.ts';
import type { PnssfDatabase, PnssfWriteTransaction } from './schema.ts';

/** Adds one Import_Batch inside the caller's read-write transaction. */
export async function addImportBatch(tx: PnssfWriteTransaction, batch: ImportBatch): Promise<void> {
  await tx.objectStore('batches').add(batch);
}

/** Adds one stored case inside the caller's read-write transaction. */
export async function addStoredCase(tx: PnssfWriteTransaction, record: StoredCase): Promise<void> {
  await tx.objectStore('cases').add(record);
}

export function getImportBatch(
  db: PnssfDatabase,
  batchId: BatchId,
): Promise<ImportBatch | undefined> {
  return db.get('batches', batchId);
}

/** Every Import_Batch, in ascending import time. */
export function listImportBatches(db: PnssfDatabase): Promise<ImportBatch[]> {
  return db.getAllFromIndex('batches', 'by_importedAt');
}

export function getStoredCase(
  db: PnssfDatabase,
  recordId: RecordId,
): Promise<StoredCase | undefined> {
  return db.get('cases', recordId);
}

/** Every stored case (including any without a Batch_ID), in Record_ID order. */
export function listStoredCases(db: PnssfDatabase): Promise<StoredCase[]> {
  return db.getAll('cases');
}

export function storedCasesByBatchId(db: PnssfDatabase, batchId: BatchId): Promise<StoredCase[]> {
  return db.getAllFromIndex('cases', 'by_batchId', batchId);
}

/**
 * Every stored case whose Case_Reference text equals `text` exactly. Several distinct
 * Record_IDs may share one Case_Reference; all are returned and none is merged.
 */
export function storedCasesByCaseReference(db: PnssfDatabase, text: string): Promise<StoredCase[]> {
  return db.getAllFromIndex('cases', 'by_caseReference', text);
}

/** Stored cases with an import time in the range, in ascending import time. */
export function storedCasesByImportedAt(
  db: PnssfDatabase,
  range?: IDBKeyRange | IsoUtc,
): Promise<StoredCase[]> {
  return db.getAllFromIndex('cases', 'by_importedAt', range);
}
