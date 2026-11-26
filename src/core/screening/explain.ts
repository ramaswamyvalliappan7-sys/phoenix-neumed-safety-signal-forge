// explainPair: the Pair_Explanation of one candidate pair, built from fixed templates
// (task 6.5; design 5.9; ADS-3.4, ADS-6.2, ADS-7.11, ADS-8.1 to ADS-8.9).
//
// Pure and deterministic. The pair and the configuration are only read; the result is a
// new object. No clock, network, storage, AI service, or random number is used, and
// nothing is logged. The explanation is labelled "Rule output": it is not a physician's
// review, an AI suggestion, or a finding that two records describe the same case or the
// same patient, and it says nothing about causality or regulatory validity.
//
// What it does:
// - Sorts each of the nine signals into exactly one list by its Signal_Outcome:
//   Exact_Match and Approximate_Match -> supporting; Conflict -> conflicting.conflicts;
//   No_Match -> conflicting.differences; Missing, Unknown_Stated, Not_Comparable ->
//   notCompared (with the absent reason: blank, stated as unknown, redacted, not
//   comparable). Lists keep the documented signal order.
// - Shows the Field_Contribution computed by scoreOutcomes (task 6.4) for each signal. It
//   never recomputes a score, band, cap, or listing decision.
// - Adds the fixed notes of design 5.9 and passes through the Retention_Reason and the
//   applied Critical_Conflict_Rule caps determined by task 6.4.
//
// Line texts contain only a fixed signal name, fixed wording, and the points. No
// Source_Data, Comparison_Value, or redacted text is ever placed in a line; item-level
// detail stays in the SignalResults for the Comparison_View.
//
// An Exact_Match line means the Comparison_Values that were compared match. It does not
// mean that every underlying source field was available: a list signal can be
// Exact_Match while some items are unavailable (SignalResult.incompleteEvidence,
// itemCounts, sourceFields). Evidence_Coverage counts compared signals only; it is not a
// measure of how complete the source case is.
//
// Inputs that are inconsistent (a missing or repeated signal, a contribution whose sign
// does not fit the outcome, an absent outcome without its reason, a listing or cap field
// that does not fit the outcomes) are refused with a RangeError rather than explained.
import { SIGNAL_IDS, SIGNAL_LABELS } from '../config/index.ts';
import type {
  AbsentReason,
  CandidatePair,
  CriticalConflictRule,
  ExplanationLine,
  PairExplanation,
  RetentionReason,
  ScreeningConfig,
  SignalId,
  SignalOutcome,
  SignalResult,
} from '../types.ts';
import { pointsText } from './score.ts';

/**
 * Every fixed text of the Pair_Explanation (design 5.9). Line templates have two
 * placeholders: {signal} is replaced by the fixed signal name (SIGNAL_LABELS) and
 * {points} by the Field_Contribution ("+20", "+7.2", "0", "\u221215"). Nothing else is
 * ever inserted. Every text here is scanned for forbidden wording by the unit tests.
 */
export const PAIR_EXPLANATION_TEXT = Object.freeze({
  label: 'Rule output' as const,
  sections: Object.freeze({
    supporting: 'Supporting evidence',
    conflicting: 'Conflicting evidence',
    conflicts: 'Conflicts (points subtracted)',
    differences: 'Differences (no points subtracted)',
    notCompared: 'Not compared or missing',
  }),
  lines: Object.freeze({
    Exact_Match: '{signal}: values match after normalization ({points} points)',
    Approximate_Match:
      '{signal}: values match approximately under the configured rule ({points} points)',
    Conflict: '{signal}: values differ and meet the conflict rule ({points} points)',
    No_Match: '{signal}: values differ ({points} points)',
    blank: '{signal}: blank in at least one record ({points} points)',
    'stated-unknown': '{signal}: stated as unknown in at least one record ({points} points)',
    redacted: '{signal}: redacted in at least one record ({points} points)',
    'not-comparable': '{signal}: not comparable under the configured rules ({points} points)',
  }),
  notes: Object.freeze({
    sharedReference:
      'A shared case reference alone does not establish that two records describe the same case.',
    missingInformation:
      'Missing information neither proves nor disproves that the two records are duplicates.',
    heuristicScore: 'Heuristic similarity score (not a probability).',
  }),
});

