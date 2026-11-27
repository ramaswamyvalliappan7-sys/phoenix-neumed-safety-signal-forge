// @vitest-environment node
// Task 8.1: add-only repositories over fake-indexeddb. Checks add-and-read per record
// domain, every approved index, duplicate-key refusal without overwrite, structured-clone
// isolation, independent domain reads, and the operation-marker foundation.
// These are repository-level prerequisites only; atomic multi-store writes (task 8.2),
// Property 28 (task 7.x/9.3) and Property 42 (task 18.3) are not established here.
import { describe, expect, it, vi } from 'vitest';
import type { PairKey, StoredCandidatePair } from '../../src/core/types.ts';
import {
  addCandidatePair,
  addFinding,
  addImportBatch,
  addImportReport,
  addOperationMarker,
  addReviewerComment,
  addScreeningRun,
  addStoredCase,
  addValidationRun,
  aiSuggestionsBySubject,
  appendDecision,
  candidatePairsByPairKey,
  candidatePairsByRunId,
  decisionEntriesByPairKey,
  findingsByRecordId,
  findingsByRuleId,
  findingsByValidationRunId,
  getCandidatePair,
  getDecisionEntry,
  getFinding,
  getImportBatch,
  getImportReport,
  getMetaRecord,
  getOperationMarker,
  getReviewerComment,
  getScreeningRun,
  getStoredCase,
  getValidationRun,
  humanDecisionsBySubject,
  listAiSuggestions,
  listDecisionEntries,
  listHumanDecisions,
  listImportBatches,
  listImportReports,
  listScreeningRuns,
  listStoredCases,
  listValidationRuns,
  operationMarkersByStatus,
  reviewerCommentsByRecordId,
  storedCasesByBatchId,
  storedCasesByCaseReference,
  storedCasesByImportedAt,
  updateOperationStatus,
  type OperationStatusChange,
  type PnssfDatabase,
  type PnssfStoreName,
} from '../../src/storage/index.ts';
import { recId } from '../support/candidate.ts';
import { decId, decisionEntry } from '../support/decision.ts';
import { deepFreeze } from '../support/stored-case.ts';
import {
  ALL_STORES,
  batchId,
  caseRecord,
  comId,
  commit,
  countAll,
  finding,
  importBatch,
  importReport,
  marker,
  openWrite,
  reviewerComment,
  runId,
  screeningRun,
  storedPair,
  withFreshIndexedDb,
  valId,
  validationRun,
} from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const B1 = batchId(1);
const B2 = batchId(2);
const R1 = runId(1);
const R2 = runId(2);
const V1 = valId(1);
const V2 = valId(2);
const PK12: PairKey = `${recId(1)}|${recId(2)}`;
const PK13: PairKey = `${recId(1)}|${recId(3)}`;

const case1 = caseRecord(recId(1), 'DEMO-0001', B1, '2026-11-02T10:00:00.000Z');
const case2 = caseRecord(recId(2), 'DEMO-0007', B1, '2026-11-02T10:00:00.000Z');
const case3 = caseRecord(recId(3), 'DEMO-0007', B2, '2026-11-04T08:00:00.000Z');
const legacy = caseRecord(recId(4), 'DEMO-0009', undefined, undefined);

