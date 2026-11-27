// Unit tests for enumeratePairs, expectedPairCount, and classifyRelationship (task 6.6;
// design 5.7, 5.8, 5.10, Property 3; ADS-2.1 to ADS-2.6). Every value is invented.
// Expected pairs and counts are written by hand or counted with plain nested loops in
// this file, never with the code under test.
import { describe, expect, it } from 'vitest';
import {
  classifyRelationship,
  enumeratePairs,
  expectedPairCount,
} from '../../../src/core/screening/index.ts';
import type {
  BatchId,
  ComparableRecord,
  RecordId,
  ScreeningScope,
} from '../../../src/core/types.ts';
import {
  BATCH_1,
  BATCH_2,
  listedRanked,
  recId,
  recIds,
  screenAll,
} from '../../support/candidate.ts';
import { cfg, record } from '../../support/compare-pair.ts';
import { deepFreeze } from '../../support/stored-case.ts';

const TIMEOUT_MS = 120_000;

function keys(scope: ScreeningScope): string[] {
  return [...enumeratePairs(scope)].map(([a, b]) => `${a}|${b}`);
}

/** Every 2-element subset of ids as "lower|higher", by plain nested loops. */
function handPairs(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = 0; j < ids.length; j += 1) {
      const x = ids[i] as string;
      const y = ids[j] as string;
      if (x < y) out.push(`${x}|${y}`);
    }
  }
  return out.sort();
}

