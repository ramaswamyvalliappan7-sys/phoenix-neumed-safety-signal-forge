// Shared types for the pure deterministic core (design, sections 1 and 1a).
//
// Core functions never read the clock, generate random identifiers, or compute
// hashes through browser APIs. They receive identifiers, timestamps, and hashes
// through the injected IdGenerator, Clock, and Hasher interfaces declared here
// (design, Layers; INT-3.11, ADS-1.2).

// ---------------------------------------------------------------------------
// Section 1. Identifiers and injected services
// ---------------------------------------------------------------------------

export type RecordId = `rec_${string}`; // rec_<UUID v4>
export type BatchId = `bat_${string}`; // bat_<UUID v4>
export type ScreeningRunId = `run_${string}`;
export type ValidationRunId = `val_${string}`;
export type DecisionEntryId = `dec_${string}`;
export type CommentId = `com_${string}`;
export type ConfigurationVersion = `cfg_${string}`; // cfg_<first 16 hex chars of SHA-256 of canonical config JSON>
export type PairKey = `${RecordId}|${RecordId}`; // lower Record_ID first (code-unit order)
export type IsoUtc = string; // e.g. 2026-11-02T14:05:09.123Z

export interface IdGenerator {
  next<P extends string>(prefix: P): `${P}_${string}`;
}
export interface Clock {
  nowUtc(): IsoUtc;
}
export interface Hasher {
  sha256Hex(text: string): Promise<string>;
}

// ---------------------------------------------------------------------------
// Section 1a. Shared supporting types
//
// Only the supporting types whose shapes do not depend on types from later
// design sections are declared here. Types that refer to StoredCase, Finding,
// Severity, PrivacyMatch, SignalId, AbsentReason, CandidatePair, Disposition,
// DecisionEntry, ScreeningConfig, ImportBatch, ImportReport, ValidationRun,
// ReviewerComment, ScreeningRun, StoredCandidatePair, or WriterCoordinator
// (CaseDraft, MapRowResult, FindingDraft, ValidationConfig, SignalInput,
// RetentionReason, CandidateFilter, CandidatePairSnapshot, DispositionForm,
// WriteResult, BackupFile) are added by the tasks that implement those sections.
// ---------------------------------------------------------------------------

export type IsoDate = string; // YYYY-MM-DD, used for the Reference_Date
export type BandId = string; // id of a configured Similarity_Band
export type SeverityConfigurationId = `sev_${string}`; // sev_<first 16 hex chars of SHA-256 of canonical Severity_Configuration JSON>
export type PairRelationship = 'Same_Batch' | 'Cross_Import' | 'Batch_Unknown';

// Versions of the deterministic code, recorded on every Screening_Run,
// Candidate_Pair, and Decision_Entry (design 5.12).
export const SCREENER_VERSION: string = 'screener-1';
export const NORMALIZATION_VERSION: string = 'norm-1';

// Intake (design 3)
export type StructuralReason =
  | 'unreadable'
  | 'not-csv'
  | 'too-large'
  | 'too-many-rows'
  | 'invalid-utf8'
  | 'missing-required-header'
  | 'unrecognised-header'
  | 'duplicated-header';
export interface IntakeLimits {
  maxBytes: number;
  maxRows: number;
  maxRepeatingItems: number;
}
export interface RawRow {
  rowNumber: number;
  values: Record<string, string>;
}
export interface RowError {
  rowNumber: number;
  reason: string;
}

// Screening inputs (design 5)
export interface NormalizedDate {
  precision: 'year' | 'month' | 'day';
  earliest: number;
  latest: number;
  text: string;
}

// Writes (design 8)
export type WriteKind =
  | 'import'
  | 'import-report'
  | 'validation-run'
  | 'screening-run'
  | 'review-disposition'
  | 'reviewer-comment'
  | 'backup-restore';
export type StoreName =
  | 'meta'
  | 'operations'
  | 'batches'
  | 'cases'
  | 'importReports'
  | 'validationRuns'
  | 'findings'
  | 'reviewerComments'
  | 'screeningConfigs'
  | 'screeningRuns'
  | 'candidatePairs'
  | 'decisionEntries'
  | 'aiSuggestions'
  | 'humanDecisions';
export interface PreparedWrite<T> {
  kind: WriteKind;
  adds: { store: StoreName; items: unknown[] }[];
  result: T;
}

// Backup and restore (design 9)
export type ItemType =
  | 'batch'
  | 'case'
  | 'importReport'
  | 'validationRun'
  | 'finding'
  | 'reviewerComment'
  | 'screeningConfig'
  | 'screeningRun'
  | 'candidatePair'
  | 'decisionEntry';
export interface StoreSnapshotIndex {
  contentHashById: Record<ItemType, Map<string, string>>;
  storeRevision: number;
}
export interface RestorePlan {
  startRevision: number;
  adds: { store: StoreName; items: unknown[] }[];
}