/** One store of every domain populated with invented items, committed in one transaction. */
async function populate(db: PnssfDatabase): Promise<void> {
  await commit(db, [...ALL_STORES], async (tx) => {
    await addImportBatch(tx, importBatch(B1, '2026-11-02T10:00:00.000Z'));
    await addImportBatch(tx, importBatch(B2, '2026-11-04T08:00:00.000Z', { storedCaseCount: 1 }));
    for (const c of [case1, case2, case3, legacy]) await addStoredCase(tx, c);
    await addImportReport(tx, importReport('rep_demo_2', '2026-11-04T08:00:00.000Z'));
    await addImportReport(tx, importReport('rep_demo_1', '2026-11-02T10:00:00.000Z'));
    await addValidationRun(tx, validationRun(V1, '2026-11-02T10:00:01.000Z', [recId(1), recId(2)]));
    await addValidationRun(tx, validationRun(V2, '2026-11-04T08:00:01.000Z', [recId(3)]));
    await addFinding(tx, finding('fnd_1', recId(1), V1, 'BLANK-DOSE'));
    await addFinding(tx, finding('fnd_2', recId(1), V1, 'BLANK-ONSET'));
    await addFinding(tx, finding('fnd_3', recId(3), V2, 'BLANK-DOSE'));
    await addFinding(tx, finding('fnd_4', null, null, 'IMPORT-DUP-REFERENCE'));
    await addReviewerComment(tx, reviewerComment(comId(1), recId(1)));
    await addReviewerComment(tx, reviewerComment(comId(2), recId(3)));
    await addScreeningRun(
      tx,
      screeningRun(R2, '2026-11-04T08:01:00.000Z', [recId(1), recId(2), recId(3)]),
    );
    await addScreeningRun(tx, screeningRun(R1, '2026-11-02T10:01:00.000Z', [recId(1), recId(2)]));
    await addCandidatePair(tx, storedPair(R1, 1, 2));
    await addCandidatePair(tx, storedPair(R2, 1, 2, 'decision-snapshot', 700));
    await addCandidatePair(tx, storedPair(R2, 1, 3));
    await appendDecision(
      tx,
      decisionEntry({ decisionEntryId: decId(2), recordedAt: '2026-11-03T09:00:00.000Z' }),
    );
    await appendDecision(
      tx,
      decisionEntry({ decisionEntryId: decId(1), recordedAt: '2026-11-02T11:00:00.000Z' }),
    );
    await appendDecision(
      tx,
      decisionEntry({
        decisionEntryId: decId(3),
        pairKey: PK13,
        recordIds: [recId(1), recId(3)],
        recordedAt: '2026-11-04T09:00:00.000Z',
      }),
    );
  });
}

function ids<T>(items: T[], key: (item: T) => string): string[] {
  return items.map(key);
}

describe('add and read per record domain', () => {
  it('Source_Data: batches and cases are stored and read back unchanged', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(await getImportBatch(db, B1)).toEqual(importBatch(B1, '2026-11-02T10:00:00.000Z'));
    expect(await getStoredCase(db, recId(1))).toEqual(case1);
    expect(await getStoredCase(db, recId(99))).toBeUndefined();
    const stored = await getStoredCase(db, recId(1));
    // Source_Data and Normalized_Values stay in separate fields, exactly as given.
    expect(stored?.source).toEqual(case1.source);
    expect(stored?.normalizations).toEqual(case1.normalizations);
    expect(stored?.caseReference).toEqual({
      text: 'DEMO-0001',
      blank: false,
      explicitUnknown: false,
      redacted: false,
    });
  });

  it('Rule_Output: reports, validation runs, findings, runs, and pairs are read back unchanged', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(await getImportReport(db, 'rep_demo_1')).toEqual(
      importReport('rep_demo_1', '2026-11-02T10:00:00.000Z'),
    );
    expect(await getValidationRun(db, V1)).toEqual(
      validationRun(V1, '2026-11-02T10:00:01.000Z', [recId(1), recId(2)]),
    );
    expect(await getFinding(db, 'fnd_4')).toEqual(
      finding('fnd_4', null, null, 'IMPORT-DUP-REFERENCE'),
    );
    expect(await getScreeningRun(db, R1)).toEqual(
      screeningRun(R1, '2026-11-02T10:01:00.000Z', [recId(1), recId(2)]),
    );
    const pair = await getCandidatePair(db, R1, PK12);
    expect(pair).toEqual(storedPair(R1, 1, 2));
    expect(pair?.explanation.label).toBe('Rule output');
    expect(pair?.configurationVersion).toBe(storedPair(R1, 1, 2).configurationVersion);
  });

  it('Review_Dispositions and Reviewer_Comments are read back unchanged from separate stores', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(await getDecisionEntry(db, decId(1))).toEqual(
      decisionEntry({ decisionEntryId: decId(1), recordedAt: '2026-11-02T11:00:00.000Z' }),
    );
    expect(await getReviewerComment(db, comId(1))).toEqual(reviewerComment(comId(1), recId(1)));
    const counts = await countAll(db);
    expect(counts.decisionEntries).toBe(3);
    expect(counts.reviewerComments).toBe(2);
    // A comment is not a Decision_Entry and a Decision_Entry is not a comment.
    expect(await getDecisionEntry(db, comId(1) as never)).toBeUndefined();
    expect(await getReviewerComment(db, decId(1) as never)).toBeUndefined();
  });

  it('AI_Suggestions and Human_Decisions are empty and readable with nothing generated', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(await listAiSuggestions(db)).toEqual([]);
    expect(await listHumanDecisions(db)).toEqual([]);
    expect(await aiSuggestionsBySubject(db, PK12)).toEqual([]);
    expect(await humanDecisionsBySubject(db, recId(1))).toEqual([]);
    const counts = await countAll(db);
    expect(counts.aiSuggestions).toBe(0);
    expect(counts.humanDecisions).toBe(0);
  });
});

