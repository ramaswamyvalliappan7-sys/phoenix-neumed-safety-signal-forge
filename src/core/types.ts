// Shared types for the pure deterministic core (design, sections 1 and 1a).
//
// Core functions never read the clock, generate random identifiers, or compute
// hashes through browser APIs. They receive identifiers, timestamps, and hashes
// through the injected IdGenerator, Clock, and Hasher interfaces declared here
// (design, Layers; INT-3.11, ADS-1.2).

import type { PrivacyMatch } from './privacy/screen.ts';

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
// Severity, PrivacyMatch, AbsentReason, CandidatePair, Disposition,
// DecisionEntry, ImportBatch, ImportReport, ValidationRun,
// ReviewerComment, ScreeningRun, StoredCandidatePair, or WriterCoordinator
// (ValidationConfig, SignalInput,
// RetentionReason (added by task 6.4), CandidatePair (added by task 6.5), CandidateFilter,
// CandidatePairSnapshot and DispositionForm (added by task 7.1),
// WriteContext and WriteResult (added by task 8.2, after PreparedWrite), BackupFile) are
// added by the tasks that implement those sections.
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
// CaseDraft, MapRowResult, and FindingDraft are declared below with the data
// models they refer to (task 3.2).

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

// Comparison signals (design 5.1 and 5.7; task 5.1)
export type SignalId =
  | 'caseReference'
  | 'ageGroup'
  | 'sex'
  | 'suspectProducts'
  | 'eventTerms'
  | 'onsetDate'
  | 'otherDates'
  | 'reporterContext'
  | 'narrative';
// Signal_Outcomes (design 5.3 and 5.7; task 6.1)
export type SignalOutcome =
  | 'Exact_Match'
  | 'Approximate_Match'
  | 'Conflict'
  | 'No_Match'
  | 'Missing'
  | 'Unknown_Stated'
  | 'Not_Comparable';

// Comparable records (design 1a and 5.7; task 6.2). Built in memory by
// toComparable from Source_Data; never stored in place of Source_Data or intake
// Normalized_Values (ADS-4.2).
export type AbsentReason = 'blank' | 'stated-unknown' | 'redacted' | 'not-comparable';
/**
 * One source field (or one list position) used by a signal, with its own state.
 * Added during task 6.2 so that every absent or non-comparable part of a list or
 * composite signal keeps its own reason (blank, stated as unknown, redacted, not
 * comparable) for the Comparison_View, even when the rest of the signal is usable.
 */
export interface SourceFieldInput {
  field: string; // documented column name, for example "suspect_2_name"
  sourceText: string; // Source_Data text exactly as stored ("[REDACTED]" when redacted)
  comparisonValue: string; // "" whenever `absent` is set
  absent: AbsentReason | null;
  date?: NormalizedDate; // date fields that could be read
}
/** How the patient age group was derived (ADS-3.5); shown in the Comparison_View. */
export interface AgeDerivation {
  unit: 'years' | 'months' | 'weeks' | 'days';
  conversion: string; // for example "weeks ÷ 52.1775" (design 5.2)
  ageYears: number; // for display only; the group is chosen with exact arithmetic
  groupId: string;
  groupLabel: string;
}
export interface SignalInput {
  sourceText: string[]; // one entry per item; single-value signals have one entry
  comparisonValue: string[]; // after Comparison_Normalization, same order as sourceText
  absent: AbsentReason | null; // set when the whole signal is blank, unknown, redacted, or not parseable
  dates?: NormalizedDate[]; // date signals only
  ageGroupIndex?: number | null; // ageGroup only
  sourceFields: SourceFieldInput[]; // every source field or list position used, in column order
  age?: AgeDerivation; // ageGroup only, when a group was derived
}
export interface ComparableRecord {
  recordId: RecordId;
  caseReference: string;
  batchId: BatchId | null;
  signals: Record<SignalId, SignalInput>;
}
// Signal results (design 5.7; task 6.3). Rule output of comparePair. A result says
// only how two Comparison_Values compare under the configured, unvalidated rules;
// it is not a finding that two records describe the same case or the same patient.
/** One list item and its counterpart, if any (design 5.3, list pairing; ADS-3.8). */
export interface ItemPairing {
  a?: string; // Comparison_Value of the item of the record with the lower Record_ID
  b?: string; // Comparison_Value of the item of the record with the higher Record_ID
  outcome: 'exact' | 'approximate' | 'no-counterpart';
  similarity?: number; // Levenshtein similarity; 1 for exact pairings
  // Added during task 6.3 for item-level provenance in the Comparison_View:
  fieldA?: string; // column of the item, for example "suspect_2_name"
  fieldB?: string;
  sourceA?: string; // Source_Data text of the item
  sourceB?: string;
}
/**
 * Item counts of a list signal (suspectProducts, eventTerms) or of the onset-date
 * positions. Added during task 6.3. "Excluded" positions are stated but unusable
 * (stated as unknown, redacted, or not readable); blank positions are ignored
 * (design 5.3). Excluded positions are left out of the list-credit denominator
 * (scientific-lead interpretation, task 6.3), which does not make the evidence
 * complete: they stay visible in sourceFieldsA and sourceFieldsB with their reasons.
 */
