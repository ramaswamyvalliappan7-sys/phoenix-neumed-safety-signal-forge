// comparePair: Signal_Outcome rules for the nine comparison signals (task 6.3;
// design 5.1, 5.3, 5.7; ADS-3.1 to ADS-3.3, ADS-3.6 to ADS-3.10, ADS-3.13, ADS-4.6).
//
// Pure and deterministic. The two ComparableRecords and the configuration are only
// read; every SignalResult is a new object. No clock, network, storage, AI service, or
// terminology service is used, and nothing is logged.
//
// What a SignalResult is: rule output saying how two Comparison_Values compare under
// configured, unvalidated demonstration rules. It is not a finding that two records
// describe the same case or the same patient, and it says nothing about causality,
// seriousness, medical meaning, or regulatory validity. Nothing is merged, deleted,
// hidden, or grouped. Scores, bands, listing, explanations, and ranking belong to
// tasks 6.4 to 6.6.
//
// Order of inputs: the two records are ordered by Record_ID (code-unit order) before
// comparison, so "A" is always the record with the lower Record_ID and
// comparePair(a, b) gives the same results as comparePair(b, a) (design 5.4).
//
// Absent information is checked first for every signal (design 5.3; Conflicts C4):
// a redacted or unreadable value on either side gives Not_Comparable; else a blank
// value gives Missing; else an Explicit_Unknown_Value gives Unknown_Stated. An absent
// value never gives positive credit.
//
// Interpretations used here (reported for scientific-lead review):
// - Lists (suspect products, event terms): the list-credit denominator counts only
//   the usable stated items of the two records. Blank, unknown, redacted, and
//   unreadable positions are left out of it, never produce a pairing, and stay in
//   sourceFieldsA and sourceFieldsB with their reasons (scientific-lead approval 2,
//   task 6.3). Leaving them out does not make the evidence complete:
//   incompleteEvidence and itemCounts record them.
// - Onset date: the earliest READABLE onset date of each record is compared
//   (task 6.2). It is not necessarily the earliest actual onset; other onset dates
//   that are redacted, unknown, blank, or unreadable stay in sourceFields and are
//   never used as matching evidence (scientific-lead approval 1, task 6.3).
// - Controlled values (sex, and the reporter sub-attributes) are checked against
//   the invented controlled-value lists of the bundled validation configuration
//   (the same lists used by validateCase); a stated value outside its list is
//   Not_Comparable.
// - Composite sub-attributes (reporter qualification and country) that differ give
//   No_Match, not Conflict, because a composite signal never gives a Conflict
//   (design 5.1 and 5.3).
//
// Shared rules (task 6.7): the outcome, credit, and absent reason of every signal are
// decided by one set of rule functions (the "...Decision" functions below). comparePair
// wraps each decision with display detail (source texts, Comparison_Values, item
// pairings, sub-results); decideSignals returns the decisions alone for scorePairFast.
// Both paths therefore apply the same rules with the same arithmetic.
import { SIGNAL_IDS } from '../config/index.ts';
import {
  matchNarratives,
  matchTextItems,
  normalizeForComparison,
  type TextMatch,
} from '../text/index.ts';
import type {
  AbsentReason,
  ComparableRecord,
  ItemCounts,
  ItemPairing,
  NormalizedDate,
  ScreeningConfig,
  SignalId,
  SignalInput,
  SignalOutcome,
  SignalResult,
  SourceFieldInput,
} from '../types.ts';
import { DEFAULT_VALIDATION_CONFIG_FILE } from '../validation/config.ts';
import { ABSENT_REASON_PRECEDENCE } from './comparable.ts';

/** Signal_Outcome given to each absent reason (design 5.3; Conflicts C4). */
export const ABSENT_OUTCOME: Readonly<Record<AbsentReason, SignalOutcome>> = Object.freeze({
  redacted: 'Not_Comparable',
  'not-comparable': 'Not_Comparable',
  blank: 'Missing',
  'stated-unknown': 'Unknown_Stated',
});

/** Separator used to show several values of one signal in one text. */
export const VALUE_SEPARATOR = '; ';

type Method = SignalResult['method'];
type ControlledField = 'patient_sex' | 'reporter_qualification' | 'reporter_country';

function controlledList(field: ControlledField): ReadonlySet<string> {
  const listed = DEFAULT_VALIDATION_CONFIG_FILE.controlledValues[field];
  return new Set(listed.map((value) => normalizeForComparison(value)));
}