describe('index queries', () => {
  it('cases by Batch_ID, Case_Reference, and import time; a case without a Batch_ID is listed only in full', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(ids(await storedCasesByBatchId(db, B1), (c) => c.recordId)).toEqual([
      recId(1),
      recId(2),
    ]);
    expect(ids(await storedCasesByBatchId(db, B2), (c) => c.recordId)).toEqual([recId(3)]);
    expect(ids(await listStoredCases(db), (c) => c.recordId)).toEqual([
      recId(1),
      recId(2),
      recId(3),
      recId(4),
    ]);
    expect(ids(await storedCasesByImportedAt(db), (c) => c.recordId)).toEqual([
      recId(1),
      recId(2),
      recId(3),
    ]);
    const later = IDBKeyRange.lowerBound('2026-11-03T00:00:00.000Z');
    expect(ids(await storedCasesByImportedAt(db, later), (c) => c.recordId)).toEqual([recId(3)]);
    expect(ids(await storedCasesByCaseReference(db, 'DEMO-0009'), (c) => c.recordId)).toEqual([
      recId(4),
    ]);
    expect(await storedCasesByCaseReference(db, 'demo-0009')).toEqual([]);
  });

  it('the same Case_Reference under distinct Record_IDs returns both records, unmerged', async () => {
    const db = await fresh.open();
    await populate(db);
    const shared = await storedCasesByCaseReference(db, 'DEMO-0007');
    expect(shared).toEqual([case2, case3]);
    expect(new Set(shared.map((c) => c.recordId)).size).toBe(2);
  });

  it('batches by import time', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(ids(await listImportBatches(db), (b) => b.batchId)).toEqual([B1, B2]);
  });

  it('findings by Record_ID, Validation_Run_ID, and Rule_ID; import-time findings appear by rule only', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(ids(await findingsByRecordId(db, recId(1)), (f) => f.findingId)).toEqual([
      'fnd_1',
      'fnd_2',
    ]);
    expect(ids(await findingsByValidationRunId(db, V2), (f) => f.findingId)).toEqual(['fnd_3']);
    expect(ids(await findingsByRuleId(db, 'BLANK-DOSE'), (f) => f.findingId)).toEqual([
      'fnd_1',
      'fnd_3',
    ]);
    expect(ids(await findingsByRuleId(db, 'IMPORT-DUP-REFERENCE'), (f) => f.findingId)).toEqual([
      'fnd_4',
    ]);
  });

  it('reports and validation runs by creation time, screening runs by finish time', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(ids(await listImportReports(db), (r) => r.reportId)).toEqual([
      'rep_demo_1',
      'rep_demo_2',
    ]);
    expect(ids(await listValidationRuns(db), (r) => r.validationRunId)).toEqual([V1, V2]);
    expect(ids(await listScreeningRuns(db), (r) => r.screeningRunId)).toEqual([R1, R2]);
  });

  it('Candidate_Pairs by run and by Pair_Key across runs keep their own identity and kind', async () => {
    const db = await fresh.open();
    await populate(db);
    const inR2 = await candidatePairsByRunId(db, R2);
    expect(inR2.map((p) => [p.runId, p.pairKey, p.kind])).toEqual([
      [R2, PK12, 'decision-snapshot'],
      [R2, PK13, 'candidate'],
    ]);
    const across = await candidatePairsByPairKey(db, PK12);
    expect(across.map((p) => [p.runId, p.kind, p.score.similarityTenths])).toEqual([
      [R1, 'candidate', 748],
      [R2, 'decision-snapshot', 700],
    ]);
  });

  it('Decision_Entries for exactly one Pair_Key, and all entries by recorded time', async () => {
    const db = await fresh.open();
    await populate(db);
    const forPair = await decisionEntriesByPairKey(db, PK12);
    expect(forPair.map((e) => e.decisionEntryId).sort()).toEqual([decId(1), decId(2)]);
    expect(forPair.every((e) => e.pairKey === PK12)).toBe(true);
    expect(ids(await decisionEntriesByPairKey(db, PK13), (e) => e.decisionEntryId)).toEqual([
      decId(3),
    ]);
    expect(ids(await listDecisionEntries(db), (e) => e.decisionEntryId)).toEqual([
      decId(1),
      decId(2),
      decId(3),
    ]);
  });

  it('reviewer comments by Record_ID', async () => {
    const db = await fresh.open();
    await populate(db);
    expect(ids(await reviewerCommentsByRecordId(db, recId(3)), (c) => c.commentId)).toEqual([
      comId(2),
    ]);
    expect(await reviewerCommentsByRecordId(db, recId(2))).toEqual([]);
  });
});

