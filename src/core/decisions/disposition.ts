// Review disposition logic (task 7.1; design 5.12 and 7; ADS-10.1, ADS-10.3, ADS-11.5,
// ADS-11.7, ADS-11.8).
//
// Pure and deterministic. Inputs are only read and never changed; nothing is stored,
// logged, or sent anywhere, and no clock, random number, AI service, or network is used.
//
// In plain terms for the scientific lead:
// - validateDispositionForm checks that a person chose one of the three dispositions and
//   entered a reviewer identity and a rationale. It never chooses a disposition, never
//   fills in an identity or rationale, and never derives a disposition from the score,
//   band, or Signal_Outcomes. Text is checked as given and is not trimmed or changed.
// - currentDisposition picks the most recent Decision_Entry: latest recordedAt, and for
//   equal timestamps the larger Decision_Entry_ID (string order of UTF-16 code units).
// - historyFor returns every Decision_Entry of one Pair_Key, oldest first. Case_References
//   are never used to find entries, so two pairs with the same Case_References keep
//   separate histories.
// - evidenceChanged compares what the reviewer saw with the latest result for the same
//   Pair_Key: the Similarity_Score (integer tenths), each of the nine Signal_Outcomes (by
//   signal, not by array position), the Configuration_Version, the screener version, and
//   the normalization version. evidenceChangedNotice names each difference with a fixed
//   template and adds a separate sentence when the latest run no longer lists the pair.
//
// Not done here (assigned to later tasks): privacy screening of identity and rationale at
// the save boundary (ADS-10.4, ADS-10.5; task 9.3 ReviewService), add-only storage of
// Decision_Entries (task 8.1), and transactional writes (task 8.2). A disposition is a
// human screening judgment, not a final medical assessment, and the local Decision_History
// is a demonstration record, not tamper-proof and not a regulatory-compliant audit trail.
//
// Inputs that are inconsistent (a timestamp that is not a UTC ISO 8601 timestamp, a
// missing, repeated, or unknown signal, an unknown Signal_Outcome, a score that is not a
// whole number of tenths from 0 to 1000, or a snapshot for a different Pair_Key) are
// refused with a RangeError rather than compared.
import { SIGNAL_IDS, SIGNAL_LABELS } from '../config/index.ts';
import { SIGNAL_OUTCOME_CODES } from '../screening/fast.ts';
import type {
  CandidatePairSnapshot,
  ConfigurationVersion,
  DecisionEntry,
  Disposition,
  DispositionForm,
  PairKey,
  SignalId,
  SignalOutcome,
} from '../types.ts';

/** The three Review_Disposition values, in the documented order (ADS-10.1). */
export const DISPOSITIONS: readonly Disposition[] = Object.freeze([
  'Potential duplicate',
  'Not a duplicate',
  'Insufficient information',
]);

export type DispositionFormField = 'disposition' | 'reviewerIdentity' | 'rationale';

/** Form fields in the fixed order used for the list of missing items (ADS-10.3). */
export const DISPOSITION_FORM_FIELDS: readonly DispositionFormField[] = Object.freeze([
  'disposition',
  'reviewerIdentity',
  'rationale',
]);

export type DispositionFormCheck = { ok: true } | { ok: false; missing: DispositionFormField[] };

/** True only for one of the three Review_Disposition values, compared exactly. */
export function isDisposition(value: unknown): value is Disposition {
  return typeof value === 'string' && (DISPOSITIONS as readonly string[]).includes(value);
}

// Unicode White_Space characters plus U+FEFF (which JavaScript's String.prototype.trim
// also removes). Zero-width characters such as U+200B are not white space in Unicode and
// are therefore content.
const ONLY_WHITE_SPACE = /^[\p{White_Space}\uFEFF]*$/u;

/** True for text that is not a string, is empty, or consists only of white space. */
export function isMissingText(value: unknown): boolean {
  return typeof value !== 'string' || ONLY_WHITE_SPACE.test(value);
}

/**
 * Checks a review form (design 7; ADS-10.1, ADS-10.3). The disposition must be exactly one
 * of the three values; any other value, null, or an absent value is reported as missing.
 * The reviewer identity and the rationale are missing when empty or only white space.
 * Missing items are listed once each, in the order disposition, reviewerIdentity,
 * rationale. The form is not changed.
 */