/** Invented controlled-value lists, as Comparison_Values. */
const CONTROLLED_LISTS: Readonly<Record<ControlledField, ReadonlySet<string>>> = Object.freeze({
  patient_sex: controlledList('patient_sex'),
  reporter_qualification: controlledList('reporter_qualification'),
  reporter_country: controlledList('reporter_country'),
});

function strongest(reasons: readonly (AbsentReason | null | undefined)[]): AbsentReason | null {
  return ABSENT_REASON_PRECEDENCE.find((reason) => reasons.includes(reason)) ?? null;
}

function setting(
  cfg: ScreeningConfig,
  signal: SignalId,
  key: 'approximateCredit' | 'approximateThreshold' | 'toleranceDays',
): number {
  const value = cfg.signals[signal][key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`The screening configuration has no usable ${key} for ${signal}.`);
  }
  return value;
}

function copyField(field: SourceFieldInput): SourceFieldInput {
  const copy: SourceFieldInput = {
    field: field.field,
    sourceText: field.sourceText,
    comparisonValue: field.comparisonValue,
    absent: field.absent,
  };
  if (field.date !== undefined) copy.date = { ...field.date };
  return copy;
}

interface Sides {
  sourceA: string;
  sourceB: string;
  comparisonA: string;
  comparisonB: string;
  sourceFieldsA: SourceFieldInput[];
  sourceFieldsB: SourceFieldInput[];
}

/** Comparison_Values joined for display; "" when none is usable (never a lone separator). */
function joinComparison(values: readonly string[]): string {
  return values.every((value) => value === '') ? '' : values.join(VALUE_SEPARATOR);
}

function sidesOf(a: SignalInput, b: SignalInput): Sides {
  return {
    sourceA: a.sourceText.join(VALUE_SEPARATOR),
    sourceB: b.sourceText.join(VALUE_SEPARATOR),
    comparisonA: joinComparison(a.comparisonValue),
    comparisonB: joinComparison(b.comparisonValue),
    sourceFieldsA: a.sourceFields.map(copyField),
    sourceFieldsB: b.sourceFields.map(copyField),
  };
}

function result(
  signal: SignalId,
  method: Method,
  outcome: SignalOutcome,
  credit: number,
  sides: Sides,
  absentReason?: AbsentReason | null,
): SignalResult {
  const out: SignalResult = { signal, outcome, credit, method, ...sides };
  if (absentReason !== undefined && absentReason !== null) out.absentReason = absentReason;
  return out;
}

/**
 * The scoring part of one signal or sub-attribute comparison (task 6.7): its
 * Signal_Outcome, its credit (0 to 1, full precision), and its absent reason (set for
 * Missing, Unknown_Stated, and Not_Comparable). Rule output only.
 */
export interface SignalDecision {
  outcome: SignalOutcome;
  credit: number;
  reason: AbsentReason | null;
}

function absentDecision(reason: AbsentReason): SignalDecision {
  return { outcome: ABSENT_OUTCOME[reason], credit: 0, reason };
}

function statedDecision(outcome: SignalOutcome, credit: number): SignalDecision {
  return { outcome, credit, reason: null };
}

/** A SignalResult from a decision; the same object shape as before task 6.7. */
function fromDecision(
  signal: SignalId,
  method: Method,
  decision: SignalDecision,
  sides: Sides,
): SignalResult {
  return result(signal, method, decision.outcome, decision.credit, sides, decision.reason);
}

// ---------------------------------------------------------------------------
// Dates (design 5.3; ADS-3.9, ADS-3.10; Conflicts C14)

export type DateOutcome = Extract<
  SignalOutcome,
  'Exact_Match' | 'Approximate_Match' | 'Conflict' | 'No_Match' | 'Not_Comparable'
>;

export interface DateRule {
  toleranceDays: number;
  /** Conflict when two complete dates differ by more than this; null turns the rule off. */
  conflictDays: number | null;
}

const PRECISION_RANK: Readonly<Record<NormalizedDate['precision'], number>> = Object.freeze({
  year: 0,
  month: 1,
  day: 2,
});

/**
 * Compares two readable dates (design 5.3).
 * - Identical (same precision and same value): Exact_Match.
 * - Both complete: Approximate_Match within ±toleranceDays; Conflict when the
 *   difference is above conflictDays (when the rule is on); otherwise No_Match.
 * - At least one partial: compared at the coarser shared precision. When the more
 *   precise date falls inside the coarser period: Approximate_Match. Otherwise
 *   No_Match when the gap between the two possible-day ranges is above
 *   toleranceDays, and Not_Comparable when it is not (the dates could be within
 *   tolerance or not). A partial date never gives a Conflict.
 */