describe('duplicate keys are refused, never silently replaced', () => {
  async function expectRefused(
    db: PnssfDatabase,
    stores: PnssfStoreName[],
    write: (tx: Parameters<Parameters<typeof commit>[2]>[0]) => Promise<void>,
  ): Promise<void> {
    const { tx, outcome } = openWrite(db, stores);
    await expect(write(tx)).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(await outcome).toBe('aborted');
  }

  it.each<
    [string, PnssfStoreName, (db: PnssfDatabase) => Promise<unknown>, (tx: never) => Promise<void>]
  >([
    [
      'case',
      'cases',
      (db) => getStoredCase(db, recId(1)),
      (tx) => addStoredCase(tx, { ...case3, recordId: recId(1) }),
    ],
    [
      'batch',
      'batches',
      (db) => getImportBatch(db, B1),
      (tx) => addImportBatch(tx, importBatch(B1, '2026-12-01T00:00:00.000Z')),
    ],
    [
      'screening run',
      'screeningRuns',
      (db) => getScreeningRun(db, R1),
      (tx) =>
        addScreeningRun(tx, screeningRun(R1, '2026-12-01T00:00:00.000Z', [recId(1), recId(3)])),
    ],
    [
      'Candidate_Pair with the same [runId, pairKey]',
      'candidatePairs',
      (db) => getCandidatePair(db, R1, PK12),
      (tx) => addCandidatePair(tx, storedPair(R1, 1, 2, 'decision-snapshot', 100)),
    ],
    [
      'Decision_Entry',
      'decisionEntries',
      (db) => getDecisionEntry(db, decId(1)),
      (tx) =>
        appendDecision(
          tx,
          decisionEntry({ decisionEntryId: decId(1), disposition: 'Not a duplicate' }),
        ),
    ],
    [
      'finding',
      'findings',
      (db) => getFinding(db, 'fnd_1'),
      (tx) => addFinding(tx, finding('fnd_1', recId(2), V2, 'BLANK-LAB')),
    ],
    [
      'reviewer comment',
      'reviewerComments',
      (db) => getReviewerComment(db, comId(1)),
      (tx) =>
        addReviewerComment(tx, {
          ...reviewerComment(comId(1), recId(2)),
          text: 'Other synthetic text.',
        }),
    ],
    [
      'import report',
      'importReports',
      (db) => getImportReport(db, 'rep_demo_1'),
      (tx) => addImportReport(tx, importReport('rep_demo_1', '2026-12-01T00:00:00.000Z')),
    ],
    [
      'validation run',
      'validationRuns',
      (db) => getValidationRun(db, V1),
      (tx) => addValidationRun(tx, validationRun(V1, '2026-12-01T00:00:00.000Z', [])),
    ],
  ])(
    'a second %s with an existing key is refused and the original stays intact',
    async (_n, store, read, write) => {
      const db = await fresh.open();
      await populate(db);
      const before = await read(db);
      const countsBefore = await countAll(db);
      await expectRefused(db, [store], (tx) => write(tx as never));
      expect(await read(db)).toEqual(before);
      expect(await countAll(db)).toEqual(countsBefore);
    },
  );

  it('a refused duplicate aborts the whole transaction, so no other item of it is stored', async () => {
    const db = await fresh.open();
    await populate(db);
    const countsBefore = await countAll(db);
    const { tx, outcome } = openWrite(db, ['cases', 'decisionEntries']);
    await appendDecision(tx, decisionEntry({ decisionEntryId: decId(9) }));
    await expect(addStoredCase(tx, case1)).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(await outcome).toBe('aborted');
    expect(await getDecisionEntry(db, decId(9))).toBeUndefined();
    expect(await countAll(db)).toEqual(countsBefore);
  });

  it('the same Pair_Key may be stored once in each separate Screening_Run', async () => {
    const db = await fresh.open();
    await commit(db, ['candidatePairs'], async (tx) => {
      await addCandidatePair(tx, storedPair(R1, 1, 2));
      await addCandidatePair(tx, storedPair(R2, 1, 2));
    });
    expect((await candidatePairsByPairKey(db, PK12)).map((p) => p.runId)).toEqual([R1, R2]);
  });
});

