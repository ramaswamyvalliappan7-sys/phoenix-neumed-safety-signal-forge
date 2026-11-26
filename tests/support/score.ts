// Builders for scoring tests (task 6.4). Outcomes are written by hand for each test;
// expected numbers are computed by hand in the tests, never by calling the scoring code.
import { SIGNAL_IDS } from '../../src/core/config/index.ts';
import type { ScoredOutcome } from '../../src/core/screening/index.ts';
import type { SignalId, SignalOutcome } from '../../src/core/types.ts';

export type OutcomeSpec = SignalOutcome | [SignalOutcome, number];

const CREDIT_OF: Readonly<Partial<Record<SignalOutcome, number>>> = { Exact_Match: 1 };

/**
 * Nine outcomes in documented signal order. Each signal not named gets `rest`.
 * An Approximate_Match must be given with its credit, for example ['Approximate_Match', 0.6].
 */
export function outcomes(
  named: Partial<Record<SignalId, OutcomeSpec>>,
  rest: SignalOutcome = 'Missing',
): ScoredOutcome[] {
  return SIGNAL_IDS.map((signal) => {
    const spec = named[signal] ?? rest;
    if (Array.isArray(spec)) return { signal, outcome: spec[0], credit: spec[1] };
    if (spec === 'Approximate_Match') throw new Error('give the approximate credit');
    return { signal, outcome: spec, credit: CREDIT_OF[spec] ?? 0 };
  });
}

/** Contributions in tenths, in documented signal order, written as a plain list. */
export function contributionList(c: Readonly<Record<SignalId, number>>): number[] {
  return SIGNAL_IDS.map((id) => c[id]);
}
