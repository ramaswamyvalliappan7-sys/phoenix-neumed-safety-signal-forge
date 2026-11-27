// Property-based tests for enumeratePairs and expectedPairCount (task 6.6; design 5.8,
// 5.10, Property 1). Record_IDs are generated as rec_<UUID v4> and as rec_<arbitrary
// Unicode>, so code-unit ordering is exercised. The expected pair set is built in this
// file by plain nested loops over the scope, never with the code under test, and the
// expected counts are written from the formulas n(n-1)/2 and k(k-1)/2 + k*m. Collections
// are kept to at most 40 records; the 500-record boundary is a separate unit test.
// fast-check prints the seed and the shrunk counterexample of any failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { enumeratePairs, expectedPairCount } from '../../src/core/screening/index.ts';
import type { RecordId, ScreeningScope } from '../../src/core/types.ts';

const NUM_RUNS = 500; // pure function (design, Testing Strategy)
const TIMEOUT_MS = 120_000;

const recordId = fc.oneof(
  fc.uuid({ version: 4 }).map((u) => `rec_${u}` as RecordId),
  fc.string({ unit: 'binary', maxLength: 6 }).map((s) => `rec_${s}` as RecordId),
);
const uniqueIds = (maxLength: number) => fc.uniqueArray(recordId, { maxLength });

/** Every required pair as "lower|higher", from nested loops over all ordered pairs. */
function requiredPairs(scope: ScreeningScope): string[] {
  const inFirst = new Set<string>(scope.kind === 'full' ? scope.ids : scope.newIds);
  const inSecond = new Set<string>(scope.kind === 'full' ? [] : scope.existingIds);
  const all = [...inFirst, ...inSecond];
  const out: string[] = [];
  for (const x of all) {
    for (const y of all) {
      if (!(x < y)) continue;
      const bothFirst = inFirst.has(x) && inFirst.has(y);
      const oneEach = (inFirst.has(x) && inSecond.has(y)) || (inSecond.has(x) && inFirst.has(y));
      if (bothFirst || oneEach) out.push(`${x}|${y}`);
    }
  }
  return out.sort();
}

function check(scope: ScreeningScope, expectedCount: number): void {
  const inScope = new Set<string>(
    scope.kind === 'full' ? scope.ids : [...scope.newIds, ...scope.existingIds],
  );
  const got = [...enumeratePairs(scope)];
  for (const [a, b] of got) {
    expect(a).not.toBe(b); // never a record with itself
    expect(a < b).toBe(true); // lower Record_ID first, as in makePairKey
    expect(inScope.has(a) && inScope.has(b)).toBe(true); // never outside the scope
  }
  const keys = got.map(([a, b]) => `${a}|${b}`);
  expect(new Set(keys).size).toBe(keys.length); // each pair exactly once
  expect([...keys].sort()).toEqual(requiredPairs(scope)); // every required pair, nothing else
  expect(keys).toHaveLength(expectedCount);
  expect(expectedPairCount(scope)).toBe(expectedCount);
}

describe('Property 1: Pair enumeration is exact', () => {
  // Feature: advanced-duplicate-screening, Property 1: Pair enumeration is exact
  // Validates: ADS-2.1, ADS-2.2, ADS-2.3, ADS-2.4, ADS-2.6
  it(
    'P1 (full scope): every unordered pair of n distinct records exactly once, n(n-1)/2 in total, for any input order',
    () => {
      fc.assert(
        fc.property(uniqueIds(40), fc.infiniteStream(fc.nat()), (ids, keysStream) => {
          const n = ids.length;
          const count = n < 2 ? 0 : (n * (n - 1)) / 2; // n(n-1)/2, written without a signed zero
          check({ kind: 'full', ids }, count);
          // Reversed and shuffled inputs give the same set.
          check({ kind: 'full', ids: [...ids].reverse() }, count);
          const sortKeys = [...keysStream.take(n)];
          const shuffled = ids
            .map((id, i) => ({ id, k: sortKeys[i] ?? 0, i }))
            .sort((x, y) => x.k - y.k || x.i - y.i)
            .map((x) => x.id);
          check({ kind: 'full', ids: shuffled }, count);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 1: Pair enumeration is exact
  // Validates: ADS-2.1, ADS-2.3, ADS-2.6
  it(
    'P1 (batch scope): every new-new and every new-by-existing pair exactly once, k(k-1)/2 + k*m in total',
    () => {
      fc.assert(
        fc.property(uniqueIds(40), fc.nat(), (ids, cut) => {
          const k = ids.length === 0 ? 0 : cut % (ids.length + 1);
          const m = ids.length - k;
          const scope: ScreeningScope = {
            kind: 'batch',
            newIds: ids.slice(0, k),
            existingIds: ids.slice(k),
          };
          check(scope, (k * (k - 1)) / 2 + k * m);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TIMEOUT_MS,
  );

  // Feature: advanced-duplicate-screening, Property 1: Pair enumeration is exact
  // (repeated Record_IDs are refused, so no record is paired with itself or counted twice).
  // Validates: ADS-2.3
  it('P1 (invalid scope): a repeated Record_ID anywhere in the scope is refused', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(recordId, { minLength: 1, maxLength: 20 }),
        fc.nat(),
        fc.nat(),
        fc.constantFrom('full', 'new', 'existing', 'across'),
        (ids, pick, cut, where) => {
          const dup = ids[pick % ids.length] as RecordId;
          const k = cut % (ids.length + 1);
          let scope: ScreeningScope;
          if (where === 'full') scope = { kind: 'full', ids: [...ids, dup] };
          else if (where === 'new')
            scope = { kind: 'batch', newIds: [...ids, dup], existingIds: [] };
          else if (where === 'existing')
            scope = { kind: 'batch', newIds: [], existingIds: [...ids, dup] };
          else
            scope = {
              kind: 'batch',
              newIds: ids.slice(0, k).concat(dup),
              existingIds: ids.slice(k).concat(dup),
            };
          expect(() => enumeratePairs(scope)).toThrow(RangeError);
          expect(() => expectedPairCount(scope)).toThrow(RangeError);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