describe('refusals before writing', () => {
  it('a Screening_Run that did not compare every pair is refused and nothing is stored', async () => {
    const db = await fresh.open();
    const incomplete = {
      ...screeningRun(R1, '2026-11-02T10:01:00.000Z', [recId(1), recId(2), recId(3)]),
      pairsCompared: 2,
    };
    const { tx, outcome } = openWrite(db, ['screeningRuns']);
    await expect(addScreeningRun(tx, incomplete)).rejects.toThrow(
      'A Screening_Run is stored only when every pair in its scope was compared. Nothing was stored.',
    );
    await outcome;
    expect(await getScreeningRun(db, R1)).toBeUndefined();
  });

  it('a stored Candidate_Pair without a documented kind is refused', async () => {
    const db = await fresh.open();
    const wrong = { ...storedPair(R1, 1, 2), kind: 'merged' } as unknown as StoredCandidatePair;
    const { tx, outcome } = openWrite(db, ['candidatePairs']);
    await expect(addCandidatePair(tx, wrong)).rejects.toThrow(
      "A stored Candidate_Pair must have kind 'candidate' or 'decision-snapshot'. Nothing was stored.",
    );
    await outcome;
    expect(await candidatePairsByRunId(db, R1)).toEqual([]);
  });
});

describe('preservation and structured-clone isolation', () => {
  it('adding does not change the input, even when the input is deeply frozen', async () => {
    const db = await fresh.open();
    const input = deepFreeze(structuredClone(case1));
    const pair = deepFreeze(storedPair(R1, 1, 2));
    const entry = deepFreeze(decisionEntry());
    await commit(db, ['cases', 'candidatePairs', 'decisionEntries'], async (tx) => {
      await addStoredCase(tx, input);
      await addCandidatePair(tx, pair);
      await appendDecision(tx, entry);
    });
    expect(input).toEqual(case1);
    expect(pair).toEqual(storedPair(R1, 1, 2));
    expect(entry).toEqual(decisionEntry());
  });

  it('changing the caller object after saving, or a retrieved copy, never changes the stored value', async () => {
    const db = await fresh.open();
    const input = structuredClone(case1);
    const entry = decisionEntry();
    await commit(db, ['cases', 'decisionEntries'], async (tx) => {
      await addStoredCase(tx, input);
      await appendDecision(tx, entry);
    });
    input.source.narrative.text = 'changed by caller';
    input.normalizations.length = 0;
    entry.disposition = 'Not a duplicate';
    const read = await getStoredCase(db, recId(1));
    if (read === undefined) throw new Error('case missing');
    read.caseReference.text = 'changed after read';
    read.source.events.length = 0;
    expect(await getStoredCase(db, recId(1))).toEqual(case1);
    expect(await getDecisionEntry(db, decId(1))).toEqual(decisionEntry());
  });

  it('re-reading returns the same stored value every time', async () => {
    const db = await fresh.open();
    await populate(db);
    const first = await getCandidatePair(db, R1, PK12);
    const second = await getCandidatePair(db, R1, PK12);
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });

  it('a Decision_Entry for a pair leaves the stored Candidate_Pair and both cases exactly as stored', async () => {
    const db = await fresh.open();
    await populate(db);
    const pairBefore = await getCandidatePair(db, R1, PK12);
    await commit(db, ['decisionEntries'], (tx) =>
      appendDecision(
        tx,
        decisionEntry({ decisionEntryId: decId(7), disposition: 'Insufficient information' }),
      ),
    );
    await listDecisionEntries(db);
    await decisionEntriesByPairKey(db, PK12);
    expect(await getCandidatePair(db, R1, PK12)).toEqual(pairBefore);
    expect(pairBefore).not.toHaveProperty('disposition');
    expect(await getStoredCase(db, recId(1))).toEqual(case1);
    expect(await getStoredCase(db, recId(2))).toEqual(case2);
    // The earlier entries are unchanged; the new judgment is a separate entry.
    expect(await getDecisionEntry(db, decId(1))).toEqual(
      decisionEntry({ decisionEntryId: decId(1), recordedAt: '2026-11-02T11:00:00.000Z' }),
    );
    expect((await decisionEntriesByPairKey(db, PK12)).length).toBe(3);
  });

  it('an insert into one store leaves every other store unchanged', async () => {
    const db = await fresh.open();
    await populate(db);
    const before = await countAll(db);
    await commit(db, ['reviewerComments'], (tx) =>
      addReviewerComment(tx, reviewerComment(comId(3), recId(2))),
    );
    const after = await countAll(db);
    for (const store of ALL_STORES) {
      expect(after[store]).toBe(store === 'reviewerComments' ? before[store] + 1 : before[store]);
    }
  });

  it('a full set of reads deletes or clears nothing', async () => {
    const db = await fresh.open();
    await populate(db);
    const before = await countAll(db);
    await Promise.all([
      listStoredCases(db),
      listImportBatches(db),
      listImportReports(db),
      listValidationRuns(db),
      listScreeningRuns(db),
      candidatePairsByRunId(db, R1),
      listDecisionEntries(db),
      reviewerCommentsByRecordId(db, recId(1)),
      listAiSuggestions(db),
      listHumanDecisions(db),
      operationMarkersByStatus(db, 'started'),
    ]);
    expect(await countAll(db)).toEqual(before);
  });
});

