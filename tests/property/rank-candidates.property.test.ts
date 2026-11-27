// Property-based tests for rankCandidates and summarizeCandidate (task 6.6; design 5.4,
// Properties 22 and 24). Scores and coverages are drawn often from a few values, so
// exact ties on one, two, and three criteria are common. The expected order is checked
// with a strict "ranks before" relation written in this file from design 5.4, and the
// expected summary with a selection oracle written in this file; neither calls the code
// under test. fast-check prints the seed and the shrunk counterexample of any failure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rankCandidates, summarizeCandidate } from '../../src/core/screening/index.ts';
import type { CandidatePair, RecordId, SignalId, SignalOutcome } from '../../src/core/types.ts';
import { rankable } from '../support/candidate.ts';
import { ID_HIGH, ID_LOW } from '../support/compare-pair.ts';
import { ORDER, signalResults } from '../support/explain.ts';
import type { OutcomeSpec } from '../support/score.ts';
import { deepFreeze } from '../support/stored-case.ts';

const NUM_RUNS = 500; // pure functions (design, Testing Strategy)
const TIMEOUT_MS = 120_000;

const recordId = fc.oneof(
  fc.uuid({ version: 4 }).map((u) => `rec_${u}` as RecordId),
  fc.string({ unit: 'binary', maxLength: 4 }).map((s) => `rec_${s}` as RecordId),
);
const similarity = fc.oneof(
  fc.constantFrom(0, 150, 400, 748, 1000),
  fc.integer({ min: 0, max: 1000 }),
);
const coverage = fc.oneof(fc.constantFrom(0, 50, 100), fc.integer({ min: 0, max: 100 }));

/** Distinct pairs over up to 10 records, each with generated ranking fields and metadata. */
const candidateSet = fc
  .uniqueArray(recordId, { maxLength: 10 })
  .chain((ids) => {
    const all: [RecordId, RecordId][] = [];
    for (const x of ids) for (const y of ids) if (x < y) all.push([x, y]);
    return fc.subarray(all);
  })
  .chain((chosen) =>
    fc.tuple(
      fc.constant(chosen),
      fc.array(fc.tuple(similarity, coverage, fc.boolean()), {
        minLength: chosen.length,
        maxLength: chosen.length,
      }),
      fc.array(fc.nat(), { minLength: chosen.length, maxLength: chosen.length }),
    ),
  )
  .map(([chosen, fields, shuffleKeys]) => {
    const pairs = chosen.map(([lower, higher], i) => {
      const [s, c, retained] = fields[i] as [number, number, boolean];
      return deepFreeze(
        rankable(lower, higher, s, c, { conflictRetention: retained, band: `band-${String(i)}` }),
      );
    });
    return { pairs, shuffleKeys };
  });

/** True when x must rank strictly before y (design 5.4; ADS-7.2). */
function ranksBefore(x: CandidatePair, y: CandidatePair): boolean {
  const xs = x.score.similarityTenths;
  const ys = y.score.similarityTenths;
  if (xs > ys) return true;
  if (xs < ys) return false;
  if (x.score.coverage > y.score.coverage) return true;
  if (x.score.coverage < y.score.coverage) return false;
  if (x.lowerId < y.lowerId) return true;
  if (x.lowerId > y.lowerId) return false;
  return x.higherId < y.higherId;
}

describe('Property 22: Ranking is a total, documented order', () => {
  // Feature: advanced-duplicate-screening, Property 22: Ranking is a total, documented order
  // Validates: ADS-7.2
  it(
    'P22: rankCandidates returns a permutation sorted by score, coverage, lower and higher Record_ID, whatever the input order',
    () => {
      let ties = 0;
      fc.assert(
        fc.property(candidateSet, ({ pairs, shuffleKeys }) => {
          const ranked = rankCandidates(pairs);
          // A permutation of the input: same objects, none added or removed, input unchanged.
          expect(ranked).toHaveLength(pairs.length);
          expect(new Set(ranked)).toEqual(new Set(pairs));
          // Every earlier pair ranks strictly before every later pair (total, transitive order).
          for (let i = 0; i < ranked.length; i += 1) {
            for (let j = i + 1; j < ranked.length; j += 1) {
              const x = ranked[i] as CandidatePair;
              const y = ranked[j] as CandidatePair;
              expect(ranksBefore(x, y)).toBe(true);
              expect(ranksBefore(y, x)).toBe(false);
              if (x.score.similarityTenths === y.score.similarityTenths) ties += 1;
            }
          }
          // Independent of input order: reversed and shuffled inputs give the same order.
          const keysOf = (list: readonly CandidatePair[]) => list.map((p) => p.pairKey);
          expect(keysOf(rankCandidates([...pairs].reverse()))).toEqual(keysOf(ranked));
          const shuffled = pairs
            .map((p, i) => ({ p, k: shuffleKeys[i] ?? 0, i }))
            .sort((a, b) => a.k - b.k || b.i - a.i)
            .map((x) => x.p);
          expect(keysOf(rankCandidates(shuffled))).toEqual(keysOf(ranked));
        }),
        { numRuns: NUM_RUNS },
      );
      expect(ties).toBeGreaterThan(0); // score ties were generated, so tie-breaks were tested
    },
    TIMEOUT_MS,
  );
});