export type ExplanationLineTemplate = keyof typeof PAIR_EXPLANATION_TEXT.lines;
type Section = 'supporting' | 'conflicts' | 'differences' | 'notCompared';

/** The one section each Signal_Outcome belongs to (design 5.9; ADS-8.2 to ADS-8.5). */
export const EXPLANATION_SECTION_OF: Readonly<Record<SignalOutcome, Section>> = Object.freeze({
  Exact_Match: 'supporting',
  Approximate_Match: 'supporting',
  Conflict: 'conflicts',
  No_Match: 'differences',
  Missing: 'notCompared',
  Unknown_Stated: 'notCompared',
  Not_Comparable: 'notCompared',
});

/** Absent reasons that fit each absent outcome (design 5.3; Conflicts C4). */
const REASONS_OF: Readonly<Partial<Record<SignalOutcome, readonly AbsentReason[]>>> = Object.freeze(
  {
    Missing: ['blank'],
    Unknown_Stated: ['stated-unknown'],
    Not_Comparable: ['redacted', 'not-comparable'],
  },
);

function refuse(message: string): never {
  throw new RangeError(message);
}

/** "+20", "+7.2", "0", "\u221215" from integer tenths. */
function signedPoints(tenths: number): string {
  return tenths > 0 ? `+${pointsText(tenths)}` : pointsText(tenths);
}

function render(template: string, signal: SignalId, tenths: number): string {
  return template
    .replace('{signal}', () => SIGNAL_LABELS[signal])
    .replace('{points}', () => signedPoints(tenths));
}

function templateKey(r: SignalResult): ExplanationLineTemplate {
  const reasons = REASONS_OF[r.outcome];
  if (reasons === undefined) {
    if (r.absentReason !== undefined) {
      refuse(`${r.signal}: the outcome ${r.outcome} must not have an absent reason.`);
    }
    return r.outcome as ExplanationLineTemplate;
  }
  const reason = r.absentReason;
  if (reason === undefined || !reasons.includes(reason)) {
    refuse(`${r.signal}: the outcome ${r.outcome} needs a fitting absent reason.`);
  }
  return reason;
}

function checkContribution(r: SignalResult, tenths: number | undefined): number {
  if (typeof tenths !== 'number' || !Number.isInteger(tenths)) {
    refuse(`${r.signal}: the Field_Contribution must be a whole number of tenths.`);
  }
  const section = EXPLANATION_SECTION_OF[r.outcome];
  const fits =
    section === 'supporting' ? tenths >= 0 : section === 'conflicts' ? tenths <= 0 : tenths === 0;
  if (!fits) refuse(`${r.signal}: the Field_Contribution does not fit the outcome ${r.outcome}.`);
  return tenths === 0 ? 0 : tenths; // never -0
}

function bySignal(results: readonly SignalResult[]): Map<SignalId, SignalResult> {
  const map = new Map<SignalId, SignalResult>();
  for (const r of results) {
    if (!SIGNAL_IDS.includes(r.signal)) refuse(`Unknown comparison signal "${String(r.signal)}".`);
    if (map.has(r.signal)) refuse(`The comparison signal ${r.signal} has more than one outcome.`);
    if (EXPLANATION_SECTION_OF[r.outcome] === undefined) {
      refuse(`${r.signal}: unknown Signal_Outcome "${String(r.outcome)}".`);
    }
    map.set(r.signal, r);
  }
  for (const id of SIGNAL_IDS) {
    if (!map.has(id)) refuse(`The comparison signal ${id} has no outcome.`);
  }
  return map;
}

function sameCaps(a: readonly CriticalConflictRule[], b: readonly CriticalConflictRule[]): boolean {
  return (
    a.length === b.length &&
    a.every((rule, i) => rule.signal === b[i]?.signal && rule.capBand === b[i]?.capBand)
  );
}

