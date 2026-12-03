import type { SignalOutcome } from '../core/types.ts';
import { Badge, type BadgeTone } from './components/Badge.tsx';
import { OUTCOME_LABELS } from './comparison-labels.ts';

// Signal_Outcome indicator (UX refinement F7). The stored outcome is always shown as its text
// label and stored code, exactly as before; the tone and the icon shape only repeat that word
// (WCAG 1.4.1), so the outcome never depends on colour. The groups follow the Pair_Explanation
// sections: matches are supporting evidence, a Conflict or a difference is conflicting
// evidence, and blank, unknown, or non-comparable values were not compared. Nothing is
// computed from the outcome; the grouping only chooses how the stored word looks.

export type OutcomeKind = 'supporting' | 'conflict' | 'difference' | 'missing' | 'not-comparable';

const KIND: Readonly<Record<SignalOutcome, OutcomeKind>> = {
  Exact_Match: 'supporting',
  Approximate_Match: 'supporting',
  Conflict: 'conflict',
  No_Match: 'difference',
  Missing: 'missing',
  Unknown_Stated: 'missing',
  Not_Comparable: 'not-comparable',
};

const TONE: Readonly<Record<OutcomeKind, BadgeTone>> = {
  supporting: 'brand',
  conflict: 'error',
  difference: 'warning',
  missing: 'neutral',
  'not-comparable': 'neutral',
};

// Icon shapes (paths only): check, cross, not-equal sign, dash, and slash.
const ICON_PATH: Readonly<Record<OutcomeKind, string>> = {
  supporting: 'M3.5 8.5l3 3 6-7',
  conflict: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  difference: 'M3.5 6.5h9M3.5 10h9M10 3.5l-4 9',
  missing: 'M4 8.25h8',
  'not-comparable': 'M4.5 11.5l7-7',
};

export function outcomeKind(outcome: SignalOutcome): OutcomeKind {
  return KIND[outcome];
}

export function OutcomeBadge({
  outcome,
  showCode = true,
}: {
  outcome: SignalOutcome;
  /** Also show the stored code in brackets, as the full signal table does. */
  showCode?: boolean;
}) {
  const kind = KIND[outcome];
  return (
    <span data-outcome-kind={kind} className="inline-flex max-w-full">
      <Badge
        tone={TONE[kind]}
        icon={
          <svg
            width={14}
            height={14}
            viewBox="0 0 16 16"
            aria-hidden={true}
            focusable={false}
            className="shrink-0"
          >
            <path
              d={ICON_PATH[kind]}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        }
      >
        {showCode ? `${OUTCOME_LABELS[outcome]} (${outcome})` : OUTCOME_LABELS[outcome]}
      </Badge>
    </span>
  );
}