export function compareDateValues(
  a: NormalizedDate,
  b: NormalizedDate,
  rule: DateRule,
): DateOutcome {
  if (a.precision === b.precision && a.earliest === b.earliest && a.latest === b.latest) {
    return 'Exact_Match';
  }
  if (a.precision === 'day' && b.precision === 'day') {
    const difference = Math.abs(a.earliest - b.earliest);
    if (difference <= rule.toleranceDays) return 'Approximate_Match';
    if (rule.conflictDays !== null && difference > rule.conflictDays) return 'Conflict';
    return 'No_Match';
  }
  const [coarser, finer] =
    PRECISION_RANK[a.precision] <= PRECISION_RANK[b.precision] ? [a, b] : [b, a];
  if (
    PRECISION_RANK[coarser.precision] < PRECISION_RANK[finer.precision] &&
    finer.earliest >= coarser.earliest &&
    finer.latest <= coarser.latest
  ) {
    return 'Approximate_Match';
  }
  const gap = Math.max(a.earliest - b.latest, b.earliest - a.latest);
  return gap > rule.toleranceDays ? 'No_Match' : 'Not_Comparable';
}

function dateCredit(outcome: DateOutcome, approximateCredit: number): number {
  if (outcome === 'Exact_Match') return 1;
  if (outcome === 'Approximate_Match') return approximateCredit;
  return 0;
}

function dateRuleOf(cfg: ScreeningConfig, signal: 'onsetDate' | 'otherDates'): DateRule {
  const conflictDays = signal === 'onsetDate' ? cfg.signals.onsetDate.conflictDays : null;
  return {
    toleranceDays: setting(cfg, signal, 'toleranceDays'),
    conflictDays: typeof conflictDays === 'number' ? conflictDays : null,
  };
}

function excludedCount(fields: readonly SourceFieldInput[]): number {
  return fields.filter((field) => field.absent !== null && field.absent !== 'blank').length;
}

function usableCount(fields: readonly SourceFieldInput[]): number {
  return fields.filter((field) => field.absent === null).length;
}