export interface ItemCounts {
  usableA: number;
  usableB: number;
  excludedA: number;
  excludedB: number;
  exact: number;
  approximate: number;
  unmatchedA: number;
  unmatchedB: number;
}
export interface SignalResult {
  signal: SignalId;
  outcome: SignalOutcome;
  credit: number; // 0 to 1; 0 for Conflict, No_Match, and every absent outcome
  absentReason?: AbsentReason;
  method:
    | 'exact'
    | 'levenshtein'
    | 'jaccard'
    | 'date-tolerance'
    | 'age-group'
    | 'controlled-value'
    | 'composite';
  sourceA: string; // record with the lower Record_ID (inputs are ordered first)
  sourceB: string;
  comparisonA: string;
  comparisonB: string;
  items?: ItemPairing[];
  subResults?: SignalResult[];
  // Added during task 6.3:
  field?: string; // sub-attribute column of a composite sub-result, for example "receipt_date"
  similarity?: number; // narrative Jaccard overlap, when both narratives are stated
  sourceFieldsA: SourceFieldInput[]; // every source field or position used, with its state
  sourceFieldsB: SourceFieldInput[];
  itemCounts?: ItemCounts; // suspectProducts, eventTerms, onsetDate
  // Lists and onsetDate: a stated position was excluded on either side. Composites: a
  // sub-attribute was left out (blank, unknown, redacted, unreadable, or not resolvable).
  incompleteEvidence?: boolean;
}
// Scores (design 5.4 and 5.7; task 6.4). Rule output of scoreOutcomes: heuristic
// demonstration scores from unvalidated weights and penalties. A score is not a
// probability that two records describe the same case or patient, and a score of 100
// does not show that the underlying case information is identical or complete.
export interface ScoreBreakdown {
  contributionsTenths: Record<SignalId, number>; // Field_Contributions, integer tenths of a point
  similarityTenths: number; // Similarity_Score, integer tenths, 0 to 1000
  prePenaltyTenths: number; // Pre_Penalty_Score, integer tenths, 0 to 1000
  // Evidence_Coverage (design 5.4): sum of the weights of signals whose outcome is
  // Exact_Match, Approximate_Match, Conflict, or No_Match. It counts compared signals
  // only; it does not measure how complete the underlying source fields are (a list or
  // composite signal can be compared while some of its items are unavailable, see
  // SignalResult.incompleteEvidence).
  coverage: number;
  // Added during task 6.4: Limited_Information_Flag (design 5.4; ADS-5.11),
  // coverage < minEvidenceCoverage.
  limitedInformation: boolean;
}
// Retention_Reason of a pair listed under Conflict_Retention (design 1a and 5.4; task 6.4).
export interface RetentionReason {
  prePenaltyTenths: number;
  reportingThreshold: number;
  similarityTenths: number;
  conflicts: { signal: SignalId; penaltyPoints: number }[];
  text: string; // fixed-template sentence, design 5.4
}
// Compact pair result (design 5.7 and 5.10; task 6.7). Returned by scorePairFast for
// every pair of a run: codes and integers only, no display text, no Source_Data, and no
// Comparison_Value. Rule output, with the same outcomes and scores as the detailed path
// (comparePair, scoreOutcomes); full detail is built only for kept pairs.
export interface CompactPairResult {
  lowerIndex: number; // smaller of the two positions in the run's record array (not a Record_ID order)
  higherIndex: number; // larger of the two positions
  outcomes: Uint8Array; // nine outcome codes (SIGNAL_OUTCOME_CODES), in SIGNAL_IDS order
  creditsThousandths: Uint16Array; // nine values Math.round(credit x 1000), 0 to 1000, in SIGNAL_IDS order; for display and storage only, never used to compute scores
  similarityTenths: number; // Similarity_Score, integer tenths, 0 to 1000
  prePenaltyTenths: number; // Pre_Penalty_Score, integer tenths, 0 to 1000
  coverage: number; // Evidence_Coverage, 0 to 100 points
  sharedReference: boolean; // caseReference outcome is Exact_Match
}
// Screening_Configuration (design 6; task 5.1). Every value in a configuration is
// an unvalidated demonstration default for scientific-lead review (design 5.5 and 14).
export interface CriticalConflictRule {
  signal: 'sex' | 'ageGroup' | 'onsetDate';
  capBand: BandId;
}

