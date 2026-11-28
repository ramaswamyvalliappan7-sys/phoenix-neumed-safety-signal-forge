// Task 11.6: chronologicalEntries orders every Decision_Entry of all Pair_Keys with the
// accepted historyFor order (recordedAt ascending, then Decision_Entry_ID ascending) and
// leaves historyFor and currentDisposition unchanged (design 7; ADS-11.5, ADS-11.6).
// All values are invented.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  chronologicalEntries,
  currentDisposition,
  historyFor,
} from '../../../src/core/decisions/index.ts';
import type { DecisionEntry } from '../../../src/core/types.ts';
import { PAIR_1, PAIR_2, decId, decisionEntry } from '../../support/decision.ts';

const T1 = '2026-11-04T10:00:00.000Z';
const T2 = '2026-11-04T10:00:01.000Z';
const T3 = '2026-11-04T10:00:02Z';

function ids(entries: DecisionEntry[]): string[] {
  return entries.map((e) => e.decisionEntryId);
}

describe('chronologicalEntries', () => {
  const a = decisionEntry({ decisionEntryId: decId(5), pairKey: PAIR_1, recordedAt: T2 });
  const b = decisionEntry({ decisionEntryId: decId(9), pairKey: PAIR_2, recordedAt: T1 });
  const c = decisionEntry({ decisionEntryId: decId(2), pairKey: PAIR_1, recordedAt: T3 });
  const tieHigh = decisionEntry({ decisionEntryId: decId(8), pairKey: PAIR_2, recordedAt: T2 });
  const tieLow = decisionEntry({ decisionEntryId: decId(3), pairKey: PAIR_1, recordedAt: T2 });

  it('keeps every entry of every Pair_Key, sorted by recordedAt ascending', () => {
    const out = chronologicalEntries([a, c, b]);
    expect(ids(out)).toEqual([decId(9), decId(5), decId(2)]);
    expect(new Set(out)).toEqual(new Set([a, b, c]));
  });

  it('orders equal timestamps by Decision_Entry_ID ascending, whatever the input order', () => {
    expect(ids(chronologicalEntries([tieHigh, a, tieLow]))).toEqual([decId(3), decId(5), decId(8)]);
    expect(ids(chronologicalEntries([tieLow, tieHigh, a]))).toEqual([decId(3), decId(5), decId(8)]);
  });

  it('compares times, not text: an entry without milliseconds sorts by its instant', () => {
    const early = decisionEntry({ decisionEntryId: decId(20), recordedAt: '2026-11-04T10:00:00Z' });
    const late = decisionEntry({ decisionEntryId: decId(1), recordedAt: '2026-11-04T10:00:00.5Z' });
    expect(ids(chronologicalEntries([late, early]))).toEqual([decId(20), decId(1)]);
  });

  it('returns a new array of the same entry objects and changes neither input nor entries', () => {
    const input = [c, a, b];
    const snapshot = structuredClone(input);
    const out = chronologicalEntries(input);
    expect(out).not.toBe(input);
    expect(input).toEqual(snapshot);
    expect(ids(input)).toEqual([decId(2), decId(5), decId(9)]);
    for (const entry of out) expect(input).toContain(entry);
  });

  it('refuses an entry whose recordedAt is not a UTC ISO 8601 timestamp', () => {
    expect(() =>
      chronologicalEntries([decisionEntry({ recordedAt: 'yesterday' as never })]),
    ).toThrow(RangeError);
  });

  it('agrees with historyFor and currentDisposition for each Pair_Key', () => {
    const entry = fc
      .record({
        n: fc.integer({ min: 1, max: 40 }),
        second: fc.integer({ min: 0, max: 3 }),
        pair: fc.constantFrom(PAIR_1, PAIR_2),
      })
      .map(({ n, second, pair }) =>
        decisionEntry({
          decisionEntryId: decId(n),
          pairKey: pair,
          recordedAt: `2026-11-04T10:00:0${String(second)}.000Z`,
        }),
      );
    fc.assert(
      fc.property(
        fc.uniqueArray(entry, { selector: (e) => e.decisionEntryId, maxLength: 12 }),
        (list) => {
          const out = chronologicalEntries(list);
          expect(out).toHaveLength(list.length);
          for (const key of [PAIR_1, PAIR_2]) {
            const history = historyFor(key, list);
            expect(out.filter((e) => e.pairKey === key)).toEqual(history);
            expect(currentDisposition(list.filter((e) => e.pairKey === key))).toBe(history.at(-1));
          }
          expect(currentDisposition(list)).toBe(out.at(-1));
        },
      ),
      { numRuns: 200 },
    );
  });
});
