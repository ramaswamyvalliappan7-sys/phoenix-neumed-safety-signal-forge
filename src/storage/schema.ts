// IndexedDB schema of the Local_Store (design, "Data Models"; task 8.1).
//
// Database `pnssf`, schema version 1. Every store is created in version 1, including
// the empty future-use stores `aiSuggestions` and `humanDecisions` (ADS-13.1, ADS-13.6,
// INT-3.9). Approved interpretations (scientific lead, task 8.1):
// - Q1: `candidatePairs` uses the key path ['runId', 'pairKey'] because a stored
//   Candidate_Pair names its Screening_Run_ID `runId` (design 5.7). The Data Models
//   table writes this key as [screeningRunId, pairKey].
// - Q2: `by_caseReference` indexes `caseReference.text`; the SourceValue is kept whole.
// - Q3: the reserved stores index `subject`; their record shape is future work.
import type { DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb';
import type {
  BatchId,
  CommentId,
  ConfigurationVersion,
  DecisionEntry,
  DecisionEntryId,
  Finding,
  ImportBatch,
  ImportReport,
  IsoUtc,
  PairKey,
  RecordId,
  ReviewerComment,
  ScreeningRun,
  ScreeningRunId,
  StoredCandidatePair,
  StoredCase,
  StoredScreeningConfig,
  ValidationRun,
  ValidationRunId,
} from '../core/types.ts';
import type { MetaRecord, OperationMarker, OperationStatus } from './records.ts';

export const PNSSF_DB_NAME = 'pnssf';
export const PNSSF_SCHEMA_VERSION = 1;

export interface PnssfSchema extends DBSchema {
  meta: { key: MetaRecord['key']; value: MetaRecord };
  operations: { key: string; value: OperationMarker; indexes: { by_status: OperationStatus } };
  batches: { key: BatchId; value: ImportBatch; indexes: { by_importedAt: IsoUtc } };
  cases: {
    key: RecordId;
    value: StoredCase;
    indexes: { by_batchId: BatchId; by_caseReference: string; by_importedAt: IsoUtc };
  };
  importReports: { key: string; value: ImportReport; indexes: { by_createdAt: IsoUtc } };
  validationRuns: { key: ValidationRunId; value: ValidationRun; indexes: { by_createdAt: IsoUtc } };
  findings: {
    key: string;
    value: Finding;
    indexes: { by_recordId: RecordId; by_validationRunId: ValidationRunId; by_ruleId: string };
  };
  reviewerComments: { key: CommentId; value: ReviewerComment; indexes: { by_recordId: RecordId } };
  // Q7: a Screening_Configuration is stored in an envelope next to its Configuration_Version.
  screeningConfigs: { key: ConfigurationVersion; value: StoredScreeningConfig };
  screeningRuns: { key: ScreeningRunId; value: ScreeningRun; indexes: { by_finishedAt: IsoUtc } };
  candidatePairs: {
    key: [ScreeningRunId, PairKey];
    value: StoredCandidatePair;
    indexes: { by_pairKey: PairKey; by_runId: ScreeningRunId };
  };
  decisionEntries: {
    key: DecisionEntryId;
    value: DecisionEntry;
    indexes: { by_pairKey: PairKey; by_recordedAt: IsoUtc };
  };
  aiSuggestions: { key: string; value: unknown; indexes: { by_subject: string } };
  humanDecisions: { key: string; value: unknown; indexes: { by_subject: string } };
}

export type PnssfDatabase = IDBPDatabase<PnssfSchema>;
export type PnssfStoreName = StoreNames<PnssfSchema>;

/**
 * A read-write transaction opened by the caller. The add functions of the repositories
 * only take part in such a transaction; they never open one themselves. In the
 * application, only runWrite (task 8.2) opens it, so that every data item, the
 * Store_Revision check and increment, and the marker finalisation commit together.
 * The repositories alone do not provide that atomic multi-store guarantee.
 */
export type PnssfWriteTransaction = IDBPTransaction<PnssfSchema, PnssfStoreName[], 'readwrite'>;
