// Helpers and invented fixtures for the IndexedDB storage tests (task 8.1).
//
// Every value is synthetic: invented Record_IDs, invented case references such as
// "DEMO-0001", fictional reviewer names, and fixed timestamps. Cases start from the
// approved storedCase builder, which passes the invented baseline row through the real
// privacy screener, mapper, and intake normalizer.
//
// openWrite opens a read-write transaction directly. That is a TEST harness only: in the
// application only runWrite (task 8.2) opens write transactions.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, vi } from 'vitest';
import { NORMALIZATION_VERSION, SCREENER_VERSION } from '../../src/core/types.ts';
import type {
  BatchId,
  CommentId,
  Finding,
  ImportBatch,
  ImportReport,
  IsoUtc,
  RecordId,
  ReviewerComment,
  ScreeningRun,
  ScreeningRunId,
  SourceValue,
  StoredCandidatePair,
  StoredCase,
  ValidationRun,
  ValidationRunId,
} from '../../src/core/types.ts';
import {
  openPnssfDatabase,
  type OpenPnssfOptions,
  type OperationMarker,
  type PnssfDatabase,
  type PnssfStoreName,
  type PnssfWriteTransaction,
} from '../../src/storage/index.ts';
import { BATCH_1, CFG_VERSION, FINISHED_A, RUN_A, rankable, recId } from './candidate.ts';
import { storedCase } from './stored-case.ts';

/** The 14 store names of design "Data Models", written out independently. */
export const ALL_STORES: readonly PnssfStoreName[] = [
  'meta',
  'operations',
  'batches',
  'cases',
  'importReports',
  'validationRuns',
  'findings',
  'reviewerComments',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'decisionEntries',
  'aiSuggestions',
  'humanDecisions',
];

/**
 * Gives every test its own empty in-memory IndexedDB and closes every connection opened
 * through `open` afterwards, so no state is shared between tests.
 */