describe('enumeratePairs and expectedPairCount: full scope (ADS-2.2, ADS-2.3, ADS-2.6)', () => {
  const [r1, r2, r3] = recIds(3) as [RecordId, RecordId, RecordId];

  it('gives no pair for 0 or 1 records', () => {
    expect(keys({ kind: 'full', ids: [] })).toEqual([]);
    expect(expectedPairCount({ kind: 'full', ids: [] })).toBe(0);
    expect(keys({ kind: 'full', ids: [r1] })).toEqual([]);
    expect(expectedPairCount({ kind: 'full', ids: [r1] })).toBe(0);
  });

  it('gives exactly one pair for 2 records, in Pair_Key order whatever the input order', () => {
    expect([...enumeratePairs({ kind: 'full', ids: [r1, r2] })]).toEqual([[r1, r2]]);
    expect([...enumeratePairs({ kind: 'full', ids: [r2, r1] })]).toEqual([[r1, r2]]);
    expect(expectedPairCount({ kind: 'full', ids: [r2, r1] })).toBe(1);
  });

  it('gives the three pairs of 3 records, in the documented position order', () => {
    expect(keys({ kind: 'full', ids: [r1, r2, r3] })).toEqual([
      `${r1}|${r2}`,
      `${r1}|${r3}`,
      `${r2}|${r3}`,
    ]);
    // Positions (0,1), (0,2), (1,2) of [r3, r1, r2]; each pair written lower first.
    expect(keys({ kind: 'full', ids: [r3, r1, r2] })).toEqual([
      `${r1}|${r3}`,
      `${r2}|${r3}`,
      `${r1}|${r2}`,
    ]);
    expect(expectedPairCount({ kind: 'full', ids: [r1, r2, r3] })).toBe(3);
  });

  it.each([
    [5, 10],
    [20, 190],
  ])('gives exactly the %i-record set of %i unordered pairs', (n, count) => {
    const ids = recIds(n);
    const got = keys({ kind: 'full', ids });
    expect(got).toHaveLength(count);
    expect(new Set(got).size).toBe(count);
    expect([...got].sort()).toEqual(handPairs(ids));
    expect(expectedPairCount({ kind: 'full', ids })).toBe(count);
  });

  it(
    'gives exactly 124,750 distinct, canonical pairs for 500 records (design 5.10)',
    () => {
      const ids = recIds(500);
      const seen = new Set<string>();
      let count = 0;
      for (const [a, b] of enumeratePairs({ kind: 'full', ids })) {
        count += 1;
        expect(a < b).toBe(true); // never a self-pair, always lower first
        seen.add(`${a}|${b}`);
      }
      expect(count).toBe(124_750);
      expect(seen.size).toBe(124_750);
      expect(expectedPairCount({ kind: 'full', ids })).toBe(124_750);
      // Every hand-made pair is present.
      for (let i = 0; i < 500; i += 1) {
        for (let j = i + 1; j < 500; j += 1) {
          if (!seen.has(`${ids[i] as string}|${ids[j] as string}`)) {
            throw new Error(`missing pair ${i}, ${j}`);
          }
        }
      }
      // The reversed input gives the same set.
      const reversed = new Set(keys({ kind: 'full', ids: [...ids].reverse() }));
      expect(reversed.size).toBe(124_750);
      for (const k of reversed) {
        if (!seen.has(k)) throw new Error(`reversed input gave ${k}`);
      }
    },
    TIMEOUT_MS,
  );

  it('gives the same Pair_Key set for reversed and permuted inputs, without repeats', () => {
    const ids = recIds(7);
    const expected = handPairs(ids);
    for (const order of [
      ids,
      [...ids].reverse(),
      [ids[3], ids[0], ids[6], ids[2], ids[5], ids[1], ids[4]],
    ]) {
      const got = keys({ kind: 'full', ids: order as RecordId[] });
      expect(new Set(got).size).toBe(got.length);
      expect([...got].sort()).toEqual(expected);
    }
  });

  it('orders by UTF-16 code units, not locale (makePairKey rule)', () => {
    const upper = 'rec_B' as RecordId; // "B" (0x42) sorts before "a" (0x61) in code units
    const lower = 'rec_a' as RecordId;
    expect([...enumeratePairs({ kind: 'full', ids: [lower, upper] })]).toEqual([[upper, lower]]);
  });

  it('can be iterated again with the same result and keeps no link to the input array', () => {
    const ids = recIds(4);
    const pairs = enumeratePairs({ kind: 'full', ids });
    const first = [...pairs];
    ids.push(recId(99)); // changing the caller's array afterwards changes nothing
    expect([...pairs]).toEqual(first);
    expect(first).toHaveLength(6);
  });

  it('does not change a frozen scope', () => {
    const scope = deepFreeze<ScreeningScope>({ kind: 'full', ids: recIds(4) });
    const before = JSON.stringify(scope);
    expect(keys(scope)).toHaveLength(6);
    expect(expectedPairCount(scope)).toBe(6);
    expect(JSON.stringify(scope)).toBe(before);
  });
});

describe('enumeratePairs and expectedPairCount: batch scope (ADS-2.1)', () => {
  const ids = recIds(5);
  const [n1, n2, e1, e2, e3] = ids as [RecordId, RecordId, RecordId, RecordId, RecordId];

  it('gives every new-new pair, then every new-by-existing pair, and no existing-existing pair', () => {
    const scope: ScreeningScope = { kind: 'batch', newIds: [n1, n2], existingIds: [e1, e2, e3] };
    expect(keys(scope)).toEqual([
      `${n1}|${n2}`,
      `${n1}|${e1}`,
      `${n1}|${e2}`,
      `${n1}|${e3}`,
      `${n2}|${e1}`,
      `${n2}|${e2}`,
      `${n2}|${e3}`,
    ]);
    // k(k-1)/2 + k*m = 1 + 6
    expect(expectedPairCount(scope)).toBe(7);
  });

  it('writes each new-by-existing pair lower Record_ID first', () => {
    const scope: ScreeningScope = { kind: 'batch', newIds: [e3], existingIds: [n1] };
    expect([...enumeratePairs(scope)]).toEqual([[n1, e3]]);
  });

  it.each([
    [0, 5, 0],
    [3, 0, 3],
    [1, 4, 4],
    [0, 0, 0],
  ])('k=%i new and m=%i existing records give %i pairs', (k, m, count) => {
    const all = recIds(k + m);
    const scope: ScreeningScope = {
      kind: 'batch',
      newIds: all.slice(0, k),
      existingIds: all.slice(k),
    };
    expect(keys(scope)).toHaveLength(count);
    expect(expectedPairCount(scope)).toBe(count);
  });
});