const SUPPORT_TENTHS = fc.oneof(
  fc.constantFrom(36, 60, 72, 100, 120, 200),
  fc.integer({ min: 1, max: 1000 }),
);
const CONFLICT_SIGNALS_HERE: readonly SignalId[] = ['ageGroup', 'sex', 'onsetDate']; // design 5.1

const outcomeFor = (signal: SignalId): fc.Arbitrary<SignalOutcome> =>
  fc.constantFrom<SignalOutcome>(
    'Exact_Match',
    'Approximate_Match',
    'No_Match',
    'Missing',
    'Unknown_Stated',
    'Not_Comparable',
    ...(CONFLICT_SIGNALS_HERE.includes(signal) ? (['Conflict', 'Conflict'] as const) : []),
  );

const summaryCase = fc
  .tuple(...ORDER.map((s) => outcomeFor(s)))
  .chain((outs) =>
    fc.tuple(
      fc.constant(outs),
      fc.tuple(
        ...outs.map((o) =>
          o === 'Exact_Match' || o === 'Approximate_Match'
            ? SUPPORT_TENTHS
            : o === 'Conflict'
              ? fc.constantFrom(0, -50, -100, -150)
              : fc.constant(0),
        ),
      ),
    ),
  );

describe('Property 24: Candidate summary content', () => {
  // Feature: advanced-duplicate-screening, Property 24: Candidate summary content
  // Validates: ADS-7.4
  it(
    'P24: the summary holds the three largest positive Field_Contributions (ties by signal order) and every Conflict',
    () => {
      const branches = { threeOrMore: 0, fewer: 0, conflicts: 0, tieAtCut: 0 };
      fc.assert(
        fc.property(summaryCase, ([outs, tenths]) => {
          const named: Partial<Record<SignalId, OutcomeSpec>> = {};
          const contributions = {} as Record<SignalId, number>;
          ORDER.forEach((signal, i) => {
            const o = outs[i] as SignalOutcome;
            named[signal] = o === 'Approximate_Match' ? ['Approximate_Match', 0.6] : o;
            contributions[signal] = tenths[i] as number;
          });
          const base = rankable(ID_LOW, ID_HIGH, 0, 0);
          const input = deepFreeze({
            pairKey: base.pairKey,
            signals: signalResults(named),
            score: { ...base.score, contributionsTenths: contributions },
          });
          const summary = summarizeCandidate(input);

          // Oracle: repeatedly take the largest remaining positive, earliest signal on ties.
          const pool = ORDER.map((signal, i) => ({ signal, i, t: tenths[i] as number })).filter(
            (x) => x.t > 0,
          );
          const top: { signal: SignalId; outcome: SignalOutcome; contributionTenths: number }[] =
            [];
          while (top.length < 3 && pool.length > 0) {
            let best = 0;
            for (let j = 1; j < pool.length; j += 1) {
              const c = pool[j] as (typeof pool)[number];
              const b = pool[best] as (typeof pool)[number];
              if (c.t > b.t || (c.t === b.t && c.i < b.i)) best = j;
            }
            const [x] = pool.splice(best, 1) as [(typeof pool)[number]];
            top.push({
              signal: x.signal,
              outcome: outs[x.i] as SignalOutcome,
              contributionTenths: x.t,
            });
          }
          const conflicts = ORDER.flatMap((signal, i) =>
            outs[i] === 'Conflict'
              ? [{ signal, outcome: 'Conflict' as const, contributionTenths: tenths[i] as number }]
              : [],
          );
          expect(summary).toEqual({
            label: 'Rule output',
            pairKey: base.pairKey,
            largestPositive: top,
            conflicts,
          });

          const positives = tenths.filter((t) => t > 0);
          if (positives.length >= 3) branches.threeOrMore += 1;
          else branches.fewer += 1;
          if (conflicts.length > 0) branches.conflicts += 1;
          const sorted = [...positives].sort((a, b) => b - a);
          if (sorted.length > 3 && sorted[2] === sorted[3]) branches.tieAtCut += 1;
        }),
        { numRuns: NUM_RUNS },
      );
      expect(branches.threeOrMore).toBeGreaterThan(0);
      expect(branches.fewer).toBeGreaterThan(0);
      expect(branches.conflicts).toBeGreaterThan(0);
      expect(branches.tieAtCut).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});
