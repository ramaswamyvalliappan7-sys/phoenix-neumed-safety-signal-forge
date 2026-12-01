// Task 22.1: item identities and the existing-store index (design 9.2 step 9).
// Pure unit tests. All identifiers are invented and have the exact production shape.
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import {
  BACKUP_ITEM_TYPES,
  INDEX_ERROR_DUPLICATE,
  INDEX_ERROR_MALFORMED,
  STORE_OF_ITEM_TYPE,
  buildStoreSnapshotIndex,
  candidatePairIdentity,
  itemIdentity,
  itemIdentityIsWellFormed,
  type BackupStoreRows,
} from '../../../src/core/backup/index.ts';
import type { ItemType } from '../../../src/core/types.ts';
import {
  BAT1,
  CFG1,
  COM1,
  DEC1,
  FND1,
  PAIR1,
  REC1,
  REC2,
  REP1,
  RUN1,
  VAL1,
} from '../../support/backup-sections.ts';

const RUN2 = 'run_00000000-0000-4000-8000-000000000002';
function rows(): Record<ItemType, Record<string, unknown>[]> {
  return {
    batch: [{ batchId: BAT1, importedAt: '2026-11-02T14:05:09.123Z' }],
    case: [{ recordId: REC1 }, { recordId: REC2 }],
    importReport: [{ reportId: REP1 }],
    validationRun: [{ validationRunId: VAL1 }],
    finding: [{ findingId: FND1 }],
    screeningConfig: [{ configurationVersion: CFG1, config: {} }],
    screeningRun: [{ screeningRunId: RUN1 }],
    candidatePair: [{ runId: RUN1, pairKey: PAIR1, explanation: { notes: ['n'] } }],
    reviewerComment: [{ commentId: COM1 }],
    decisionEntry: [{ decisionEntryId: DEC1, recordedAt: '2026-11-02T14:05:09.123Z' }],
  };
}
const asRows = (r: Record<ItemType, unknown[]>): BackupStoreRows =>
  ({
    batches: r.batch,
    cases: r.case,
    importReports: r.importReport,
    validationRuns: r.validationRun,
    findings: r.finding,
    screeningConfigs: r.screeningConfig,
    screeningRuns: r.screeningRun,
    candidatePairs: r.candidatePair,
    reviewerComments: r.reviewerComment,
    decisionEntries: r.decisionEntry,
  }) as unknown as BackupStoreRows;

describe('the index of the existing store', () => {
  it('maps all ten item types to their stores and indexes each item by its identity', () => {
    expect(BACKUP_ITEM_TYPES).toHaveLength(10);
    expect(Object.keys(STORE_OF_ITEM_TYPE).sort()).toEqual([...BACKUP_ITEM_TYPES].sort());
    const index = buildStoreSnapshotIndex(asRows(rows()), 4);
    expect(index.storeRevision).toBe(4);
    for (const type of BACKUP_ITEM_TYPES) {
      const item = rows()[type][0];
      expect(index.canonicalById[type].get(itemIdentity(type, item) ?? '')).toBe(
        canonicalJson(item),
      );
    }
    expect(index.canonicalById.candidatePair.has(JSON.stringify([RUN1, PAIR1]))).toBe(true);
  });

  it('keeps the whole stored object, so a change in any nested field changes the text', () => {
    const a = buildStoreSnapshotIndex(asRows(rows()), 1);
    const changed = rows();
    (changed.candidatePair[0]?.explanation as { notes: string[] }).notes.push('x');
    const entry = changed.decisionEntry[0];
    if (entry !== undefined) entry.recordedAt = '2026-11-03T00:00:00.000Z';
    const b = buildStoreSnapshotIndex(asRows(changed), 1);
    const pairId = JSON.stringify([RUN1, PAIR1]);
    expect(a.canonicalById.candidatePair.get(pairId)).not.toBe(
      b.canonicalById.candidatePair.get(pairId),
    );
    expect(a.canonicalById.decisionEntry.get(DEC1)).not.toBe(
      b.canonicalById.decisionEntry.get(DEC1),
    );
  });

  it.each(BACKUP_ITEM_TYPES.map((t) => [t]))(
    'refuses a duplicate %s identity without overwriting',
    (type) => {
      const data = rows();
      const first = data[type][0] as Record<string, unknown>;
      data[type].push({ ...first, marker: 'second' });
      expect(() => buildStoreSnapshotIndex(asRows(data), 1)).toThrow(INDEX_ERROR_DUPLICATE);
      try {
        buildStoreSnapshotIndex(asRows(data), 1);
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toBe(INDEX_ERROR_DUPLICATE);
        expect(message).not.toContain(REC1);
      }
    },
  );

  it('keeps the same Pair_Key in different runs as two identities and refuses the same run twice', () => {
    const data = rows();
    data.candidatePair.push({ runId: RUN2, pairKey: PAIR1 });
    const index = buildStoreSnapshotIndex(asRows(data), 1);
    expect(index.canonicalById.candidatePair.size).toBe(2);
    data.candidatePair.push({ runId: RUN2, pairKey: PAIR1, listed: true });
    expect(() => buildStoreSnapshotIndex(asRows(data), 1)).toThrow(INDEX_ERROR_DUPLICATE);
  });

  it('has an unambiguous compound identity', () => {
    expect(candidatePairIdentity('a', 'b|c')).not.toBe(candidatePairIdentity('a|b', 'c'));
    expect(JSON.parse(candidatePairIdentity(RUN1, PAIR1))).toEqual([RUN1, PAIR1]);
  });

  it.each([
    ['an empty identifier', 'case', { recordId: '' }],
    ['a wrong prefix', 'case', { recordId: BAT1 }],
    ['a missing identifier', 'batch', {}],
    ['a number', 'comment', { commentId: 5 }],
    ['a free-text identifier', 'finding', { findingId: 'someone@example.org' }],
    ['a pair with a bad run', 'candidatePair', { runId: 'x', pairKey: PAIR1 }],
    ['a pair with an unordered key', 'candidatePair', { runId: RUN1, pairKey: `${REC2}|${REC1}` }],
  ] as const)('refuses %s with fixed text that carries no value', (_name, kind, item) => {
    const type = (kind === 'comment' ? 'reviewerComment' : kind) as ItemType;
    const data = rows();
    data[type] = [item];
    expect(itemIdentityIsWellFormed(type, item)).toBe(false);
    try {
      buildStoreSnapshotIndex(asRows(data), 1);
      throw new Error('expected a refusal');
    } catch (error) {
      expect((error as Error).message).toBe(INDEX_ERROR_MALFORMED);
    }
  });

  it('keeps a null revision as read and substitutes no default', () => {
    expect(buildStoreSnapshotIndex(asRows(rows()), null).storeRevision).toBeNull();
  });
});