export function validateDispositionForm(f: DispositionForm): DispositionFormCheck {
  const missing: DispositionFormField[] = [];
  if (!isDisposition(f.disposition)) missing.push('disposition');
  if (isMissingText(f.reviewerIdentity)) missing.push('reviewerIdentity');
  if (isMissingText(f.rationale)) missing.push('rationale');
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

function refuse(message: string): never {
  throw new RangeError(message);
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** Milliseconds of a Decision_Entry's recordedAt; refuses text that is not a real UTC time. */
function recordedAtMs(e: DecisionEntry): number {
  const text: unknown = e.recordedAt;
  const ms = typeof text === 'string' && ISO_UTC.test(text) ? Date.parse(text) : Number.NaN;
  if (
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 19) !== (text as string).slice(0, 19)
  ) {
    refuse(
      `Decision_Entry ${String(e.decisionEntryId)} has a recordedAt that is not a UTC ISO 8601 timestamp.`,
    );
  }
  return ms;
}

interface Timed {
  ms: number;
  entry: DecisionEntry;
}

/** Chronological order: earlier recordedAt first; equal times by Decision_Entry_ID. */
function chronological(a: Timed, b: Timed): number {
  if (a.ms !== b.ms) return a.ms < b.ms ? -1 : 1;
  const x = a.entry.decisionEntryId;
  const y = b.entry.decisionEntryId;
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * The Current_Disposition among the given entries (design 7; ADS-11.5): the entry with the
 * latest recordedAt, and for equal timestamps the larger Decision_Entry_ID. Undefined when
 * there are no entries. The array order, the score, and the disposition value play no part.
 * Pass the result of historyFor to get the Current_Disposition of one Pair_Key.
 */
export function currentDisposition(entries: DecisionEntry[]): DecisionEntry | undefined {
  let latest: Timed | undefined;
  for (const entry of entries) {
    const timed = { ms: recordedAtMs(entry), entry };
    if (latest === undefined || chronological(timed, latest) > 0) latest = timed;
  }
  return latest?.entry;
}

/**
 * Every Decision_Entry of exactly this Pair_Key, oldest first (design 7; ADS-11.6, ADS-11.8);
 * equal timestamps are ordered by Decision_Entry_ID, ascending, so the last entry is the
 * Current_Disposition. Returns a new array of the same, unchanged entries; earlier and
 * repeated dispositions are all kept.
 */
export function historyFor(pairKey: PairKey, entries: DecisionEntry[]): DecisionEntry[] {
  return entries
    .filter((entry) => entry.pairKey === pairKey)
    .map((entry) => ({ ms: recordedAtMs(entry), entry }))
    .sort(chronological)
    .map((timed) => timed.entry);
}

/**
 * Every given Decision_Entry, of all Pair_Keys, in the same chronological order as historyFor
 * (task 11.6; design 7; ADS-11.5, ADS-11.6): earlier recordedAt first, and equal timestamps
 * by Decision_Entry_ID, ascending. Returns a new array of the same, unchanged entries; no
 * entry is merged, dropped, or replaced, and repeated dispositions of one pair are all kept.
 */
export function chronologicalEntries(entries: DecisionEntry[]): DecisionEntry[] {
  return entries
    .map((entry) => ({ ms: recordedAtMs(entry), entry }))
    .sort(chronological)
    .map((timed) => timed.entry);
}
/** One difference between a Decision_Entry's evidence and the latest result. */
export type EvidenceChange =
  | { kind: 'configuration'; from: ConfigurationVersion; to: ConfigurationVersion }
  | { kind: 'screenerVersion'; from: string; to: string }
  | { kind: 'normalizationVersion'; from: string; to: string }
  | { kind: 'score'; fromTenths: number; toTenths: number }
  | { kind: 'signalOutcome'; signal: SignalId; from: SignalOutcome; to: SignalOutcome };

const KNOWN_SIGNALS: ReadonlySet<string> = new Set<string>(SIGNAL_IDS);
const KNOWN_OUTCOMES: ReadonlySet<string> = new Set<string>(SIGNAL_OUTCOME_CODES);

function checkScore(tenths: unknown, where: string): number {
  if (typeof tenths !== 'number' || !Number.isInteger(tenths) || tenths < 0 || tenths > 1000) {
    refuse(`${where} score must be a whole number of tenths from 0 to 1000.`);
  }
  return tenths;
}

function checkOutcome(outcome: unknown, where: string, signal: SignalId): SignalOutcome {
  if (typeof outcome !== 'string' || !KNOWN_OUTCOMES.has(outcome)) {
    refuse(`${where} has no known Signal_Outcome for signal ${signal}.`);
  }
  return outcome as SignalOutcome;
}

/** The latest Signal_Outcome of each signal, looked up by SignalId. */
function latestOutcomes(latest: CandidatePairSnapshot): Map<SignalId, SignalOutcome> {
  const found = new Map<SignalId, SignalOutcome>();
  for (const result of latest.signals) {
    const signal: unknown = result.signal;
    if (typeof signal !== 'string' || !KNOWN_SIGNALS.has(signal)) {
      refuse('The latest result contains an unknown signal.');
    }
    const id = signal as SignalId;
    if (found.has(id)) refuse(`The latest result contains signal ${id} more than once.`);
    found.set(id, checkOutcome(result.outcome, 'The latest result', id));
  }
  return found;
}

/**
 * Every difference between the evidence stored in a Decision_Entry and the latest result
 * for the same Pair_Key, in the fixed order: configuration, screener version,
 * normalization version, score, then Signal_Outcomes in the documented signal order
 * (design 5.12). Empty when all five kinds of evidence agree. The listing status is not
 * evidence and is reported separately by evidenceChangedNotice.
 */
export function evidenceChanges(
  current: DecisionEntry,
  latest: CandidatePairSnapshot,
): EvidenceChange[] {
  if (current.pairKey !== latest.pairKey) {
    refuse('evidenceChanged compares results of the same Pair_Key only.');
  }
  const fromTenths = checkScore(current.similarityTenths, 'The Decision_Entry');
  const toTenths = checkScore(latest.score.similarityTenths, 'The latest result');
  const outcomes = latestOutcomes(latest);
  const changes: EvidenceChange[] = [];
  if (current.configurationVersion !== latest.configurationVersion) {
    changes.push({
      kind: 'configuration',
      from: current.configurationVersion,
      to: latest.configurationVersion,
    });
  }
  if (current.screenerVersion !== latest.screenerVersion) {
    changes.push({
      kind: 'screenerVersion',
      from: current.screenerVersion,
      to: latest.screenerVersion,
    });
  }
  if (current.normalizationVersion !== latest.normalizationVersion) {
    changes.push({
      kind: 'normalizationVersion',
      from: current.normalizationVersion,
      to: latest.normalizationVersion,
    });
  }
  if (fromTenths !== toTenths) changes.push({ kind: 'score', fromTenths, toTenths });
  for (const signal of SIGNAL_IDS) {
    const from = checkOutcome(current.signalOutcomes[signal], 'The Decision_Entry', signal);
    const to = outcomes.get(signal);
    if (to === undefined) refuse(`The latest result has no outcome for signal ${signal}.`);
    if (from !== to) changes.push({ kind: 'signalOutcome', signal, from, to });
  }
  return changes;
}

/**
 * True exactly when the Similarity_Score, any Signal_Outcome, the Configuration_Version,
 * the screener version, or the normalization version differs between the Decision_Entry
 * and the latest result for the same Pair_Key (design 5.12 and 7; ADS-11.7). Refuses a
 * snapshot of a different Pair_Key.
 */
export function evidenceChanged(current: DecisionEntry, latest: CandidatePairSnapshot): boolean {
  return evidenceChanges(current, latest).length > 0;
}

/**
 * Every fixed text of the Evidence_Changed_Notice (design 5.12 and 7). Placeholders:
 * {from} and {to} are replaced by stored version identifiers, by a score in points with one
 * decimal ("74.8", "70.0"), or by Signal_Outcome identifiers; {signal} by the fixed signal
 * name (SIGNAL_LABELS). Nothing else is inserted: no Case_Reference, rationale, reviewer
 * identity, or Source_Data. Every text here is scanned for forbidden wording by the tests.
 */
export const EVIDENCE_CHANGED_NOTICE_TEXT = Object.freeze({
  intro: 'Evidence changed since this disposition: ',
  separator: '; ',
  end: '.',
  parts: Object.freeze({
    configuration: 'configuration {from} \u2192 {to}',
    screenerVersion: 'screener version {from} \u2192 {to}',
    normalizationVersion: 'normalization version {from} \u2192 {to}',
    score: 'score {from} \u2192 {to} points',
    signalOutcome: '{signal} outcome {from} \u2192 {to}',
  }),
  notListed: 'This pair is no longer listed at the Reporting_Threshold.',
});

/** A score in integer tenths as points with one decimal: 748 -> "74.8", 700 -> "70.0". */
export function scoreTenthsText(tenths: number): string {
  checkScore(tenths, 'A');
  return `${String(Math.floor(tenths / 10))}.${String(tenths % 10)}`;
}

function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(signal|from|to)\}/g, (_match, name: string) => values[name] ?? '');
}