describe('enumeratePairs and expectedPairCount: invalid scopes', () => {
  const [a, b, c] = recIds(3) as [RecordId, RecordId, RecordId];
  const bad: [string, ScreeningScope][] = [
    ['a repeated Record_ID in a full scope', { kind: 'full', ids: [a, b, a] }],
    ['a repeated new Record_ID', { kind: 'batch', newIds: [a, a], existingIds: [b] }],
    ['a repeated existing Record_ID', { kind: 'batch', newIds: [a], existingIds: [b, c, b] }],
    ['a Record_ID both new and existing', { kind: 'batch', newIds: [a, b], existingIds: [b] }],
  ];

  it.each(bad)('refuses %s, before any pair is produced', (_name, scope) => {
    expect(() => enumeratePairs(scope)).toThrow(RangeError);
    expect(() => enumeratePairs(scope)).toThrow('more than once');
    expect(() => expectedPairCount(scope)).toThrow('more than once');
  });

  it('refuses an empty Record_ID', () => {
    const scope: ScreeningScope = { kind: 'full', ids: [a, '' as RecordId] };
    expect(() => enumeratePairs(scope)).toThrow('empty or non-text Record_ID');
    expect(() => expectedPairCount(scope)).toThrow('empty or non-text Record_ID');
  });
});

describe('records that share a Case_Reference are separate records (ADS-2.4; task 6.6 done-when)', () => {
  it(
    'enumerates, compares, and lists every pair of three records with the same Case_Reference',
    () => {
      const [x, y, z] = recIds(3) as [RecordId, RecordId, RecordId];
      // Same Case_Reference, otherwise different invented content.
      const records = [
        record({ case_reference: 'SYN-0001' }, x),
        record({ case_reference: 'SYN-0001', patient_sex: 'male', suspect_1_name: 'Corvamib' }, y),
        record({ case_reference: 'SYN-0001', patient_age: '70', event_1_term: 'Headache' }, z),
      ];
      expect(keys({ kind: 'full', ids: [x, y, z] })).toEqual([
        `${x}|${y}`,
        `${x}|${z}`,
        `${y}|${z}`,
      ]);
      const all = screenAll(records, cfg);
      expect(all.map((p) => p.pairKey)).toEqual([`${x}|${y}`, `${x}|${z}`, `${y}|${z}`]);
      // A shared reference lists each pair (decideListing, task 6.4) but merges nothing.
      expect(all.every((p) => p.sharedReference && p.listed)).toBe(true);
      expect(listedRanked(records, cfg)).toHaveLength(3);
    },
    TIMEOUT_MS,
  );

  it(
    'enumerates records whose ages, sex, products, events, and dates all disagree',
    () => {
      const [x, y] = recIds(2) as [RecordId, RecordId];
      const records = [
        record({}, x),
        record(
          {
            case_reference: 'SYN-0999',
            patient_age: '70',
            patient_sex: 'male',
            suspect_1_name: 'Corvamib',
            event_1_term: 'Headache',
            event_1_onset_date: '2026-09-30',
          },
          y,
        ),
      ];
      const all = screenAll(records, cfg);
      expect(all).toHaveLength(1);
      expect(all[0]?.pairKey).toBe(`${x}|${y}`);
    },
    TIMEOUT_MS,
  );
});