describe('each domain is read without reading the others (ADS-13.6)', () => {
  const reads: [string, readonly PnssfStoreName[], (db: PnssfDatabase) => Promise<unknown>][] = [
    ['Source_Data: case', ['cases'], (db) => getStoredCase(db, recId(1))],
    [
      'Source_Data: cases by reference',
      ['cases'],
      (db) => storedCasesByCaseReference(db, 'DEMO-0007'),
    ],
    ['Source_Data: batches', ['batches'], (db) => listImportBatches(db)],
    ['Rule_Output: findings', ['findings'], (db) => findingsByRecordId(db, recId(1))],
    ['Rule_Output: Candidate_Pair', ['candidatePairs'], (db) => getCandidatePair(db, R1, PK12)],
    [
      'Rule_Output: Candidate_Pairs by run',
      ['candidatePairs'],
      (db) => candidatePairsByRunId(db, R2),
    ],
    ['Rule_Output: runs', ['screeningRuns'], (db) => listScreeningRuns(db)],
    ['Rule_Output: reports', ['importReports'], (db) => listImportReports(db)],
    ['Rule_Output: validation runs', ['validationRuns'], (db) => listValidationRuns(db)],
    [
      'Review_Dispositions: by Pair_Key',
      ['decisionEntries'],
      (db) => decisionEntriesByPairKey(db, PK12),
    ],
    ['Review_Dispositions: history', ['decisionEntries'], (db) => listDecisionEntries(db)],
    ['Reviewer_Comments', ['reviewerComments'], (db) => reviewerCommentsByRecordId(db, recId(1))],
    ['AI_Suggestions', ['aiSuggestions'], (db) => listAiSuggestions(db)],
    ['Human_Decisions', ['humanDecisions'], (db) => listHumanDecisions(db)],
    ['operation markers', ['operations'], (db) => operationMarkersByStatus(db, 'started')],
    ['meta', ['meta'], (db) => getMetaRecord(db, 'storeRevision')],
  ];

  it.each(reads)(
    '%s opens one read-only transaction on its own store only',
    async (_n, expected, read) => {
      const db = await fresh.open();
      await populate(db);
      const spy = vi.spyOn(IDBDatabase.prototype, 'transaction');
      await read(db);
      const scopes = spy.mock.calls.map((call) => [call[0]].flat().map(String));
      const modes = spy.mock.calls.map((call) => call[1] ?? 'readonly');
      expect(scopes).toEqual([[...expected]]);
      expect(modes).toEqual(['readonly']);
    },
  );

  it('reading a case returns only the case: no findings, comments, pairs, or dispositions', async () => {
    const db = await fresh.open();
    await populate(db);
    const read = await getStoredCase(db, recId(1));
    expect(Object.keys(read ?? {}).sort()).toEqual(Object.keys(case1).sort());
  });
});