function changeText(change: EvidenceChange): string {
  const parts = EVIDENCE_CHANGED_NOTICE_TEXT.parts;
  switch (change.kind) {
    case 'score':
      return fill(parts.score, {
        from: scoreTenthsText(change.fromTenths),
        to: scoreTenthsText(change.toTenths),
      });
    case 'signalOutcome':
      return fill(parts.signalOutcome, {
        signal: SIGNAL_LABELS[change.signal],
        from: change.from,
        to: change.to,
      });
    default:
      return fill(parts[change.kind], { from: change.from, to: change.to });
  }
}

/**
 * The Evidence_Changed_Notice for the Current_Disposition's entry and the latest result
 * for its Pair_Key (design 5.12 and 7; ADS-11.7), or null when nothing is to be shown.
 * The first sentence names every changed kind of evidence with its earlier and latest
 * value, in the order of evidenceChanges. When the latest result is not listed (the
 * stored decision snapshot is used), the separate sentence "This pair is no longer listed
 * at the Reporting_Threshold." is added; it does not say that the pair was removed or
 * that it is not a duplicate, and it does not by itself make evidenceChanged true.
 */
export function evidenceChangedNotice(
  current: DecisionEntry,
  latest: CandidatePairSnapshot,
): string | null {
  const changes = evidenceChanges(current, latest);
  const sentences: string[] = [];
  if (changes.length > 0) {
    const text = EVIDENCE_CHANGED_NOTICE_TEXT;
    sentences.push(text.intro + changes.map(changeText).join(text.separator) + text.end);
  }
  if (!latest.listed) sentences.push(EVIDENCE_CHANGED_NOTICE_TEXT.notListed);
  return sentences.length === 0 ? null : sentences.join(' ');
}
