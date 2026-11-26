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
import { matchNarratives, matchTextItems, normalizeForComparison } from '../text/index.ts';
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

function absentResult(
  signal: SignalId,
  method: Method,
  reason: AbsentReason,
  sides: Sides,
): SignalResult {
  return result(signal, method, ABSENT_OUTCOME[reason], 0, sides, reason);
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
  const dateA = a.dates?.[0];
  const dateB = b.dates?.[0];
  const reason = strongest([
    a.absent ?? (dateA === undefined ? 'not-comparable' : null),
    b.absent ?? (dateB === undefined ? 'not-comparable' : null),
  ]);
  if (reason !== null || dateA === undefined || dateB === undefined) {
    return {
      ...absentResult('onsetDate', 'date-tolerance', reason ?? 'not-comparable', sides),
      ...extra,
    };
  }
  const outcome = compareDateValues(dateA, dateB, dateRuleOf(cfg, 'onsetDate'));
  const credit = dateCredit(outcome, setting(cfg, 'onsetDate', 'approximateCredit'));
  const absent = outcome === 'Not_Comparable' ? 'not-comparable' : null;
  return { ...result('onsetDate', 'date-tolerance', outcome, credit, sides, absent), ...extra };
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
function sortedIndices(items: readonly ListItem[]): number[] {
  return items
    .map((_, index) => index)
    .sort(
      (i, j) =>
        codeUnitOrder(items[i]?.comparisonValue ?? '', items[j]?.comparisonValue ?? '') || i - j,
    );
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
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const pairings: ItemPairing[] = [];
  const orderA = sortedIndices(a);
  const orderB = sortedIndices(b);

  for (const i of orderA) {
    const itemA = a[i];
    const j = orderB.find((k) => !usedB.has(k) && b[k]?.comparisonValue === itemA?.comparisonValue);
    if (itemA === undefined || j === undefined) continue;
    usedA.add(i);
    usedB.add(j);
    pairings.push(pairing('exact', itemA, b[j], 1));
  }

  const candidates: { i: number; j: number; similarity: number }[] = [];
  for (const i of orderA) {
    if (usedA.has(i)) continue;
    for (const j of orderB) {
      if (usedB.has(j)) continue;
      const match = matchTextItems(
        a[i]?.comparisonValue ?? '',
        b[j]?.comparisonValue ?? '',
        threshold,
      );
      if (match.outcome === 'Approximate_Match')
        candidates.push({ i, j, similarity: match.similarity });
    }
  }
  candidates.sort(
    (x, y) =>
      y.similarity - x.similarity ||
      codeUnitOrder(a[x.i]?.comparisonValue ?? '', a[y.i]?.comparisonValue ?? '') ||
      codeUnitOrder(b[x.j]?.comparisonValue ?? '', b[y.j]?.comparisonValue ?? '') ||
      x.i - y.i ||
      x.j - y.j,
  );
  for (const candidate of candidates) {
    if (usedA.has(candidate.i) || usedB.has(candidate.j)) continue;
    usedA.add(candidate.i);
    usedB.add(candidate.j);
    pairings.push(pairing('approximate', a[candidate.i], b[candidate.j], candidate.similarity));
  }

  for (const i of orderA)
    if (!usedA.has(i)) pairings.push(pairing('no-counterpart', a[i], undefined));
  for (const j of orderB)
    if (!usedB.has(j)) pairings.push(pairing('no-counterpart', undefined, b[j]));
  return pairings;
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
  const denominator = Math.max(usableA, usableB);
  if (usableA === 0 || usableB === 0 || denominator === 0) return 0;
  const exact = pairings.filter((p) => p.outcome === 'exact').length;
  const approximate = pairings.filter((p) => p.outcome === 'approximate').length;
  return (exact + approximateCredit * approximate) / denominator;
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

function compareList(
  id: 'suspectProducts' | 'eventTerms',
  a: SignalInput,
  b: SignalInput,
  cfg: ScreeningConfig,
): SignalResult {
  const sides = sidesOf(a, b);
  const itemsA = usableItems(a);
  const itemsB = usableItems(b);
  const reason = strongest([
    a.absent ?? (itemsA.length === 0 ? 'blank' : null),
    b.absent ?? (itemsB.length === 0 ? 'blank' : null),
  ]);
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
  if (reason !== null) return { ...absentResult(id, 'levenshtein', reason, sides), ...extra };
  const credit = listCredit(
    pairings,
    itemsA.length,
    itemsB.length,
    setting(cfg, id, 'approximateCredit'),
  );
  const outcome: SignalOutcome =
    credit >= 1 ? 'Exact_Match' : credit > 0 ? 'Approximate_Match' : 'No_Match';
  return {
    ...result(id, 'levenshtein', outcome, outcome === 'Exact_Match' ? 1 : credit, sides),
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Single-value signals

function compareCaseReference(a: SignalInput, b: SignalInput): SignalResult {
  const sides = sidesOf(a, b);
  const reason = strongest([a.absent, b.absent]);
  if (reason !== null) return absentResult('caseReference', 'exact', reason, sides);
  // An identical reference is supporting evidence only (ADS-3.3, ADS-3.4); every
  // other signal is still compared independently.
  return sides.comparisonA === sides.comparisonB
    ? result('caseReference', 'exact', 'Exact_Match', 1, sides)
    : result('caseReference', 'exact', 'No_Match', 0, sides);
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

function compareSex(a: SignalInput, b: SignalInput): SignalResult {
  const sides = sidesOf(a, b);
  const reason = strongest([
    a.absent ?? controlledReason(a.sourceFields[0], 'patient_sex'),
    b.absent ?? controlledReason(b.sourceFields[0], 'patient_sex'),
  ]);
  if (reason !== null) return absentResult('sex', 'controlled-value', reason, sides);
  // Different stated values that are both in the list are a Conflict (ADS-3.7).
  return sides.comparisonA === sides.comparisonB
    ? result('sex', 'controlled-value', 'Exact_Match', 1, sides)
    : result('sex', 'controlled-value', 'Conflict', 0, sides);
}

function compareAgeGroup(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalResult {
  const sides = sidesOf(a, b);
  const indexA = a.ageGroupIndex ?? null;
  const indexB = b.ageGroupIndex ?? null;
  const reason = strongest([
    a.absent ?? (indexA === null ? 'not-comparable' : null),
    b.absent ?? (indexB === null ? 'not-comparable' : null),
  ]);
  if (reason !== null || indexA === null || indexB === null) {
    return absentResult('ageGroup', 'age-group', reason ?? 'not-comparable', sides);
  }
  const withGroups: Sides = {
    ...sides,
    comparisonA: a.age?.groupId ?? '',
    comparisonB: b.age?.groupId ?? '',
  };
  const steps = Math.abs(indexA - indexB);
  if (steps === 0) return result('ageGroup', 'age-group', 'Exact_Match', 1, withGroups);
  if (steps >= 2) return result('ageGroup', 'age-group', 'Conflict', 0, withGroups);
  return cfg.adjacentAgeGroups === 'approximate'
    ? result(
        'ageGroup',
        'age-group',
        'Approximate_Match',
        setting(cfg, 'ageGroup', 'approximateCredit'),
        withGroups,
      )
    : result('ageGroup', 'age-group', 'No_Match', 0, withGroups);
}

function compareNarrative(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalResult {
  const sides = sidesOf(a, b);
  const reason = strongest([a.absent, b.absent]);
  if (reason !== null || sides.comparisonA === '' || sides.comparisonB === '') {
    return absentResult('narrative', 'jaccard', reason ?? 'not-comparable', sides);
  }
  const match = matchNarratives(sides.comparisonA, sides.comparisonB, cfg.narrativeThreshold);
  const credit =
    match.outcome === 'Exact_Match'
      ? 1
      : match.outcome === 'Approximate_Match'
        ? setting(cfg, 'narrative', 'approximateCredit')
        : 0;
  return {
    ...result('narrative', match.method, match.outcome, credit, sides),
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

function compareSubDate(
  signal: 'otherDates',
  a: SourceFieldInput,
  b: SourceFieldInput,
  cfg: ScreeningConfig,
): SignalResult {
  const sides = subSides(a, b);
  const reason = strongest([
    a.absent ?? (a.date === undefined ? 'not-comparable' : null),
    b.absent ?? (b.date === undefined ? 'not-comparable' : null),
  ]);
  if (reason !== null || a.date === undefined || b.date === undefined) {
    return {
      ...absentResult(signal, 'date-tolerance', reason ?? 'not-comparable', sides),
      field: a.field,
    };
  }
  // A composite signal never gives a Conflict, so the conflict rule is off here.
  const outcome = compareDateValues(a.date, b.date, dateRuleOf(cfg, signal));
  const credit = dateCredit(outcome, setting(cfg, signal, 'approximateCredit'));
  const absent = outcome === 'Not_Comparable' ? 'not-comparable' : null;
  return { ...result(signal, 'date-tolerance', outcome, credit, sides, absent), field: a.field };
}

function compareSubControlled(
  signal: 'reporterContext',
  a: SourceFieldInput,
  b: SourceFieldInput,
  list: ControlledField,
): SignalResult {
  const sides = subSides(a, b);
  const reason = strongest([controlledReason(a, list), controlledReason(b, list)]);
  if (reason !== null) {
    return { ...absentResult(signal, 'controlled-value', reason, sides), field: a.field };
  }
  const outcome: SignalOutcome =
    a.comparisonValue === b.comparisonValue ? 'Exact_Match' : 'No_Match';
  return {
    ...result(signal, 'controlled-value', outcome, outcome === 'Exact_Match' ? 1 : 0, sides),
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
 */
function composite(
  signal: 'otherDates' | 'reporterContext',
  a: SignalInput,
  b: SignalInput,
  subResults: SignalResult[],
): SignalResult {
  const sides = sidesOf(a, b);
  const compared = subResults.filter((sub) => COMPARED.has(sub.outcome));
  // A left-out sub-attribute (blank, unknown, redacted, unreadable, or not resolvable)
  // never adds credit, and the result says that the evidence is incomplete.
  const incompleteEvidence = compared.length < subResults.length;
  if (compared.length === 0) {
    const reason = strongest(subResults.map((sub) => sub.absentReason)) ?? 'not-comparable';
    return { ...absentResult(signal, 'composite', reason, sides), subResults, incompleteEvidence };
  }
  const credit = compared.reduce((sum, sub) => sum + sub.credit, 0) / compared.length;
  const allExact = compared.every((sub) => sub.outcome === 'Exact_Match');
  const outcome: SignalOutcome = allExact
    ? 'Exact_Match'
    : credit > 0
      ? 'Approximate_Match'
      : 'No_Match';
  return {
    ...result(signal, 'composite', outcome, allExact ? 1 : credit, sides),
    subResults,
    incompleteEvidence,
  };
}

function compareOtherDates(a: SignalInput, b: SignalInput, cfg: ScreeningConfig): SignalResult {
  const subResults = a.sourceFields.flatMap((fieldA, index) => {
    const fieldB = b.sourceFields[index];
    return fieldB === undefined ? [] : [compareSubDate('otherDates', fieldA, fieldB, cfg)];
  });
  return composite('otherDates', a, b, subResults);
}

function compareReporter(a: SignalInput, b: SignalInput): SignalResult {
  const subResults = a.sourceFields.flatMap((fieldA, index) => {
    const fieldB = b.sourceFields[index];
    if (fieldB === undefined) return [];
    const list: ControlledField =
      fieldA.field === 'reporter_country' ? 'reporter_country' : 'reporter_qualification';
    return [compareSubControlled('reporterContext', fieldA, fieldB, list)];
  });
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