export interface ScreeningConfig {
  schemaVersion: 1;
  label: string; // e.g. "Demonstration defaults 1 (unvalidated)"
  signals: Record<
    SignalId,
    {
      weight: number;
      approximateCredit?: number;
      approximateThreshold?: number;
      conflictPenalty?: number;
      toleranceDays?: number;
      conflictDays?: number | null;
    }
  >;
  adjacentAgeGroups: 'approximate' | 'no_match';
  ageGroups: { id: string; label: string; minYears: number; maxYearsExclusive: number | null }[];
  narrativeThreshold: number;
  bands: { id: BandId; label: string; minScore: number }[];
  reportingThreshold: number;
  criticalConflictRules: CriticalConflictRule[];
  minEvidenceCoverage: number;
  recordLimit: number;
}

// Screening scope (design 5.8; task 6.6; ADS-2.1, ADS-2.2). Batch scope: every pair
// within newIds and every pair of one new and one existing record. Full scope: every
// unordered pair of distinct records. Record_IDs must be distinct within and across
// the lists; enumeratePairs and expectedPairCount refuse a repeated Record_ID.
export type ScreeningScope =
  | { kind: 'batch'; newIds: RecordId[]; existingIds: RecordId[] }
  | { kind: 'full'; ids: RecordId[] };
// Candidate pairs and Pair_Explanations (design 5.7 and 5.9; task 6.5). Declared here so
// that explainPair can take Omit<CandidatePair, 'explanation'> as documented; building
// candidate pairs for a Screening_Run belongs to later tasks. A Candidate_Pair is rule
// output: it is not a finding that two records describe the same case or patient.
export interface CandidatePair {
  runId: ScreeningRunId;
  pairKey: PairKey;
  lowerId: RecordId;
  higherId: RecordId;
  relationship: PairRelationship;
  signals: SignalResult[];
  score: ScoreBreakdown;
  band: BandId;
  uncappedBand: BandId;
  appliedCaps: CriticalConflictRule[];
  limitedInformation: boolean;
  listed: boolean;
  conflictRetention: boolean;
  sharedReference: boolean;
  retentionReason?: RetentionReason;
  explanation: PairExplanation;
  configurationVersion: ConfigurationVersion;
  screenerVersion: string;
  normalizationVersion: string;
  runFinishedAt: IsoUtc; // copied from the Screening_Run for freshness display (design 5.12)
}
/** One line of a Pair_Explanation: one signal, its outcome, its Field_Contribution in points. */
export interface ExplanationLine {
  signal: SignalId;
  outcome: SignalOutcome;
  points: number; // Field_Contribution in points (tenths / 10); never -0
  text: string; // fixed-template sentence; contains no Source_Data
}
export interface PairExplanation {
  label: 'Rule output';
  supporting: ExplanationLine[]; // Exact_Match, Approximate_Match
  conflicting: { conflicts: ExplanationLine[]; differences: ExplanationLine[] }; // Conflict | No_Match
  notCompared: ExplanationLine[]; // Missing, Unknown_Stated, Not_Comparable
  notes: string[]; // fixed caveats (shared reference, missing information, heuristic score)
  retention?: RetentionReason;
  caps: CriticalConflictRule[];
}
/**
 * The evidence of one Candidate_Pair from one Screening_Run that a Review_Disposition is
 * compared with (design 1a, 5.12, and 7; task 7.1). Rule output, copied unchanged from the
 * stored Candidate_Pair or decision snapshot.
 */
export type CandidatePairSnapshot = Pick<
  CandidatePair,
  | 'runId'
  | 'pairKey'
  | 'score'
  | 'band'
  | 'signals'
  | 'configurationVersion'
  | 'screenerVersion'
  | 'normalizationVersion'
  | 'listed'
