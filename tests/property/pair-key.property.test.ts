// Property-based tests for identifiers and Pair_Keys (design 1, Property 3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isRecordId, makePairKey } from '../../src/core/ids.ts';
import type { RecordId } from '../../src/core/types.ts';
import { createSequentialIdGenerator } from '../support/fakes.ts';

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
  // (pair-key part; classifyRelationship is added in task 6.6).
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
