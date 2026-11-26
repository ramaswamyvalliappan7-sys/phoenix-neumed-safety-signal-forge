// Builders and an independent oracle for explainPair tests (task 6.5). Every value is
// invented. The oracle below has its own copy of the reviewed templates, signal names,
// section table, and points formatting, written by hand from design 5.9; it never calls
// explainPair or reads its template registry, so a wrong section, sign, text, or note
// in explainPair is reported as a problem.
import { assignBand, decideListing, scoreOutcomes } from '../../src/core/screening/index.ts';
import {
  NORMALIZATION_VERSION,
  SCREENER_VERSION,
  type AbsentReason,
  type CandidatePair,
  type PairExplanation,
  type ScreeningConfig,
  type ScreeningRunId,
  type SignalId,
  type SignalOutcome,
  type SignalResult,
} from '../../src/core/types.ts';
import { ID_HIGH, ID_LOW, cfg } from './compare-pair.ts';
import { outcomes, type OutcomeSpec } from './score.ts';

export const RUN_ID: ScreeningRunId = 'run_00000000-0000-4000-8000-0000000000e1';

export type PairInput = Omit<CandidatePair, 'explanation'>;

/** The nine signals in documented order, written out independently of SIGNAL_IDS. */
export const ORDER: readonly SignalId[] = [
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

export const NAME: Readonly<Record<SignalId, string>> = {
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

/** The reviewed templates (design 5.9), as the scientific lead will read them. */
export const REVIEWED_LINES = {
  Exact_Match: '{signal}: values match after normalization ({points} points)',
  Approximate_Match:
    '{signal}: values match approximately under the configured rule ({points} points)',
  Conflict: '{signal}: values differ and meet the conflict rule ({points} points)',
  No_Match: '{signal}: values differ ({points} points)',
  blank: '{signal}: blank in at least one record ({points} points)',
  'stated-unknown': '{signal}: stated as unknown in at least one record ({points} points)',
  redacted: '{signal}: redacted in at least one record ({points} points)',
  'not-comparable': '{signal}: not comparable under the configured rules ({points} points)',
} as const;

export const NOTE_SHARED =
  'A shared case reference alone does not establish that two records describe the same case.';
export const NOTE_MISSING =
  'Missing information neither proves nor disproves that the two records are duplicates.';
export const NOTE_HEURISTIC = 'Heuristic similarity score (not a probability).';

export type SectionName = 'supporting' | 'conflicts' | 'differences' | 'notCompared';
export const SECTION: Readonly<Record<SignalOutcome, SectionName>> = {
  Exact_Match: 'supporting',
  Approximate_Match: 'supporting',
  Conflict: 'conflicts',
  No_Match: 'differences',
  Missing: 'notCompared',
  Unknown_Stated: 'notCompared',
  Not_Comparable: 'notCompared',
};

const DEFAULT_REASON: Partial<Record<SignalOutcome, AbsentReason>> = {
  Missing: 'blank',
  Unknown_Stated: 'stated-unknown',
  Not_Comparable: 'not-comparable',
};

/** "+20", "+7.2", "0", "\u221215" from integer tenths, written independently. */
export function pointsLabel(tenths: number): string {
  if (tenths === 0) return '0';
  const value = String(Math.abs(tenths) / 10);
  return `${tenths > 0 ? '+' : '\u2212'}${value}`;
}

export function expectedText(
  r: Pick<SignalResult, 'signal' | 'outcome' | 'absentReason'>,
  tenths: number,
): string {
  const key =
    SECTION[r.outcome] === 'notCompared' ? (r.absentReason ?? 'missing-reason') : r.outcome;
  const template = (REVIEWED_LINES as Record<string, string>)[key] ?? '<no template>';
  return template.replace('{signal}', NAME[r.signal]).replace('{points}', pointsLabel(tenths));
}

/** Minimal SignalResults (no source text) from outcome specs; absent reasons as given. */
export function signalResults(
  named: Partial<Record<SignalId, OutcomeSpec>>,
  rest: SignalOutcome = 'Missing',
  reasons: Partial<Record<SignalId, AbsentReason>> = {},
): SignalResult[] {
  return outcomes(named, rest).map((o) => {
    const r: SignalResult = {
      ...o,
      method: 'exact',
      sourceA: '',
      sourceB: '',
      comparisonA: '',
      comparisonB: '',
      sourceFieldsA: [],
      sourceFieldsB: [],
    };
    const reason = reasons[o.signal] ?? DEFAULT_REASON[o.outcome];
    if (reason !== undefined && SECTION[o.outcome] === 'notCompared') r.absentReason = reason;
    return r;
  });
}

/** A candidate pair without its explanation, built with the task 6.4 functions. */
export function pairOf(signals: SignalResult[], config: ScreeningConfig = cfg): PairInput {
  const score = scoreOutcomes(signals, config);
  const { band, uncappedBand, appliedCaps } = assignBand(score, signals, config);
  const { listed, conflictRetention, sharedReference, retentionReason } = decideListing(
    score,
    signals,
    config,
  );
  const pair: PairInput = {
    runId: RUN_ID,
    pairKey: `${ID_LOW}|${ID_HIGH}`,
    lowerId: ID_LOW,
    higherId: ID_HIGH,
    relationship: 'Same_Batch',
    signals,
    score,
    band,
    uncappedBand,
    appliedCaps,
    limitedInformation: score.limitedInformation,
    listed,
    conflictRetention,
    sharedReference,
    configurationVersion: 'cfg_0000000000000000',
    screenerVersion: SCREENER_VERSION,
    normalizationVersion: NORMALIZATION_VERSION,
    runFinishedAt: '2026-11-02T14:05:09.123Z',
  };
  if (retentionReason !== undefined) pair.retentionReason = retentionReason;
  return pair;
}

export function allLines(e: PairExplanation) {
  return [
    ...e.supporting.map((line) => ({ section: 'supporting' as const, line })),
    ...e.conflicting.conflicts.map((line) => ({ section: 'conflicts' as const, line })),
    ...e.conflicting.differences.map((line) => ({ section: 'differences' as const, line })),
    ...e.notCompared.map((line) => ({ section: 'notCompared' as const, line })),
  ];
}

/**
 * Every way the explanation differs from what design 5.9 requires for this pair, as
 * readable messages; an empty list means none was found.
 */
export function explanationProblems(pair: PairInput, e: PairExplanation): string[] {
  const problems: string[] = [];
  if (e.label !== 'Rule output') problems.push('label is not "Rule output"');
  const outcomeOf = new Map(pair.signals.map((r) => [r.signal, r]));
  const lines = allLines(e);
  for (const id of ORDER) {
    const found = lines.filter((x) => x.line.signal === id);
    if (found.length !== 1) problems.push(`${id} appears ${found.length} times`);
  }
  for (const { section, line } of lines) {
    const r = outcomeOf.get(line.signal);
    if (r === undefined) {
      problems.push(`unknown signal ${String(line.signal)}`);
      continue;
    }
    const tenths = pair.score.contributionsTenths[line.signal];
    if (line.outcome !== r.outcome) problems.push(`${line.signal} outcome changed`);
    if (section !== SECTION[r.outcome]) problems.push(`${line.signal} is in ${section}`);
    if (!Object.is(line.points, tenths === 0 ? 0 : tenths / 10)) {
      problems.push(`${line.signal} shows ${String(line.points)} points`);
    }
    if (line.text !== expectedText(r, tenths)) problems.push(`${line.signal} text: ${line.text}`);
    if (line.text.includes('[REDACTED]')) problems.push(`${line.signal} shows a placeholder`);
  }
  for (const [name, list] of [
    ['supporting', e.supporting],
    ['conflicts', e.conflicting.conflicts],
    ['differences', e.conflicting.differences],
    ['notCompared', e.notCompared],
  ] as const) {
    const order = list.map((line) => ORDER.indexOf(line.signal));
    if (order.some((v, i) => i > 0 && v < (order[i - 1] ?? -1))) problems.push(`${name} order`);
  }
  const notes: string[] = [];
  if (outcomeOf.get('caseReference')?.outcome === 'Exact_Match') notes.push(NOTE_SHARED);
  if (lines.some((x) => SECTION[x.line.outcome] === 'notCompared')) notes.push(NOTE_MISSING);
  notes.push(NOTE_HEURISTIC);
  if (JSON.stringify(e.notes) !== JSON.stringify(notes)) problems.push('notes differ');
  if (JSON.stringify(e.retention) !== JSON.stringify(pair.retentionReason)) {
    problems.push('retention differs');
  }
  if (JSON.stringify(e.caps) !== JSON.stringify(pair.appliedCaps)) problems.push('caps differ');
  return problems;
}