>;
// Human review dispositions and decision history (design 7; task 7.1). A Review_Disposition
// is a human screening judgment about one Candidate_Pair, recorded by a person. It is not a
// final medical assessment and not an AI suggestion, it is never derived from the score,
// band, or Signal_Outcomes, and recording it never changes either record or the rule output
// (ADS-10, ADS-12).
export type Disposition = 'Potential duplicate' | 'Not a duplicate' | 'Insufficient information';
/** The review form as entered; text is checked as given and never trimmed or changed. */
export interface DispositionForm {
  disposition: Disposition | null;
  reviewerIdentity: string;
  rationale: string;
}
/**
 * One entry of the local, demonstration Decision_History (design 7; ADS-11.1). Entries are
 * located only by Pair_Key (ADS-11.8). The evidence fields record what the reviewer saw
 * (design 5.12; Conflicts C9).
 */
export interface DecisionEntry {
  decisionEntryId: DecisionEntryId;
  pairKey: PairKey;
  recordIds: [RecordId, RecordId];
  caseReferences: [string, string];
  disposition: Disposition;
  rationale: string; // screened text (privacy screening happens at the save boundary, task 9.3)
  reviewerIdentity: string; // screened Fictional_Reviewer_Identity
  recordedAt: IsoUtc;
  screeningRunId: ScreeningRunId;
  similarityTenths: number;
  band: BandId;
  configurationVersion: ConfigurationVersion;
  signalOutcomes: Record<SignalId, SignalOutcome>;
  screenerVersion: string;
  normalizationVersion: string;
}
// Writes (design 8)
export type WriteKind =
  | 'import'
  | 'import-report'
  | 'validation-run'
  | 'screening-run'
  | 'review-disposition'
  | 'reviewer-comment'
  | 'backup-restore'
  | 'backup-replace';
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
/** Values captured by runWrite's first transaction (T1) and given to `prepare` (design 8.2). */
export interface WriteContext {
  startRevision: number;
  operationId: string;
}
/** Role of this Browser_Tab (design 8.1). */
export type TabRole = 'writer' | 'read-only';
/** Why a tab is a Read_Only_Tab (design 8.1, WriterCoordinator.readOnlyReason, non-null). */
export type ReadOnlyReason =
  | 'no-web-locks'
  | 'lock-held-elsewhere'
  | 'lock-request-failed'
  | 'no-indexeddb'
  | 'newer-version-opened';
/** Causes a `prepare` function may report for a failed preparation (design 8.2 failure causes). */
export type PreparationFailureCause =
  'worker-error' | 'stall' | 'count-mismatch' | 'pair-limit' | 'unknown';
/**
 * Outcome of runWrite (design 8.2, section 1a). The variants 'committed', 'stale',
 * 'not-writer', and 'aborted' are those of the design; 'cancelled' and 'preparation-failed'
 * are task 8.2 additions so that a cancellation or a failed preparation is not reported as
 * a storage abort. `failureRecorded` says whether the separate marker transaction (T3)
 * recorded the failure; when false, the marker may still be 'started' (or, if the first
 * transaction failed, no marker exists). In every variant except 'committed', nothing of
 * the operation was stored and the Store_Revision did not change. `notified` says whether
 * the post-commit notification callback returned without an exception; it never changes
 * the fact that the operation committed.
 */
export type WriteResult<T> =
  | { kind: 'committed'; revision: number; result: T; notified: boolean }
  | {
      kind: 'stale';
      expectedRevision: number;
      foundRevision: number;
      message: string;
      failureRecorded: boolean;
    }
  // failureRecorded is present only when the writer role was lost after T1 (a marker exists);
  // it is absent when runWrite refused before T1, when no marker was created.
  | { kind: 'not-writer'; reason: ReadOnlyReason; failureRecorded?: boolean }
  | {
      kind: 'aborted';
      cause: 'quota' | 'constraint' | 'unknown';
      message: string;
      failureRecorded: boolean;
    }
  | { kind: 'cancelled'; message: string; failureRecorded: boolean }
  | {
      kind: 'preparation-failed';
      failureCause: PreparationFailureCause;
      message: string;
      failureRecorded: boolean;
    };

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
/**
 * One consistent read-only snapshot of the existing Local_Store (task 22.1). canonicalById holds the exact
 * canonical JSON text of each complete stored item by identity (a Candidate_Pair uses the JSON text of
 * [runId, pairKey]). storeRevision is null when the meta record was missing; the planner then refuses.
 */