function checkRetention(
  p: Omit<CandidatePair, 'explanation'>,
  conflictSignals: readonly SignalId[],
  cfg: ScreeningConfig,
): RetentionReason | undefined {
  const reason = p.retentionReason;
  if (p.conflictRetention !== (reason !== undefined)) {
    refuse('A Retention_Reason must be present exactly when the pair is under Conflict_Retention.');
  }
  if (reason === undefined) return undefined;
  const listed = reason.conflicts.map((c) => c.signal);
  const fits =
    reason.prePenaltyTenths === p.score.prePenaltyTenths &&
    reason.similarityTenths === p.score.similarityTenths &&
    reason.reportingThreshold === cfg.reportingThreshold &&
    listed.length === conflictSignals.length &&
    conflictSignals.every((id) => listed.includes(id)) &&
    reason.conflicts.every(
      (c) => c.penaltyPoints * 10 === -(p.score.contributionsTenths[c.signal] ?? NaN),
    );
  if (!fits) refuse('The Retention_Reason does not fit the scores and Conflicts of the pair.');
  return {
    prePenaltyTenths: reason.prePenaltyTenths,
    reportingThreshold: reason.reportingThreshold,
    similarityTenths: reason.similarityTenths,
    conflicts: reason.conflicts.map((c) => ({ signal: c.signal, penaltyPoints: c.penaltyPoints })),
    text: reason.text,
  };
}

/**
 * Pair_Explanation of one candidate pair (design 5.7 and 5.9). Every one of the nine
 * signals appears in exactly one list, in documented signal order, with its
 * Field_Contribution in points taken from p.score.contributionsTenths.
 */
export function explainPair(
  p: Omit<CandidatePair, 'explanation'>,
  cfg: ScreeningConfig,
): PairExplanation {
  const map = bySignal(p.signals);
  const lists: Record<Section, ExplanationLine[]> = {
    supporting: [],
    conflicts: [],
    differences: [],
    notCompared: [],
  };
  for (const id of SIGNAL_IDS) {
    const r = map.get(id) as SignalResult;
    const tenths = checkContribution(r, p.score.contributionsTenths[id]);
    const template = PAIR_EXPLANATION_TEXT.lines[templateKey(r)];
    lists[EXPLANATION_SECTION_OF[r.outcome]].push({
      signal: id,
      outcome: r.outcome,
      points: tenths === 0 ? 0 : tenths / 10,
      text: render(template, id, tenths),
    });
  }

  const sharedReference = map.get('caseReference')?.outcome === 'Exact_Match';
  if (p.sharedReference !== sharedReference) {
    refuse('sharedReference must be true exactly when the case reference is an Exact_Match.');
  }
  const conflictSignals = SIGNAL_IDS.filter((id) => map.get(id)?.outcome === 'Conflict');
  const expectedCaps = cfg.criticalConflictRules.filter((rule) =>
    conflictSignals.includes(rule.signal),
  );
  if (!sameCaps(p.appliedCaps, expectedCaps)) {
    refuse(
      'The applied band caps do not match the configured rules for the Conflicts of the pair.',
    );
  }
  const retention = checkRetention(p, conflictSignals, cfg);

  const notes: string[] = [];
  if (sharedReference) notes.push(PAIR_EXPLANATION_TEXT.notes.sharedReference);
  if (lists.notCompared.length > 0) notes.push(PAIR_EXPLANATION_TEXT.notes.missingInformation);
  notes.push(PAIR_EXPLANATION_TEXT.notes.heuristicScore);

  const explanation: PairExplanation = {
    label: PAIR_EXPLANATION_TEXT.label,
    supporting: lists.supporting,
    conflicting: { conflicts: lists.conflicts, differences: lists.differences },
    notCompared: lists.notCompared,
    notes,
    caps: p.appliedCaps.map((rule) => ({ signal: rule.signal, capBand: rule.capBand })),
  };
  if (retention !== undefined) explanation.retention = retention;
  return explanation;
}