export function withFreshIndexedDb(): {
  open: (options?: OpenPnssfOptions) => Promise<PnssfDatabase>;
} {
  const opened: PnssfDatabase[] = [];
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });
  afterEach(() => {
    for (const db of opened.splice(0)) db.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  return {
    open: async (options?: OpenPnssfOptions) => {
      const db = await openPnssfDatabase(options);
      opened.push(db);
      return db;
    },
  };
}

/** Test harness: a read-write transaction plus its settled outcome (never rejects). */
export function openWrite(
  db: PnssfDatabase,
  stores: PnssfStoreName[],
): { tx: PnssfWriteTransaction; outcome: Promise<'complete' | 'aborted'> } {
  const tx = db.transaction(stores, 'readwrite');
  const outcome = tx.done.then(
    () => 'complete' as const,
    () => 'aborted' as const,
  );
  return { tx, outcome };
}

/** Test harness: runs `work` in one read-write transaction and requires it to commit. */
export async function commit(
  db: PnssfDatabase,
  stores: PnssfStoreName[],
  work: (tx: PnssfWriteTransaction) => Promise<void>,
): Promise<void> {
  const { tx, outcome } = openWrite(db, stores);
  await work(tx);
  if ((await outcome) !== 'complete') throw new Error('test transaction did not commit');
}

/** Number of items in every store. */
export async function countAll(db: PnssfDatabase): Promise<Record<PnssfStoreName, number>> {
  const entries = await Promise.all(ALL_STORES.map(async (s) => [s, await db.count(s)] as const));
  return Object.fromEntries(entries) as Record<PnssfStoreName, number>;
}

export function batchId(n: number): BatchId {
  return `bat_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}
export function runId(n: number): ScreeningRunId {
  return `run_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}
export function valId(n: number): ValidationRunId {
  return `val_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}
export function comId(n: number): CommentId {
  return `com_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export function sourceValue(text: string): SourceValue {
  return { text, blank: false, explicitUnknown: false, redacted: false };
}

export function importBatch(
  id: BatchId,
  importedAt: IsoUtc,
  extra: Partial<ImportBatch> = {},
): ImportBatch {
  return {
    batchId: id,
    fileName: 'synthetic-demo-cases.csv',
    importedAt,
    storedCaseCount: 2,
    importReportId: 'rep_demo_1',
    ...extra,
  };
}

/** The invented baseline case with its own Record_ID, Batch_ID, reference, and import time. */
export function caseRecord(
  recordId: RecordId,
  reference: string,
  batch: BatchId | undefined,
  importedAt: IsoUtc | undefined,
): StoredCase {
  const base: StoredCase = { ...storedCase(), recordId, caseReference: sourceValue(reference) };
  delete base.batchId;
  delete base.importedAt;
  if (batch !== undefined) base.batchId = batch;
  if (importedAt !== undefined) base.importedAt = importedAt;
  return base;
}

export function importReport(reportId: string, createdAt: IsoUtc): ImportReport {
  return {
    reportId,
    createdAt,
    fileName: 'synthetic-demo-cases.csv',
    batchId: BATCH_1,
    referenceDate: '2026-11-02',
    severityConfigurationId: 'sev_0123456789abcdef',
    severityConfiguration: { 'BLANK-DOSE': 'Warning' },
    structuralRejections: [],
    counts: {
      rowsRead: 2,
      casesStored: 2,
      casesRejected: 0,
      rowsUnparseable: 0,
      findingsBySeverity: { Error: 0, Warning: 1, Information: 0 },
    },
    rowFindings: [],
    notice: 'Synthetic demonstration data only.',
  };
}

export function validationRun(
  id: ValidationRunId,
  createdAt: IsoUtc,
  recordIds: RecordId[],
): ValidationRun {
  return {
    validationRunId: id,
    createdAt,
    referenceDate: '2026-11-02',
    severityConfigurationId: 'sev_0123456789abcdef',
    severityConfiguration: { 'BLANK-DOSE': 'Warning' },
    recordIds,
  };
}

export function finding(
  findingId: string,
  recordId: RecordId | null,
  validationRunId: ValidationRunId | null,
  ruleId: string,
): Finding {
  return {
    findingId,
    validationRunId,
    recordId,
    rowNumber: 2,
    caseReference: 'DEMO-0001',
    ruleId,
    severity: 'Warning',
    field: 'dose',
    message: 'The dose is blank.',
    source: 'Rule output',
  };
}

export function reviewerComment(id: CommentId, recordId: RecordId): ReviewerComment {
  return {
    commentId: id,
    recordId,
    reviewerName: 'Reviewer A (demo)',
    roleLabel: 'Demonstration reviewer',
    text: 'Synthetic demonstration comment for review practice.',
    redacted: false,
    recordedAt: '2026-11-02T15:00:00.000Z',
    label: 'Human comment',
  };
}

export function screeningRun(
  id: ScreeningRunId,
  finishedAt: IsoUtc,
  ids: RecordId[],
): ScreeningRun {
  const pairs = (ids.length * (ids.length - 1)) / 2;
  return {
    screeningRunId: id,
    scopeKind: 'full',
    recordIdsScreened: ids,
    pairsCompared: pairs,
    expectedPairs: pairs,
    candidateCount: 1,
    startedAt: '2026-11-02T14:00:00.000Z',
    finishedAt,
    configurationVersion: CFG_VERSION,
    screenerVersion: SCREENER_VERSION,
    normalizationVersion: NORMALIZATION_VERSION,
  };
}

/** A stored Candidate_Pair of records n and m from one run, with fixed invented evidence. */
export function storedPair(
  run: ScreeningRunId,
  lower: number,
  higher: number,
  kind: StoredCandidatePair['kind'] = 'candidate',
  similarityTenths = 748,
): StoredCandidatePair {
  return {
    ...rankable(recId(lower), recId(higher), similarityTenths, 80, {
      runId: run,
      runFinishedAt: run === RUN_A ? FINISHED_A : '2026-11-03T09:30:00.000Z',
    }),
    kind,
  };
}

export function marker(operationId: string, extra: Partial<OperationMarker> = {}): OperationMarker {
  return {
    operationId,
    kind: 'import',
    status: 'started',
    startedAt: '2026-11-02T14:05:00.000Z',
    tabSession: 'tab_demo_1',
    ...extra,
  };
}
