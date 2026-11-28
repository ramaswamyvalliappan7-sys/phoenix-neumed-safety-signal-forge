import type { PairRelationship, SignalOutcome, SignalResult } from '../core/types.ts';
import { copy } from './copy.ts';

// Text labels of stored rule-output codes for the Comparison_View (task 11.5; ADS-9.3). They
// only name the stored code in words; nothing is decided or computed from them.

/** The text label of each Signal_Outcome (ADS-9.3), shown with the stored code. */
export const OUTCOME_LABELS: Readonly<Record<SignalOutcome, string>> = Object.freeze({
  Exact_Match: copy.comparisonOutcomeExact,
  Approximate_Match: copy.comparisonOutcomeApproximate,
  Conflict: copy.comparisonOutcomeConflict,
  No_Match: copy.comparisonOutcomeDiffers,
  Missing: copy.comparisonOutcomeBlank,
  Unknown_Stated: copy.comparisonOutcomeUnknown,
  Not_Comparable: copy.comparisonOutcomeNotComparable,
});

/** The plain-language name of each stored comparison method (ADS-4.7). */
export const METHOD_LABELS: Readonly<Record<SignalResult['method'], string>> = Object.freeze({
  exact: copy.comparisonMethodExact,
  levenshtein: copy.comparisonMethodLevenshtein,
  jaccard: copy.comparisonMethodJaccard,
  'date-tolerance': copy.comparisonMethodDateTolerance,
  'age-group': copy.comparisonMethodAgeGroup,
  'controlled-value': copy.comparisonMethodControlledValue,
  composite: copy.comparisonMethodComposite,
});

export const RELATIONSHIP_LABELS: Readonly<Record<PairRelationship, string>> = Object.freeze({
  Same_Batch: copy.candidateRelationshipSameBatch,
  Cross_Import: copy.candidateRelationshipCrossImport,
  Batch_Unknown: copy.candidateRelationshipBatchUnknown,
});
