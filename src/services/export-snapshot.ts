// One consistent, read-only snapshot of the Local_Store for an export (task 20.1; design 9.1;
// ADS-18.9, ADS-20.7).
//
// All stores an export needs, and the Store_Revision, are read through ONE `readonly` IndexedDB
// transaction, so they show the same committed state: a write that commits during the export is
// either wholly visible in every store or in none. The transaction is closed before this function
// returns; privacy screening, serialization, and the download all work on the returned copy.
//
// The snapshot never calls runWrite, never asks for the writer lock, never writes an operation
// marker, and never changes the Store_Revision, so it works in a Read_Only_Tab. Stored items are
// returned unchanged; the export projection decides which fields leave the store.
import type {
  DecisionEntry,
  Finding,
  ImportBatch,
  ImportReport,
  ReviewerComment,
  ScreeningRun,
  StoredCandidatePair,
  StoredCase,
  StoredScreeningConfig,
  ValidationRun,
} from '../core/types.ts';
import type { PnssfDatabase, PnssfStoreName } from '../storage/schema.ts';

export interface ExportStoreRows {
  batches: ImportBatch[];
  importReports: ImportReport[];
  cases: StoredCase[];
  validationRuns: ValidationRun[];
  findings: Finding[];
  screeningRuns: ScreeningRun[];
  candidatePairs: StoredCandidatePair[];
  screeningConfigs: StoredScreeningConfig[];
  decisionEntries: DecisionEntry[];
  reviewerComments: ReviewerComment[];
}

export type ExportStoreName = keyof ExportStoreRows;

export interface ExportSnapshot<K extends ExportStoreName> {
  /** The Store_Revision seen by the same transaction; null when the meta record is missing. */
  storeRevision: number | null;
  stores: Pick<ExportStoreRows, K>;
}

/** Reads the named stores and the Store_Revision in one read-only transaction. */
export async function readExportSnapshot<K extends ExportStoreName>(
  db: PnssfDatabase,
  names: readonly K[],
): Promise<ExportSnapshot<K>> {
  const unique = [...new Set(names)];
  const tx = db.transaction(['meta', ...unique] as PnssfStoreName[], 'readonly');
  // Every request is issued before the first await, so the transaction stays active and no
  // non-database work runs while it is open.
  const revisionRequest = tx.objectStore('meta').get('storeRevision');
  const requests = unique.map((name) => tx.objectStore(name as 'cases').getAll());
  const [revisionRecord, ...results] = await Promise.all([revisionRequest, ...requests]);
  await tx.done;
  const stores = Object.fromEntries(unique.map((name, index) => [name, results[index]]));
  return {
    storeRevision: typeof revisionRecord?.value === 'number' ? revisionRecord.value : null,
    stores: stores as unknown as Pick<ExportStoreRows, K>,
  };
}
