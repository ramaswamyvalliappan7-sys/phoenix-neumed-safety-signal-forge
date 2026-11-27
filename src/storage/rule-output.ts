// Rule_Output repository (task 8.1): Import_Reports, validation runs, Findings,
// Screening_Runs, and stored Candidate_Pairs with their Pair_Explanations and
// configuration provenance.
//
// Every read touches only its own store. Reading a Candidate_Pair returns it exactly as
// the run stored it; it never includes a Review_Disposition. Writes use IndexedDB add(),
// which refuses an existing key; no function edits, replaces, or deletes rule output, so a
// Screening_Run or Candidate_Pair can never be silently replaced (ADS-12.2, ADS-20.11).
// Stored Screening_Configurations, also rule-output provenance, are in screening-configs.ts.
import type {
  Finding,
  ImportReport,
  PairKey,
  RecordId,
  ScreeningRun,
  ScreeningRunId,
  StoredCandidatePair,
  ValidationRun,
  ValidationRunId,
} from '../core/types.ts';
import type { PnssfDatabase, PnssfWriteTransaction } from './schema.ts';

export async function addImportReport(
  tx: PnssfWriteTransaction,
  report: ImportReport,
): Promise<void> {
  await tx.objectStore('importReports').add(report);
}

export async function addValidationRun(
  tx: PnssfWriteTransaction,
  run: ValidationRun,
): Promise<void> {
  await tx.objectStore('validationRuns').add(run);
}

export async function addFinding(tx: PnssfWriteTransaction, finding: Finding): Promise<void> {
  await tx.objectStore('findings').add(finding);
}

/**
 * Adds one Screening_Run. A run is stored only when every pair in scope was compared
 * (design 5.10, "Data Models"), so a run with pairsCompared !== expectedPairs is refused
 * before anything is written.
 */
export async function addScreeningRun(tx: PnssfWriteTransaction, run: ScreeningRun): Promise<void> {
  if (run.pairsCompared !== run.expectedPairs) {
    throw new Error(
      'A Screening_Run is stored only when every pair in its scope was compared. Nothing was stored.',
    );
  }
  await tx.objectStore('screeningRuns').add(run);
}

/**
 * Adds one stored Candidate_Pair ('candidate' or 'decision-snapshot') under the key
 * [runId, pairKey]. The same Pair_Key may be stored once per Screening_Run.
 */
export async function addCandidatePair(
  tx: PnssfWriteTransaction,
  pair: StoredCandidatePair,
): Promise<void> {
  const kind: unknown = pair.kind;
  if (kind !== 'candidate' && kind !== 'decision-snapshot') {
    throw new Error(
      "A stored Candidate_Pair must have kind 'candidate' or 'decision-snapshot'. Nothing was stored.",
    );
  }
  await tx.objectStore('candidatePairs').add(pair);
}

export function getImportReport(
  db: PnssfDatabase,
  reportId: string,
): Promise<ImportReport | undefined> {
  return db.get('importReports', reportId);
}

/** Every Import_Report, in ascending creation time. */
export function listImportReports(db: PnssfDatabase): Promise<ImportReport[]> {
  return db.getAllFromIndex('importReports', 'by_createdAt');
}

export function getValidationRun(
  db: PnssfDatabase,
  validationRunId: ValidationRunId,
): Promise<ValidationRun | undefined> {
  return db.get('validationRuns', validationRunId);
}

/** Every validation run, in ascending creation time. */
export function listValidationRuns(db: PnssfDatabase): Promise<ValidationRun[]> {
  return db.getAllFromIndex('validationRuns', 'by_createdAt');
}

export function getFinding(db: PnssfDatabase, findingId: string): Promise<Finding | undefined> {
  return db.get('findings', findingId);
}

/** Findings of one Record_ID (findings with no Record_ID are not in this index). */
export function findingsByRecordId(db: PnssfDatabase, recordId: RecordId): Promise<Finding[]> {
  return db.getAllFromIndex('findings', 'by_recordId', recordId);
}

/** Findings of one validation run (import-time findings have no validation run). */
export function findingsByValidationRunId(
  db: PnssfDatabase,
  validationRunId: ValidationRunId,
): Promise<Finding[]> {
  return db.getAllFromIndex('findings', 'by_validationRunId', validationRunId);
}

export function findingsByRuleId(db: PnssfDatabase, ruleId: string): Promise<Finding[]> {
  return db.getAllFromIndex('findings', 'by_ruleId', ruleId);
}

export function getScreeningRun(
  db: PnssfDatabase,
  screeningRunId: ScreeningRunId,
): Promise<ScreeningRun | undefined> {
  return db.get('screeningRuns', screeningRunId);
}

/** Every Screening_Run, in ascending finish time. */
export function listScreeningRuns(db: PnssfDatabase): Promise<ScreeningRun[]> {
  return db.getAllFromIndex('screeningRuns', 'by_finishedAt');
}

export function getCandidatePair(
  db: PnssfDatabase,
  runId: ScreeningRunId,
  pairKey: PairKey,
): Promise<StoredCandidatePair | undefined> {
  return db.get('candidatePairs', [runId, pairKey]);
}

/** Every stored Candidate_Pair and decision snapshot of one Screening_Run. */
export function candidatePairsByRunId(
  db: PnssfDatabase,
  runId: ScreeningRunId,
): Promise<StoredCandidatePair[]> {
  return db.getAllFromIndex('candidatePairs', 'by_runId', runId);
}

/** Every stored Candidate_Pair and decision snapshot of one Pair_Key, across all runs. */
export function candidatePairsByPairKey(
  db: PnssfDatabase,
  pairKey: PairKey,
): Promise<StoredCandidatePair[]> {
  return db.getAllFromIndex('candidatePairs', 'by_pairKey', pairKey);
}