export interface StoreSnapshotIndex {
  canonicalById: Record<ItemType, Map<string, string>>;
  storeRevision: number | null;
}
export interface RestorePlan {
  startRevision: number;
  adds: { store: StoreName; items: unknown[] }[];
}

/**
 * The Backup_File, format version 1 (design 1 and 9.1; task 21.1; ADS-18.1 to ADS-18.3).
 * `counts` has one entry per ItemType. The checksum is SHA-256 over the canonical JSON of
 * `sections` only; it detects accidental damage and does not prove authenticity (ADS-18.14).
 * `screeningConfigs` holds the stored envelopes, each with its Configuration_Version.
 */
export interface BackupFile {
  format: 'pnssf-backup';
  formatVersion: 1;
  appVersion: string;
  exportedAt: IsoUtc;
  notice: string;
  disclaimer: string;
  counts: Record<ItemType, number>;
  checksum: { algorithm: 'SHA-256'; value: string };
  sections: {
    sourceData: { batches: ImportBatch[]; cases: StoredCase[] };
    ruleOutput: {
      importReports: ImportReport[];
      validationRuns: ValidationRun[];
      findings: Finding[];
      screeningConfigs: StoredScreeningConfig[];
      screeningRuns: ScreeningRun[];
      candidatePairs: StoredCandidatePair[];
    };
    humanComments: { reviewerComments: ReviewerComment[] };
    reviewDispositions: { decisionEntries: DecisionEntry[] };
    aiSuggestions: never[];
    humanDecisions: never[];
  };
}

// ---------------------------------------------------------------------------
// Data models used by intake (design, "Data Models"; task 3.2)
// ---------------------------------------------------------------------------

/**
 * One Source_Data value exactly as screened (INT-3.4 to INT-3.6).
 * - blank: the value has no content (empty or only spaces); `text` is kept as given.
 * - explicitUnknown: the trimmed value is "unknown", "not reported", or "not known",
 *   ignoring letter case; `text` keeps the original wording.
 * - redacted: the privacy screener replaced the value; `text` is "[REDACTED]".
 */
export interface SourceValue {
  text: string;
  blank: boolean;
  explicitUnknown: boolean;
  redacted: boolean;
}

/** A Normalized_Value, kept apart from its Source_Data value (INT-3.5, INT-3.7). */
export interface Normalization {
  field: string;
  sourceText: string;
  normalized: string | number;
  method: string;
}

export interface StoredCase {
  recordId: RecordId;
  caseReference: SourceValue;
  batchId?: BatchId; // absent only for legacy records -> "Batch unknown"
  importedAt?: IsoUtc;
  rowNumber: number;
  source: {
    // Source_Data, exactly as screened
    receiptDate: SourceValue;
    reportType: SourceValue;
    seriousness: SourceValue;
    patient: { age: SourceValue; ageUnit: SourceValue; sex: SourceValue; weightKg: SourceValue };
    reporter: { qualification: SourceValue; country: SourceValue };
    suspects: {
      name: SourceValue;
      dose: SourceValue;
      doseUnit: SourceValue;
      route: SourceValue;
      startDate: SourceValue;
      stopDate: SourceValue;
    }[];
    events: { term: SourceValue; onsetDate: SourceValue }[];
    concomitants: { name: SourceValue }[];
    labs: { test: SourceValue; result: SourceValue; unit: SourceValue; date: SourceValue }[];
    outcome: SourceValue;
    narrative: SourceValue;
  };
  normalizations: Normalization[]; // kept apart from source (INT-3.5, INT-3.7)
}

export type Severity = 'Error' | 'Warning' | 'Information';

export interface Finding {
  findingId: string;
  validationRunId: ValidationRunId | null; // null for import-time privacy/duplicate-reference findings
  recordId: RecordId | null;
  rowNumber: number | null;
  caseReference: string | null;
  ruleId: string;
  severity: Severity;
  field: string;
  message: string;
  source: 'Rule output';
}

export type CaseDraft = Omit<StoredCase, 'recordId' | 'batchId' | 'importedAt' | 'normalizations'>;

export type MapRowResult =
  | { kind: 'case'; draft: CaseDraft }
  | { kind: 'row-error'; error: RowError }
  | { kind: 'privacy-rejected'; rowNumber: number; matches: PrivacyMatch[] };