describe('operation markers (foundation only; orchestration is task 8.2)', () => {
  async function addMarker(db: PnssfDatabase, id: string): Promise<void> {
    await commit(db, ['operations'], (tx) => addOperationMarker(tx, marker(id)));
  }
  async function change(db: PnssfDatabase, id: string, next: OperationStatusChange): Promise<void> {
    await commit(db, ['operations'], (tx) => updateOperationStatus(tx, id, next));
  }

  it('a started marker is stored and found through by_status', async () => {
    const db = await fresh.open();
    await addMarker(db, 'op_1');
    await addMarker(db, 'op_2');
    expect(await getOperationMarker(db, 'op_1')).toEqual(marker('op_1'));
    expect(ids(await operationMarkersByStatus(db, 'started'), (m) => m.operationId)).toEqual([
      'op_1',
      'op_2',
    ]);
  });

  it('a new marker must be started, with no end time or cause', async () => {
    const db = await fresh.open();
    for (const bad of [
      marker('op_1', { status: 'committed' }),
      marker('op_1', { endedAt: '2026-11-02T14:06:00.000Z' }),
    ]) {
      const { tx, outcome } = openWrite(db, ['operations']);
      await expect(addOperationMarker(tx, bad)).rejects.toThrow("must have status 'started'");
      await outcome;
    }
    expect(await getOperationMarker(db, 'op_1')).toBeUndefined();
  });

  it('a duplicate marker identifier is refused', async () => {
    const db = await fresh.open();
    await addMarker(db, 'op_1');
    const { tx, outcome } = openWrite(db, ['operations']);
    await expect(
      addOperationMarker(tx, marker('op_1', { kind: 'screening-run' })),
    ).rejects.toMatchObject({
      name: 'ConstraintError',
    });
    expect(await outcome).toBe('aborted');
    expect(await getOperationMarker(db, 'op_1')).toEqual(marker('op_1'));
  });

  it.each<[string, OperationStatusChange, Record<string, unknown>]>([
    [
      'committed',
      { status: 'committed', endedAt: '2026-11-02T14:06:00.000Z' },
      { status: 'committed', endedAt: '2026-11-02T14:06:00.000Z' },
    ],
    [
      'failed',
      { status: 'failed', endedAt: '2026-11-02T14:06:00.000Z', failureCause: 'quota' },
      { status: 'failed', endedAt: '2026-11-02T14:06:00.000Z', failureCause: 'quota' },
    ],
    [
      'cancelled',
      { status: 'cancelled', endedAt: '2026-11-02T14:06:00.000Z', failureCause: 'cancelled' },
      { status: 'cancelled', endedAt: '2026-11-02T14:06:00.000Z', failureCause: 'cancelled' },
    ],
    ['acknowledged', { status: 'acknowledged' }, { status: 'acknowledged' }],
  ])(
    'started -> %s changes only the status fields and keeps identity, kind, start, and tab',
    async (_n, next, fields) => {
      const db = await fresh.open();
      await addMarker(db, 'op_1');
      await change(db, 'op_1', next);
      expect(await getOperationMarker(db, 'op_1')).toEqual({ ...marker('op_1'), ...fields });
      expect(await countAll(db)).toMatchObject({ operations: 1 });
      // Marker changes never change the Store_Revision (design 8.2).
      expect(await getMetaRecord(db, 'storeRevision')).toEqual({ key: 'storeRevision', value: 0 });
    },
  );

  it.each<OperationStatusChange>([
    { status: 'committed', endedAt: '2026-11-02T14:07:00.000Z' },
    { status: 'failed', endedAt: '2026-11-02T14:07:00.000Z', failureCause: 'unknown' },
    { status: 'acknowledged' },
  ])('a marker that is no longer started never changes again (%o)', async (next) => {
    const db = await fresh.open();
    await addMarker(db, 'op_1');
    await change(db, 'op_1', { status: 'committed', endedAt: '2026-11-02T14:06:00.000Z' });
    const before = await getOperationMarker(db, 'op_1');
    const { tx, outcome } = openWrite(db, ['operations']);
    await expect(updateOperationStatus(tx, 'op_1', next)).rejects.toThrow(
      "Only an operation marker with status 'started' can change status. Nothing was changed.",
    );
    await outcome;
    expect(await getOperationMarker(db, 'op_1')).toEqual(before);
  });

  it('refuses an unknown marker and any change outside the documented ones', async () => {
    const db = await fresh.open();
    await addMarker(db, 'op_1');
    const attempts: [string, unknown][] = [
      ['op_missing', { status: 'committed', endedAt: '2026-11-02T14:06:00.000Z' }],
      ['op_1', { status: 'started' }],
      ['op_1', { status: 'committed' }],
      ['op_1', { status: 'failed', endedAt: '2026-11-02T14:06:00.000Z', failureCause: 'invented' }],
      ['op_1', { status: 'failed', failureCause: 'quota' }],
      ['op_1', { status: 'deleted' }],
    ];
    for (const [id, next] of attempts) {
      const { tx, outcome } = openWrite(db, ['operations']);
      await expect(updateOperationStatus(tx, id, next as OperationStatusChange)).rejects.toThrow(
        'Nothing was changed.',
      );
      await outcome;
    }
    expect(await getOperationMarker(db, 'op_1')).toEqual(marker('op_1'));
    expect(await getOperationMarker(db, 'op_missing')).toBeUndefined();
  });
});

describe('local only', () => {
  it('no network API is called while writing and reading every domain', async () => {
    const fetchSpy = vi.fn();
    const xhrSpy = vi.fn();
    const socketSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', xhrSpy);
    vi.stubGlobal('WebSocket', socketSpy);
    const db = await fresh.open();
    await populate(db);
    await listStoredCases(db);
    await candidatePairsByPairKey(db, PK12);
    await listDecisionEntries(db);
    await listAiSuggestions(db);
    await listHumanDecisions(db);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
    expect(socketSpy).not.toHaveBeenCalled();
  });
});