describe('classifyRelationship (design Property 3; ADS-2.5)', () => {
  const base = record();
  const [x, y] = recIds(2) as [RecordId, RecordId];
  function withBatch(
    id: RecordId,
    batchId: BatchId | null,
    caseReference = 'SYN-0001',
  ): ComparableRecord {
    return { ...base, recordId: id, caseReference, batchId };
  }

  it('is Same_Batch when both Batch_IDs are present and equal', () => {
    expect(classifyRelationship(withBatch(x, BATCH_1), withBatch(y, BATCH_1))).toBe('Same_Batch');
  });

  it('is Cross_Import when both Batch_IDs are present and different', () => {
    expect(classifyRelationship(withBatch(x, BATCH_1), withBatch(y, BATCH_2))).toBe('Cross_Import');
  });

  it('is Batch_Unknown when either or both Batch_IDs are absent, including legacy records', () => {
    expect(classifyRelationship(withBatch(x, null), withBatch(y, BATCH_1))).toBe('Batch_Unknown');
    expect(classifyRelationship(withBatch(x, BATCH_1), withBatch(y, null))).toBe('Batch_Unknown');
    expect(classifyRelationship(withBatch(x, null), withBatch(y, null))).toBe('Batch_Unknown');
    // A legacy record with no batchId property at all, and one with an empty value.
    const legacy: Partial<ComparableRecord> = withBatch(x, BATCH_1);
    delete legacy.batchId;
    expect(classifyRelationship(legacy as ComparableRecord, withBatch(y, BATCH_1))).toBe(
      'Batch_Unknown',
    );
    const empty = { ...withBatch(x, BATCH_1), batchId: '' as BatchId };
    expect(classifyRelationship(empty, { ...withBatch(y, BATCH_1), batchId: '' as BatchId })).toBe(
      'Batch_Unknown',
    );
  });

  it('gives the same result for either argument order', () => {
    const cases: [BatchId | null, BatchId | null][] = [
      [BATCH_1, BATCH_1],
      [BATCH_1, BATCH_2],
      [BATCH_1, null],
      [null, null],
    ];
    for (const [p, q] of cases) {
      expect(classifyRelationship(withBatch(x, p), withBatch(y, q))).toBe(
        classifyRelationship(withBatch(y, q), withBatch(x, p)),
      );
    }
  });

  it('uses Batch_ID provenance only, never the Case_Reference or case content', () => {
    // Same Case_Reference, different batches: Cross_Import.
    expect(
      classifyRelationship(withBatch(x, BATCH_1, 'SYN-0001'), withBatch(y, BATCH_2, 'SYN-0001')),
    ).toBe('Cross_Import');
    // Different Case_References and different content, same batch: Same_Batch.
    const other = {
      ...record({ patient_sex: 'male', patient_age: '70' }),
      recordId: y,
      batchId: BATCH_1,
    };
    expect(
      classifyRelationship(withBatch(x, BATCH_1, 'SYN-0001'), {
        ...other,
        caseReference: 'SYN-0777',
      }),
    ).toBe('Same_Batch');
    // Same Case_Reference and content, missing provenance: Batch_Unknown.
    expect(classifyRelationship(withBatch(x, null), withBatch(y, null))).toBe('Batch_Unknown');
  });

  it('never fills in a missing Batch_ID and changes neither record', () => {
    const a = deepFreeze(withBatch(x, null));
    const b = deepFreeze(withBatch(y, BATCH_1));
    const before = [JSON.stringify(a), JSON.stringify(b)];
    expect(classifyRelationship(a, b)).toBe('Batch_Unknown');
    expect(a.batchId).toBeNull();
    expect([JSON.stringify(a), JSON.stringify(b)]).toEqual(before);
  });

  it('labels each screened pair with its relationship', () => {
    const [r1, r2, r3] = recIds(3) as [RecordId, RecordId, RecordId];
    const records = [withBatch(r1, BATCH_1), withBatch(r2, BATCH_1), withBatch(r3, null)];
    const all = screenAll(records, cfg);
    expect(all.map((p) => [p.pairKey, p.relationship])).toEqual([
      [`${r1}|${r2}`, 'Same_Batch'],
      [`${r1}|${r3}`, 'Batch_Unknown'],
      [`${r2}|${r3}`, 'Batch_Unknown'],
    ]);
  });
});
