// Builders for task 7.1 tests (Review_Dispositions, Decision_History, evidence changes).
// Every value is invented: fictional reviewer identities, short invented case references,
// and synthetic rationale text. No real person, organisation, or case is described.
import { NORMALIZATION_VERSION, SCREENER_VERSION } from '../../src/core/types.ts';
import type {
  CandidatePairSnapshot,
  DecisionEntry,
  DecisionEntryId,
  PairKey,
  SignalId,
  SignalOutcome,
  SignalResult,
} from '../../src/core/types.ts';
import { CFG_VERSION, RUN_A, recId } from './candidate.ts';

/** The nine signals, written out independently of SIGNAL_IDS, in documented order. */
export const NINE_SIGNALS: readonly SignalId[] = [
  'caseReference',
  'ageGroup',
  'sex',
  'suspectProducts',
  'eventTerms',
  'onsetDate',
  'otherDates',
  'reporterContext',
  'narrative',
];

/** The seven Signal_Outcomes, written out independently of the code under test. */
export const SEVEN_OUTCOMES: readonly SignalOutcome[] = [
  'Exact_Match',
  'Approximate_Match',
  'Conflict',
  'No_Match',
  'Missing',
  'Unknown_Stated',
  'Not_Comparable',
];

/** Plain-language signal names of design 5.9, written out for test oracles. */
export const SIGNAL_NAMES: Readonly<Record<SignalId, string>> = {
  caseReference: 'Case reference',
  ageGroup: 'Patient age group',
  sex: 'Patient sex',
  suspectProducts: 'Suspect products',
  eventTerms: 'Event terms',
  onsetDate: 'Onset date',
  otherDates: 'Other dates',
  reporterContext: 'Reporter context',
  narrative: 'Narrative',
};

export const CFG_OTHER = 'cfg_fedcba9876543210' as const;

/** Decision_Entry_ID number n as `dec_00000000-0000-4000-8000-<n as 12 hex digits>`. */
export function decId(n: number): DecisionEntryId {
  return `dec_00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export const PAIR_1: PairKey = `${recId(1)}|${recId(2)}`;
export const PAIR_2: PairKey = `${recId(3)}|${recId(4)}`;

export const BASE_OUTCOMES: Readonly<Record<SignalId, SignalOutcome>> = {
  caseReference: 'Exact_Match',
  ageGroup: 'Exact_Match',
  sex: 'Exact_Match',
  suspectProducts: 'Approximate_Match',
  eventTerms: 'Exact_Match',
  onsetDate: 'Approximate_Match',
  otherDates: 'Missing',
  reporterContext: 'No_Match',
  narrative: 'Not_Comparable',
};

/** A Decision_Entry with fixed invented values; any field can be overridden. */
export function decisionEntry(extra: Partial<DecisionEntry> = {}): DecisionEntry {
  return {
    decisionEntryId: decId(1),
    pairKey: PAIR_1,
    recordIds: [recId(1), recId(2)],
    caseReferences: ['DEMO-0001', 'DEMO-0002'],
    disposition: 'Potential duplicate',
    rationale: 'Synthetic demonstration rationale for review practice.',
    reviewerIdentity: 'Reviewer A (demo), drug safety physician',
    recordedAt: '2026-11-02T14:05:09.123Z',
    screeningRunId: RUN_A,
    similarityTenths: 748,
    band: 'higher',
    configurationVersion: CFG_VERSION,
    signalOutcomes: { ...BASE_OUTCOMES },
    screenerVersion: SCREENER_VERSION,
    normalizationVersion: NORMALIZATION_VERSION,
    ...extra,
  };
}

/** A minimal SignalResult; only signal and outcome matter to the code under test. */
export function signalResult(signal: SignalId, outcome: SignalOutcome): SignalResult {
  return {
    signal,
    outcome,
    credit: 0,
    method: 'exact',
    sourceA: '',
    sourceB: '',
    comparisonA: '',
    comparisonB: '',
    sourceFieldsA: [],
    sourceFieldsB: [],
  };
}

/** A latest-result snapshot matching an entry's evidence, in documented signal order. */
export function snapshotOf(
  entry: DecisionEntry,
  extra: Partial<CandidatePairSnapshot> = {},
): CandidatePairSnapshot {
  const contributions = Object.fromEntries(NINE_SIGNALS.map((s) => [s, 0])) as Record<
    SignalId,
    number
  >;
  return {
    runId: entry.screeningRunId,
    pairKey: entry.pairKey,
    score: {
      contributionsTenths: contributions,
      similarityTenths: entry.similarityTenths,
      prePenaltyTenths: entry.similarityTenths,
      coverage: 80,
      limitedInformation: false,
    },
    band: entry.band,
    signals: NINE_SIGNALS.map((s) => signalResult(s, entry.signalOutcomes[s])),
    configurationVersion: entry.configurationVersion,
    screenerVersion: entry.screenerVersion,
    normalizationVersion: entry.normalizationVersion,
    listed: true,
    ...extra,
  };
}

/** The same snapshot with a new similarity score. */
export function withScore(s: CandidatePairSnapshot, tenths: number): CandidatePairSnapshot {
  return { ...s, score: { ...s.score, similarityTenths: tenths, prePenaltyTenths: tenths } };
}

/** The same snapshot with one signal's outcome replaced. */
export function withOutcome(
  s: CandidatePairSnapshot,
  signal: SignalId,
  outcome: SignalOutcome,
): CandidatePairSnapshot {
  return {
    ...s,
    signals: s.signals.map((r) => (r.signal === signal ? signalResult(signal, outcome) : r)),
  };
}

/** Score in tenths as points with one decimal, written independently for test oracles. */
export function tenthsOneDecimal(tenths: number): string {
  return (tenths / 10).toFixed(1);
}