function compareOnset(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalResult {
  const sides = sidesOf(a, b);
  const counts: ItemCounts = {
    usableA: usableCount(a.sourceFields),
    usableB: usableCount(b.sourceFields),
    excludedA: excludedCount(a.sourceFields),
    excludedB: excludedCount(b.sourceFields),
    exact: 0,
    approximate: 0,
    unmatchedA: 0,
    unmatchedB: 0,
  };
  const extra = {
    itemCounts: counts,
    incompleteEvidence: counts.excludedA > 0 || counts.excludedB > 0,
  };
  return {
    ...fromDecision('onsetDate', 'date-tolerance', onsetDecision(a, b, cfg), sides),
    ...extra,
  };
}

/** Onset date (earliest readable onset date of each record; task 6.2 and 6.3). */
function onsetDecision(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalDecision {
  const dateA = a.dates?.[0];
  const dateB = b.dates?.[0];
  const reason = strongest([
    a.absent ?? (dateA === undefined ? 'not-comparable' : null),
    b.absent ?? (dateB === undefined ? 'not-comparable' : null),
  ]);
  if (reason !== null || dateA === undefined || dateB === undefined) {
    return absentDecision(reason ?? 'not-comparable');
  }
  const outcome = compareDateValues(dateA, dateB, dateRuleOf(cfg, 'onsetDate'));
  const credit = dateCredit(outcome, setting(cfg, 'onsetDate', 'approximateCredit'));
  return { outcome, credit, reason: outcome === 'Not_Comparable' ? 'not-comparable' : null };
}

// ---------------------------------------------------------------------------
// Lists (design 5.3, list pairing; ADS-3.8, ADS-4.5, ADS-4.6, ADS-4.8)

/** One usable list item. */
export interface ListItem {
  field: string;
  sourceText: string;
  comparisonValue: string;
}

function codeUnitOrder(x: string, y: string): number {
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Item indices in sorted Comparison_Value order, then by position. */
function sortedIndices(values: readonly string[]): number[] {
  return values
    .map((_, index) => index)
    .sort((i, j) => codeUnitOrder(values[i] ?? '', values[j] ?? '') || i - j);
}

/** Item positions paired by pairIndices. */
interface IndexPairing {
  exact: [number, number][];
  approximate: { i: number; j: number; similarity: number }[];
  orderA: number[];
  orderB: number[];
  usedA: Set<number>;
  usedB: Set<number>;
}

/**
 * The one-to-one pairing algorithm of design 5.3 on Comparison_Values, by position.
 * Shared by pairListItems (detailed path) and the list decision of scorePairFast
 * (task 6.7), so both paths pair items identically.
 */
function pairIndices(a: readonly string[], b: readonly string[], threshold: number): IndexPairing {
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const orderA = sortedIndices(a);
  const orderB = sortedIndices(b);
  const exact: [number, number][] = [];

  for (const i of orderA) {
    const valueA = a[i];
    const j = orderB.find((k) => !usedB.has(k) && b[k] === valueA);
    if (valueA === undefined || j === undefined) continue;
    usedA.add(i);
    usedB.add(j);
    exact.push([i, j]);
  }

  const candidates: { i: number; j: number; similarity: number }[] = [];
  for (const i of orderA) {
    if (usedA.has(i)) continue;
    for (const j of orderB) {
      if (usedB.has(j)) continue;
      const match = matchTextItems(a[i] ?? '', b[j] ?? '', threshold);
      if (match.outcome === 'Approximate_Match')
        candidates.push({ i, j, similarity: match.similarity });
    }
  }
  candidates.sort(
    (x, y) =>
      y.similarity - x.similarity ||
      codeUnitOrder(a[x.i] ?? '', a[y.i] ?? '') ||
      codeUnitOrder(b[x.j] ?? '', b[y.j] ?? '') ||
      x.i - y.i ||
      x.j - y.j,
  );
  const approximate: { i: number; j: number; similarity: number }[] = [];
  for (const candidate of candidates) {
    if (usedA.has(candidate.i) || usedB.has(candidate.j)) continue;
    usedA.add(candidate.i);
    usedB.add(candidate.j);
    approximate.push(candidate);
  }
  return { exact, approximate, orderA, orderB, usedA, usedB };
}

function pairing(
  outcome: ItemPairing['outcome'],
  a: ListItem | undefined,
  b: ListItem | undefined,
  similarity?: number,
): ItemPairing {
  const out: ItemPairing = { outcome };
  if (a !== undefined) {
    out.a = a.comparisonValue;
    out.fieldA = a.field;
    out.sourceA = a.sourceText;
  }
  if (b !== undefined) {
    out.b = b.comparisonValue;
    out.fieldB = b.field;
    out.sourceB = b.sourceText;
  }
  if (similarity !== undefined) out.similarity = similarity;
  return out;
}

/**
 * Pairs the usable items of two lists one to one (design 5.3): (1) exact matches
 * first, taking items in sorted Comparison_Value order; (2) then the remaining items
 * by highest Levenshtein similarity at or above the threshold, ties broken by the
 * sorted order of the two Comparison_Values (then by position); (3) every item left
 * is recorded with no counterpart (items of A first, then B, each in sorted order).
 * Every item appears in exactly one pairing. No synonym, MedDRA coding, or
 * brand-to-ingredient mapping is used (ADS-4.8).
 */
export function pairListItems(
  a: readonly ListItem[],
  b: readonly ListItem[],
  threshold: number,
): ItemPairing[] {
  const matched = pairIndices(
    a.map((item) => item.comparisonValue),
    b.map((item) => item.comparisonValue),
    threshold,
  );
  const pairings: ItemPairing[] = [];
  for (const [i, j] of matched.exact) pairings.push(pairing('exact', a[i], b[j], 1));
  for (const { i, j, similarity } of matched.approximate) {
    pairings.push(pairing('approximate', a[i], b[j], similarity));
  }
  for (const i of matched.orderA)
    if (!matched.usedA.has(i)) pairings.push(pairing('no-counterpart', a[i], undefined));
  for (const j of matched.orderB)
    if (!matched.usedB.has(j)) pairings.push(pairing('no-counterpart', undefined, b[j]));
  return pairings;
}

/**
 * List credit from pairing counts (design 5.3): (exact + approximateCredit ×
 * approximate) ÷ max(usableA, usableB); 0 when either list has no usable item. The
 * credit is kept at full precision; it is never rounded before scoring.
 */
export function listCreditFromCounts(
  exact: number,
  approximate: number,
  usableA: number,
  usableB: number,
  approximateCredit: number,
): number {
  const denominator = Math.max(usableA, usableB);
  if (usableA === 0 || usableB === 0 || denominator === 0) return 0;
  return (exact + approximateCredit * approximate) / denominator;
}

/**
 * List credit (design 5.3): (exact pairs + approximateCredit × approximate pairs) ÷
 * max(usable items of A, usable items of B); 0 when either list has no usable item.
 */
export function listCredit(
  pairings: readonly ItemPairing[],
  usableA: number,
  usableB: number,
  approximateCredit: number,
): number {
  const exact = pairings.filter((p) => p.outcome === 'exact').length;
  const approximate = pairings.filter((p) => p.outcome === 'approximate').length;
  return listCreditFromCounts(exact, approximate, usableA, usableB, approximateCredit);
}

function usableItems(signal: SignalInput): ListItem[] {
  return signal.sourceFields
    .filter((field) => field.absent === null)
    .map((field) => ({
      field: field.field,
      sourceText: field.sourceText,
      comparisonValue: field.comparisonValue,
    }));
}

function usableValues(signal: SignalInput): string[] {
  const values: string[] = [];
  for (const field of signal.sourceFields) {
    if (field.absent === null) values.push(field.comparisonValue);
  }
  return values;
}

/** Absent reason of a list signal: a list with no usable item is blank (design 5.3). */
function listReason(
  a: SignalInput,
  b: SignalInput,
  usableA: number,
  usableB: number,
): AbsentReason | null {
  return strongest([
    a.absent ?? (usableA === 0 ? 'blank' : null),
    b.absent ?? (usableB === 0 ? 'blank' : null),
  ]);
}

/** Outcome and credit of a compared list from its pairing counts. */
function listCountsDecision(
  id: 'suspectProducts' | 'eventTerms',
  exact: number,
  approximate: number,
  usableA: number,
  usableB: number,
  cfg: ScreeningConfig,
): SignalDecision {
  const credit = listCreditFromCounts(
    exact,
    approximate,
    usableA,
    usableB,
    setting(cfg, id, 'approximateCredit'),
  );
  const outcome: SignalOutcome =
    credit >= 1 ? 'Exact_Match' : credit > 0 ? 'Approximate_Match' : 'No_Match';
  return statedDecision(outcome, outcome === 'Exact_Match' ? 1 : credit);
}

/** List decision without item display detail (scorePairFast). */
function listDecision(
  id: 'suspectProducts' | 'eventTerms',
  a: SignalInput,
  b: SignalInput,
  cfg: ScreeningConfig,
): SignalDecision {
  const valuesA = usableValues(a);
  const valuesB = usableValues(b);
  const reason = listReason(a, b, valuesA.length, valuesB.length);
  if (reason !== null) return absentDecision(reason);
  const matched = pairIndices(valuesA, valuesB, setting(cfg, id, 'approximateThreshold'));
  return listCountsDecision(
    id,
    matched.exact.length,
    matched.approximate.length,
    valuesA.length,
    valuesB.length,
    cfg,
  );
}

function compareList(
  id: 'suspectProducts' | 'eventTerms',
  a: SignalInput,
  b: SignalInput,
  cfg: ScreeningConfig,
): SignalResult {
  const sides = sidesOf(a, b);
  const itemsA = usableItems(a);
  const itemsB = usableItems(b);
  const reason = listReason(a, b, itemsA.length, itemsB.length);
  const pairings =
    reason === null ? pairListItems(itemsA, itemsB, setting(cfg, id, 'approximateThreshold')) : [];
  const counts: ItemCounts = {
    usableA: itemsA.length,
    usableB: itemsB.length,
    excludedA: excludedCount(a.sourceFields),
    excludedB: excludedCount(b.sourceFields),
    exact: pairings.filter((p) => p.outcome === 'exact').length,
    approximate: pairings.filter((p) => p.outcome === 'approximate').length,
    unmatchedA: pairings.filter((p) => p.outcome === 'no-counterpart' && p.a !== undefined).length,
    unmatchedB: pairings.filter((p) => p.outcome === 'no-counterpart' && p.b !== undefined).length,
  };
  const extra = {
    items: pairings,
    itemCounts: counts,
    incompleteEvidence: counts.excludedA > 0 || counts.excludedB > 0,
  };
  const decision =
    reason !== null
      ? absentDecision(reason)
      : listCountsDecision(id, counts.exact, counts.approximate, itemsA.length, itemsB.length, cfg);
  return { ...fromDecision(id, 'levenshtein', decision, sides), ...extra };
}

// ---------------------------------------------------------------------------
// Single-value signals

function caseReferenceDecision(a: SignalInput, b: SignalInput): SignalDecision {
  const reason = strongest([a.absent, b.absent]);
  if (reason !== null) return absentDecision(reason);
  // An identical reference is supporting evidence only (ADS-3.3, ADS-3.4); every
  // other signal is still compared independently.
  return joinComparison(a.comparisonValue) === joinComparison(b.comparisonValue)
    ? statedDecision('Exact_Match', 1)
    : statedDecision('No_Match', 0);
}

function compareCaseReference(a: SignalInput, b: SignalInput): SignalResult {
  return fromDecision('caseReference', 'exact', caseReferenceDecision(a, b), sidesOf(a, b));
}

/** Absent reason of one controlled value, including a value outside its list. */
function controlledReason(
  field: SourceFieldInput | undefined,
  list: ControlledField,
): AbsentReason | null {
  if (field === undefined) return 'blank';
  if (field.absent !== null) return field.absent;
  return CONTROLLED_LISTS[list].has(field.comparisonValue) ? null : 'not-comparable';
}

function sexDecision(a: SignalInput, b: SignalInput): SignalDecision {
  const reason = strongest([
    a.absent ?? controlledReason(a.sourceFields[0], 'patient_sex'),
    b.absent ?? controlledReason(b.sourceFields[0], 'patient_sex'),
  ]);
  if (reason !== null) return absentDecision(reason);
  // Different stated values that are both in the list are a Conflict (ADS-3.7).
  return joinComparison(a.comparisonValue) === joinComparison(b.comparisonValue)
    ? statedDecision('Exact_Match', 1)
    : statedDecision('Conflict', 0);
}

function compareSex(a: SignalInput, b: SignalInput): SignalResult {
  return fromDecision('sex', 'controlled-value', sexDecision(a, b), sidesOf(a, b));
}

function ageGroupDecision(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalDecision {
  const indexA = a.ageGroupIndex ?? null;
  const indexB = b.ageGroupIndex ?? null;
  const reason = strongest([
    a.absent ?? (indexA === null ? 'not-comparable' : null),
    b.absent ?? (indexB === null ? 'not-comparable' : null),
  ]);
  if (reason !== null || indexA === null || indexB === null) {
    return absentDecision(reason ?? 'not-comparable');
  }
  const steps = Math.abs(indexA - indexB);
  if (steps === 0) return statedDecision('Exact_Match', 1);
  if (steps >= 2) return statedDecision('Conflict', 0);
  return cfg.adjacentAgeGroups === 'approximate'
    ? statedDecision('Approximate_Match', setting(cfg, 'ageGroup', 'approximateCredit'))
    : statedDecision('No_Match', 0);
}

function compareAgeGroup(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalResult {
  const sides = sidesOf(a, b);
  const decision = ageGroupDecision(a, b, cfg);
  if (decision.reason !== null) return fromDecision('ageGroup', 'age-group', decision, sides);
  const withGroups: Sides = {
    ...sides,
    comparisonA: a.age?.groupId ?? '',
    comparisonB: b.age?.groupId ?? '',
  };
  return fromDecision('ageGroup', 'age-group', decision, withGroups);
}

function narrativeMatch(
  a: SignalInput,
  b: SignalInput,
  cfg: ScreeningConfig,
): { decision: SignalDecision; match: TextMatch | null } {
  const reason = strongest([a.absent, b.absent]);
  const comparisonA = joinComparison(a.comparisonValue);
  const comparisonB = joinComparison(b.comparisonValue);
  if (reason !== null || comparisonA === '' || comparisonB === '') {
    return { decision: absentDecision(reason ?? 'not-comparable'), match: null };
  }
  const match = matchNarratives(comparisonA, comparisonB, cfg.narrativeThreshold);
  const credit =
    match.outcome === 'Exact_Match'
      ? 1
      : match.outcome === 'Approximate_Match'
        ? setting(cfg, 'narrative', 'approximateCredit')
        : 0;
  return { decision: statedDecision(match.outcome, credit), match };
}

function compareNarrative(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalResult {
  const sides = sidesOf(a, b);
  const { decision, match } = narrativeMatch(a, b, cfg);
  if (match === null) return fromDecision('narrative', 'jaccard', decision, sides);
  return {
    ...fromDecision('narrative', match.method, decision, sides),
    similarity: match.similarity,
  };
}

// ---------------------------------------------------------------------------
// Composite signals (design 5.3, composite signals; ADS-3.11)

function subSides(a: SourceFieldInput, b: SourceFieldInput): Sides {
  return {
    sourceA: a.sourceText,
    sourceB: b.sourceText,
    comparisonA: a.comparisonValue,
    comparisonB: b.comparisonValue,
    sourceFieldsA: [copyField(a)],
    sourceFieldsB: [copyField(b)],
  };
}

function subDateDecision(
  a: SourceFieldInput,
  b: SourceFieldInput,
  cfg: ScreeningConfig,
): SignalDecision {
  const reason = strongest([
    a.absent ?? (a.date === undefined ? 'not-comparable' : null),
    b.absent ?? (b.date === undefined ? 'not-comparable' : null),
  ]);
  if (reason !== null || a.date === undefined || b.date === undefined) {
    return absentDecision(reason ?? 'not-comparable');
  }
  // A composite signal never gives a Conflict, so the conflict rule is off here.
  const outcome = compareDateValues(a.date, b.date, dateRuleOf(cfg, 'otherDates'));
  const credit = dateCredit(outcome, setting(cfg, 'otherDates', 'approximateCredit'));
  return { outcome, credit, reason: outcome === 'Not_Comparable' ? 'not-comparable' : null };
}

function compareSubDate(
  signal: 'otherDates',
  a: SourceFieldInput,
  b: SourceFieldInput,
  cfg: ScreeningConfig,
): SignalResult {
  return {
    ...fromDecision(signal, 'date-tolerance', subDateDecision(a, b, cfg), subSides(a, b)),
    field: a.field,
  };
}

function subControlledDecision(
  a: SourceFieldInput,
  b: SourceFieldInput,
  list: ControlledField,
): SignalDecision {
  const reason = strongest([controlledReason(a, list), controlledReason(b, list)]);
  if (reason !== null) return absentDecision(reason);
  return a.comparisonValue === b.comparisonValue
    ? statedDecision('Exact_Match', 1)
    : statedDecision('No_Match', 0);
}

function compareSubControlled(
  signal: 'reporterContext',
  a: SourceFieldInput,
  b: SourceFieldInput,
  list: ControlledField,
): SignalResult {
  return {
    ...fromDecision(signal, 'controlled-value', subControlledDecision(a, b, list), subSides(a, b)),
    field: a.field,
  };
}

const COMPARED: ReadonlySet<SignalOutcome> = new Set([
  'Exact_Match',
  'Approximate_Match',
  'No_Match',
]);

/**
 * Composite outcome: sub-attributes with an absent or Not_Comparable outcome are left
 * out. When none remains, the outcome is the highest-precedence absent outcome among
 * the sub-attributes; otherwise the credit is the mean sub-attribute credit and the
 * outcome is Exact_Match (credit 1), Approximate_Match (between 0 and 1), or No_Match (0).
 * The mean is kept at full precision; it is never rounded before scoring.
 */
function compositeDecision(subs: readonly SignalDecision[]): SignalDecision {
  const compared = subs.filter((sub) => COMPARED.has(sub.outcome));
  if (compared.length === 0) {
    return absentDecision(strongest(subs.map((sub) => sub.reason)) ?? 'not-comparable');
  }
  const credit = compared.reduce((sum, sub) => sum + sub.credit, 0) / compared.length;
  const allExact = compared.every((sub) => sub.outcome === 'Exact_Match');
  const outcome: SignalOutcome = allExact
    ? 'Exact_Match'
    : credit > 0
      ? 'Approximate_Match'
      : 'No_Match';
  return statedDecision(outcome, allExact ? 1 : credit);
}

function composite(
  signal: 'otherDates' | 'reporterContext',
  a: SignalInput,
  b: SignalInput,
  subResults: SignalResult[],
): SignalResult {
  const sides = sidesOf(a, b);
  const decision = compositeDecision(
    subResults.map((sub) => ({
      outcome: sub.outcome,
      credit: sub.credit,
      reason: sub.absentReason ?? null,
    })),
  );
  // A left-out sub-attribute (blank, unknown, redacted, unreadable, or not resolvable)
  // never adds credit, and the result says that the evidence is incomplete.
  const incompleteEvidence =
    subResults.filter((sub) => COMPARED.has(sub.outcome)).length < subResults.length;
  return { ...fromDecision(signal, 'composite', decision, sides), subResults, incompleteEvidence };
}

/** Sub-attribute pairs of a composite signal: the same column position on both sides. */
function subPairs<T>(
  a: SignalInput,
  b: SignalInput,
  compare: (fieldA: SourceFieldInput, fieldB: SourceFieldInput) => T,
): T[] {
  const out: T[] = [];
  a.sourceFields.forEach((fieldA, index) => {
    const fieldB = b.sourceFields[index];
    if (fieldB !== undefined) out.push(compare(fieldA, fieldB));
  });
  return out;
}

function reporterList(field: SourceFieldInput): ControlledField {
  return field.field === 'reporter_country' ? 'reporter_country' : 'reporter_qualification';
}

function compareOtherDates(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalResult {
  const subResults = subPairs(a, b, (fieldA, fieldB) =>
    compareSubDate('otherDates', fieldA, fieldB, cfg),
  );
  return composite('otherDates', a, b, subResults);
}

function compareReporter(a: SignalInput, b: SignalInput): SignalResult {
  const subResults = subPairs(a, b, (fieldA, fieldB) =>
    compareSubControlled('reporterContext', fieldA, fieldB, reporterList(fieldA)),
  );
  return composite('reporterContext', a, b, subResults);
}

// ---------------------------------------------------------------------------

/** Orders two records by Record_ID (code-unit order); equal IDs keep the given order. */
export function orderByRecordId(
  a: ComparableRecord,
  b: ComparableRecord,
): [ComparableRecord, ComparableRecord] {
  return b.recordId < a.recordId ? [b, a] : [a, b];
}

/**
 * Compares two comparable records on the nine signals (design 5.7). Returns exactly
 * nine SignalResults, one per SignalId, in the documented signal order, each with
 * exactly one Signal_Outcome. Rule output only: no score, band, listing decision,
 * explanation, or conclusion about whether the records describe the same case.
 */
export function comparePair(
  first: ComparableRecord,
  second: ComparableRecord,
  cfg: ScreeningConfig,
): SignalResult[] {
  const [a, b] = orderByRecordId(first, second);
  const sa = a.signals;
  const sb = b.signals;
  return [
    compareCaseReference(sa.caseReference, sb.caseReference),
    compareAgeGroup(sa.ageGroup, sb.ageGroup, cfg),
    compareSex(sa.sex, sb.sex),
    compareList('suspectProducts', sa.suspectProducts, sb.suspectProducts, cfg),
    compareList('eventTerms', sa.eventTerms, sb.eventTerms, cfg),
    compareOnset(sa.onsetDate, sb.onsetDate, cfg),
    compareOtherDates(sa.otherDates, sb.otherDates, cfg),
    compareReporter(sa.reporterContext, sb.reporterContext),
    compareNarrative(sa.narrative, sb.narrative, cfg),
  ];
}

type Decider = (a: SignalInput, b: SignalInput, cfg: ScreeningConfig) => SignalDecision;

/** The decision rule of each signal; the same rules comparePair wraps with detail. */
const DECIDERS: Readonly<Record<SignalId, Decider>> = Object.freeze({
  caseReference: (a, b) => caseReferenceDecision(a, b),
  ageGroup: ageGroupDecision,
  sex: (a, b) => sexDecision(a, b),
  suspectProducts: (a, b, cfg) => listDecision('suspectProducts', a, b, cfg),
  eventTerms: (a, b, cfg) => listDecision('eventTerms', a, b, cfg),
  onsetDate: onsetDecision,
  otherDates: (a, b, cfg) =>
    compositeDecision(subPairs(a, b, (fieldA, fieldB) => subDateDecision(fieldA, fieldB, cfg))),
  reporterContext: (a, b) =>
    compositeDecision(
      subPairs(a, b, (fieldA, fieldB) =>
        subControlledDecision(fieldA, fieldB, reporterList(fieldA)),
      ),
    ),
  narrative: (a, b, cfg) => narrativeMatch(a, b, cfg).decision,
});

/**
 * The nine signal decisions of a pair (outcome, full-precision credit, absent reason),
 * in documented signal order (SIGNAL_IDS), without any display detail (task 6.7). Inputs
 * are ordered by Record_ID first, exactly as in comparePair, and the same rule functions
 * are used, so outcomes and credits are identical to those of comparePair. Used by
 * scorePairFast; nothing else is computed or returned.
 */
export function decideSignals(
  first: ComparableRecord,
  second: ComparableRecord,
  cfg: ScreeningConfig,
): SignalDecision[] {
  const [a, b] = orderByRecordId(first, second);
  return SIGNAL_IDS.map((id) => DECIDERS[id](a.signals[id], b.signals[id], cfg));
}