export type FindingDraft = Omit<Finding, 'findingId' | 'validationRunId'>;

/**
 * Input of validateCase (design 1a and 4; task 4.1). `severities` is the
 * Severity_Configuration (rule id -> severity); `severityConfigurationId` is `sev_`
 * plus 16 hexadecimal characters of SHA-256 of its canonical JSON. All values are
 * unvalidated demonstration defaults (design 14, rows S13 and S14).
 */
export interface ValidationConfig {
  severityConfigurationId: SeverityConfigurationId;
  severities: Record<string, Severity>;
  minimumInformationProfile: string[]; // field names checked by MIP-* rules
}

// ---------------------------------------------------------------------------
// Stored main records (design, "Data Models"; task 8.1). These are the record
// shapes kept in the IndexedDB stores of src/storage. Every one is written once
// with IndexedDB add() and never overwritten or deleted (ADS-20.11).
// ---------------------------------------------------------------------------

/** One Import_Batch: the cases stored by one accepted Case_File import. */
export interface ImportBatch {
  batchId: BatchId;
  fileName: string; // screened; "[REDACTED]" if flagged
  importedAt: IsoUtc;
  storedCaseCount: number;
  importReportId: string;
}

/** The sanitized Import_Report of one import attempt (INT-1.5, INT-1.9). */
export interface ImportReport {
  reportId: string;
  createdAt: IsoUtc;
  fileName: string;
  batchId: BatchId | null;
  referenceDate: IsoDate;
  severityConfigurationId: SeverityConfigurationId;
  severityConfiguration: Record<string, Severity>;
  structuralRejections: { reason: StructuralReason; message: string }[]; // separate from findings (INT-1.5)
  counts: {
    rowsRead: number;
    casesStored: number;
    casesRejected: number;
    rowsUnparseable: number;
    findingsBySeverity: Record<Severity, number>;
  };
  rowFindings: Finding[]; // privacy findings carry field, row or reference, category, and a mask only
  notice: string;
}

/** A Reviewer_Comment: free text by a person, kept apart from Review_Dispositions (INT-3.10). */
export interface ReviewerComment {
  commentId: CommentId;
  recordId: RecordId;
  reviewerName: string;
  roleLabel: string;
  text: string;
  redacted: boolean;
  recordedAt: IsoUtc;
  label: 'Human comment';
}

/** One validation run: the Reference_Date and Severity_Configuration it used. */
export interface ValidationRun {
  validationRunId: ValidationRunId;
  createdAt: IsoUtc;
  referenceDate: IsoDate;
  severityConfigurationId: SeverityConfigurationId;
  severityConfiguration: Record<string, Severity>;
  recordIds: RecordId[];
}

/** One completed Screening_Run; stored only when pairsCompared === expectedPairs (design 5.10). */
export interface ScreeningRun {
  screeningRunId: ScreeningRunId;
  scopeKind: ScreeningScope['kind'];
  batchId?: BatchId;
  recordIdsScreened: RecordId[];
  newRecordIds?: RecordId[]; // newRecordIds only for scopeKind 'batch'
  pairsCompared: number;
  expectedPairs: number;
  candidateCount: number;
  startedAt: IsoUtc;
  finishedAt: IsoUtc;
  configurationVersion: ConfigurationVersion;
  screenerVersion: string;
  normalizationVersion: string;
}

/**
 * A stored Candidate_Pair. `kind` tells a pair kept by the run ('candidate') from a copy
 * stored because the Pair_Key already has Decision_Entries ('decision-snapshot').
 * Both are rule output of one Screening_Run and are identified by [runId, pairKey];
 * a snapshot is a new item, never an overwrite of an earlier stored pair.
 */
export type StoredCandidatePair = CandidatePair & { kind: 'candidate' | 'decision-snapshot' };

/**
 * A stored Screening_Configuration (scientific lead decision Q7 of task 8.1). The
 * `screeningConfigs` store uses the key path `configurationVersion`, which is not a field
 * of ScreeningConfig, so the configuration is kept unchanged inside an envelope next to
 * its Configuration_Version. The version identifies the settings only; it is not an
 * approval, and the settings remain unvalidated demonstration defaults.
 */
export interface StoredScreeningConfig {
  configurationVersion: ConfigurationVersion;
  config: ScreeningConfig;
}
