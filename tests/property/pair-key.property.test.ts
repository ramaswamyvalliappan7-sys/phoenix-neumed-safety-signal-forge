// Property-based tests for identifiers and Pair_Keys (design 1, Property 3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isRecordId, makePairKey } from '../../src/core/ids.ts';
import { classifyRelationship } from '../../src/core/screening/index.ts';
import type {
  BatchId,
  ComparableRecord,
  PairRelationship,
  RecordId,
} from '../../src/core/types.ts';
import { record } from '../support/compare-pair.ts';
import { createSequentialIdGenerator } from '../support/fakes.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 200;

const validRecordId = fc.uuid({ version: 4 }).map((uuid) => `rec_${uuid}` as RecordId);
// Arbitrary Unicode suffixes (including surrogate pairs) to exercise code-unit ordering.
const anyRecordIdString = fc.string({ unit: 'binary' }).map((s) => `rec_${s}` as RecordId);

describe('identifier validity', () => {
  // Validates: INT-3.11, ADS-1.2, ADS-19.1
  it('every rec_<UUID v4> passes the Record_ID format check', () => {
    fc.assert(
      fc.property(validRecordId, (id) => isRecordId(id)),
      { numRuns: NUM_RUNS },
    );
  });

  // Validates: INT-3.11, ADS-1.2
  it('the sequential fake IdGenerator only issues valid, distinct Record_IDs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 0xffff_ffff_0000 }),
        fc.integer({ min: 1, max: 50 }),
        (start, n) => {
          const ids = createSequentialIdGenerator(start);
          const issued = Array.from({ length: n }, () => ids.next('rec'));
          return issued.every(isRecordId) && new Set(issued).size === n;
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Pair_Key', () => {
  // Feature: advanced-duplicate-screening, Property 3: Pair keys and relationships are well defined
  // (pair-key part; the relationship part is in the Pair_Relationship block below).
  // Validates: ADS-2.3, ADS-2.5
  it('makePairKey(a, b) = makePairKey(b, a) for any two distinct Record_IDs', () => {
    fc.assert(
      fc.property(validRecordId, validRecordId, (a, b) => {
        fc.pre(a !== b);
        const key = makePairKey(a, b);
        expect(makePairKey(b, a)).toBe(key);
        const lower = a < b ? a : b;
        const higher = a < b ? b : a;
        expect(key).toBe(`${lower}|${higher}`);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: advanced-duplicate-screening, Property 3: Pair keys and relationships are well defined
  // (pair-key part, arbitrary Unicode identifiers to check code-unit ordering).
  // Validates: ADS-2.3
  it('is symmetric and orders by UTF-16 code units for arbitrary Unicode Record_IDs', () => {
    fc.assert(
      fc.property(anyRecordIdString, anyRecordIdString, (a, b) => {
        fc.pre(a !== b);
        const key = makePairKey(a, b);
        expect(makePairKey(b, a)).toBe(key);
        expect(key === `${a}|${b}` || key === `${b}|${a}`).toBe(true);
        const first = key === `${a}|${b}` ? a : b;
        const second = first === a ? b : a;
        expect(first < second).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Validates: ADS-2.3
  it('refuses identical Record_IDs', () => {
    fc.assert(
      fc.property(fc.oneof(validRecordId, anyRecordIdString), (id) => {
        expect(() => makePairKey(id, id)).toThrow('makePairKey requires two different Record_IDs.');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('Pair_Relationship', () => {
  const NUM_RUNS_RELATIONSHIP = 500; // pure function (design, Testing Strategy; task 6.6)
  const base = record(); // invented baseline record; only its identity fields are varied
  const BATCH_POOL: BatchId[] = [
    'bat_00000000-0000-4000-8000-0000000000c1',
    'bat_00000000-0000-4000-8000-0000000000c2',
  ];
  // Present (from a small pool, so equal values are common, or any UUID), null, a
  // legacy record without the property, or an empty value.
  const batchValue = fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom(...BATCH_POOL) },
    { weight: 2, arbitrary: fc.uuid({ version: 4 }).map((u) => `bat_${u}` as BatchId) },
    { weight: 2, arbitrary: fc.constant(null) },
    { weight: 1, arbitrary: fc.constant(undefined) },
    { weight: 1, arbitrary: fc.constant('' as BatchId) },
  );
  const caseReference = fc.constantFrom('SYN-0001', 'SYN-0002', 'syn-0001', '');
  const comparable = fc
    .record({ id: validRecordId, batch: batchValue, ref: caseReference })
    .map(({ id, batch, ref }) => {
      const r: Record<string, unknown> = {
        ...base,
        recordId: id,
        caseReference: ref,
        batchId: batch,
      };
      if (batch === undefined) delete r['batchId']; // legacy record: no Batch_ID at all
      return deepFreeze(r as unknown as ComparableRecord);
    });

  /** Oracle from design Property 3, written independently of classifyRelationship. */
  function expected(a: ComparableRecord, b: ComparableRecord): PairRelationship {
    const pa = typeof a.batchId === 'string' && a.batchId.length > 0;
    const pb = typeof b.batchId === 'string' && b.batchId.length > 0;
    if (pa && pb) return a.batchId === b.batchId ? 'Same_Batch' : 'Cross_Import';
    return 'Batch_Unknown';
  }

  // Feature: advanced-duplicate-screening, Property 3: Pair keys and relationships are well defined
  // (relationship part, added in task 6.6).
  // Validates: ADS-2.3, ADS-2.5
  it('classifyRelationship returns exactly one relationship from Batch_ID provenance, for either argument order', () => {
    const seen = new Set<PairRelationship>();
    fc.assert(
      fc.property(comparable, comparable, (a, b) => {
        const before = JSON.stringify([a, b]);
        const got = classifyRelationship(a, b);
        seen.add(got);
        expect(['Same_Batch', 'Cross_Import', 'Batch_Unknown']).toContain(got);
        expect(got).toBe(expected(a, b));
        expect(classifyRelationship(b, a)).toBe(got);
        expect(JSON.stringify([a, b])).toBe(before); // no Batch_ID filled in, nothing changed
      }),
      { numRuns: NUM_RUNS_RELATIONSHIP },
    );
    // All three relationships were generated.
    expect([...seen].sort()).toEqual(['Batch_Unknown', 'Cross_Import', 'Same_Batch']);
  });
});
