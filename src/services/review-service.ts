// ReviewService: records one human Review_Disposition for one Candidate_Pair as one new
// Decision_Entry, committed through runWrite (task 9.3; design 2, 5.12, 7, 8.2, Error
// Handling; ADS-10.2, ADS-10.4, ADS-10.5, ADS-10.7 to ADS-10.10, ADS-11.1, ADS-11.3,
// ADS-11.4, ADS-12.3, ADS-17.3, ADS-20.10).
//
// In plain terms for the scientific lead:
// - A Review_Disposition is a person's screening judgment. This service never chooses,
//   suggests, or fills in a disposition, identity, or rationale, and never derives one from
//   the score, band, Conflicts, ranking, a shared Case_Reference, or earlier dispositions.
// - Steps of one submission, in this order; any refusal stores nothing:
//   1. The form is checked with the approved validateDispositionForm (missing disposition,
//      identity, or rationale). No operation marker is written for a refused form.
//   2. The identity and the rationale are screened with the approved screenValue. A strong
//      match anywhere refuses the whole submission; the result names only the field and the
//      pattern category. A weak (name-like) match is shown with the exact notice "This text
//      matches a name-like pattern and would be stored as [REDACTED]", and nothing is saved
//      until the reviewer accepts the redaction of that field; then only "[REDACTED]" is
//      stored for it. Accepting a redaction never overrides a strong match.
//   3. This tab must be the Writer_Tab (checked here, and again by runWrite before T1 and
//      immediately before T2).
//   4. runWrite('review-disposition'): in preparation, outside every write transaction, the
//      stored Candidate_Pair (Screening_Run_ID and Pair_Key named by the form), its
//      Screening_Run, and both stored cases are read and checked; the Decision_Entry_ID is
//      taken from the IdGenerator and the time from the Clock. T2 adds exactly this one
//      entry with add() and touches only decisionEntries, meta, and operations.
// - Every outcome that did not save returns the entered form values unchanged, so the form
//   keeps them (ADS-20.10). These values are transient form state for this tab only: they
//   are never stored, logged, or placed in a message. Messages contain only fixed text,
//   field labels, and category names.
// - Nothing here changes a stored case, Finding, Screening_Run, Candidate_Pair, earlier
//   Decision_Entry, or the reserved AI_Suggestion and Human_Decision stores. No disposition
//   is needed before any other action (ADS-10.10).
//
// Limits. Privacy screening is pattern-based: it can miss personal information and can
// flag harmless text, and passing it does not make text anonymous. The Decision_History is
// a local demonstration record, is not tamper-proof, and is not a regulatory-compliant
// audit trail. A disposition is not a final medical assessment.
import { SIGNAL_IDS } from '../core/config/index.ts';
import {
  currentDisposition,
  historyFor,
  validateDispositionForm,
  type DispositionFormField,
} from '../core/decisions/index.ts';
import { isIdentifier, isRecordId } from '../core/ids.ts';
import { screenValue, type PrivacyCategory } from '../core/privacy/screen.ts';
import { SIGNAL_OUTCOME_CODES } from '../core/screening/fast.ts';
import type {
  Clock,
  DecisionEntry,
  DispositionForm,
  IdGenerator,
  PairKey,
  ReadOnlyReason,
  RecordId,
  ScreeningRunId,
  SignalId,
  SignalOutcome,
  StoredCandidatePair,
  WriteResult,
} from '../core/types.ts';
import { decisionEntriesByPairKey } from '../storage/review-dispositions.ts';
import { getCandidatePair, getScreeningRun } from '../storage/rule-output.ts';
import { PreparationFailed, type RunWrite, type WriterRole } from '../storage/run-write.ts';
import type { PnssfDatabase } from '../storage/schema.ts';
import { getStoredCase } from '../storage/source-data.ts';
import { copy } from '../ui/copy.ts';

/** The two free-text fields of the review form that are privacy-screened. */
export type ReviewTextField = 'reviewerIdentity' | 'rationale';
const TEXT_FIELDS: readonly ReviewTextField[] = Object.freeze(['reviewerIdentity', 'rationale']);

/** Fictional identities offered by the form; each matches no privacy pattern (tested). */
export const FICTIONAL_REVIEWER_IDENTITIES: readonly string[] = Object.freeze([
  copy.reviewFictionalIdentityA,
  copy.reviewFictionalIdentityB,
  copy.reviewFictionalIdentityC,
]);

const FIELD_LABELS: Readonly<Record<DispositionFormField, string>> = Object.freeze({
  disposition: copy.reviewFieldDisposition,
  reviewerIdentity: copy.reviewFieldReviewerIdentity,
  rationale: copy.reviewFieldRationale,
});

/** The fixed label of a form field. */
export function reviewFieldLabel(field: DispositionFormField): string {
  return FIELD_LABELS[field];
}

/** The Candidate_Pair evidence the reviewer was shown: one pair of one Screening_Run. */
export interface ReviewTarget {
  runId: ScreeningRunId;
  pairKey: PairKey;
}

export interface DispositionSubmission {
  target: ReviewTarget;
  form: DispositionForm;
  /**
   * Fields whose weak-match notice the reviewer has seen and whose redaction to
   * "[REDACTED]" the reviewer accepted. Every redacted field must be listed; a strong match
   * is refused whatever is listed here.
   */
  acceptedRedactions?: readonly ReviewTextField[];
}

/** A strong match, described by field and category only (never by the matched text). */
export interface StrongMatchNotice {
  field: ReviewTextField;
  label: string;
  category: PrivacyCategory;
}

/** A weak match: the field will be stored as "[REDACTED]" if the reviewer accepts. */
export interface RedactionNotice {
  field: ReviewTextField;
  label: string;
  notice: string;
}

/** Result of checking a form before saving (usable by the form while the reviewer types). */
export type DispositionFormCheck =
  | { kind: 'incomplete'; missing: DispositionFormField[]; message: string }
  | { kind: 'privacy-refused'; matches: StrongMatchNotice[]; message: string }
  | {
      kind: 'ready';
      /** Fields that would be stored as "[REDACTED]"; empty when nothing matched. */
      redactions: RedactionNotice[];
      /** Exactly the texts that would be stored. */
      stored: { reviewerIdentity: string; rationale: string };
    };

type NotCommitted = Exclude<WriteResult<DecisionEntry>, { kind: 'committed' }>;

/** Outcome of one submission. Every outcome except 'committed' stored nothing. */
export type ReviewOutcome =
  | {
      kind: 'committed';
      entry: DecisionEntry;
      revision: number;
      notified: boolean;
      message: string;
    }
  | {
      kind: 'incomplete';
      missing: DispositionFormField[];
      message: string;
      form: DispositionForm;
    }
  | {
      kind: 'privacy-refused';
      matches: StrongMatchNotice[];
      message: string;
      form: DispositionForm;
    }
  | {
      kind: 'redaction-not-accepted';
      redactions: RedactionNotice[];
      message: string;
      form: DispositionForm;
    }
  | {
      kind: 'refused';
      reason: 'not-writer';
      readOnlyReason: ReadOnlyReason;
      message: string;
      form: DispositionForm;
    }
  /** The named pair, its run, or one of its cases is not stored (or is inconsistent). */
  | { kind: 'evidence-unavailable'; message: string; form: DispositionForm; write?: NotCommitted }
  /** Stale_Write, storage abort, lost writer role, or another preparation failure. */
  | { kind: 'not-saved'; message: string; form: DispositionForm; write: NotCommitted };

export interface ReviewServiceDependencies {
  /** Read access to the Local_Store; the one write goes through runWrite. */
  db: PnssfDatabase;
  /** runWrite created with this tab's WriterCoordinator (design 8.1, 8.2). */
  runWrite: RunWrite;
  /** The same writer role runWrite uses; checked before any marker is written. */
  writer: WriterRole;
  clock: Clock;
  ids: IdGenerator;
}

export interface ReviewService {
  /** Records one Review_Disposition as one new Decision_Entry, or stores nothing. */
  submitDisposition(submission: DispositionSubmission): Promise<ReviewOutcome>;
  /** Every Decision_Entry of the Pair_Key, oldest first (located by Pair_Key only). */
  historyForPair(pairKey: PairKey): Promise<DecisionEntry[]>;
  /** The Current_Disposition of the Pair_Key: latest recordedAt, ties by larger ID. */
  currentDispositionForPair(pairKey: PairKey): Promise<DecisionEntry | undefined>;
}
function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(items|field|category)\}/g, (_m, name: string) => values[name] ?? '');
}

/**
 * Checks a review form without storing anything: missing items first (design 7; ADS-10.3),
 * then privacy screening of identity and rationale (design 2; ADS-10.4, ADS-10.5). The form
 * is not changed. Matched text never appears in the result.
 */
export function checkDispositionForm(form: DispositionForm): DispositionFormCheck {
  const valid = validateDispositionForm(form);
  if (!valid.ok) {
    return {
      kind: 'incomplete',
      missing: [...valid.missing],
      message: fill(copy.reviewFormIncomplete, {
        items: valid.missing.map(reviewFieldLabel).join(', '),
      }),
    };
  }
  const strong: StrongMatchNotice[] = [];
  const redactions: RedactionNotice[] = [];
  const stored = { reviewerIdentity: form.reviewerIdentity, rationale: form.rationale };
  for (const field of TEXT_FIELDS) {
    const screened = screenValue(field, form[field]);
    const label = reviewFieldLabel(field);
    for (const match of screened.matches) {
      if (match.strength === 'strong') strong.push({ field, label, category: match.category });
    }
    if (screened.redacted && screened.matches.every((m) => m.strength === 'weak')) {
      redactions.push({ field, label, notice: copy.reviewWeakMatchNotice });
    }
    stored[field] = screened.value;
  }
  if (strong.length > 0) {
    const items = strong
      .map((m) => fill(copy.reviewStrongMatchItem, { field: m.label, category: m.category }))
      .join('; ');
    return {
      kind: 'privacy-refused',
      matches: strong,
      message: fill(copy.reviewStrongMatchRefused, { items }),
    };
  }
  return { kind: 'ready', redactions, stored };
}

/** Null only when the tab is confirmed as the Writer_Tab; fails closed like runWrite. */
function writerRefusal(writer: WriterRole): ReadOnlyReason | null {
  try {
    if (writer.role() === 'writer' && writer.readOnlyReason() === null) return null;
    return writer.readOnlyReason() ?? 'lock-request-failed';
  } catch {
    return 'lock-request-failed';
  }
}

/** The two Record_IDs of a well-formed Pair_Key (lower first), or null. */
function pairKeyIds(pairKey: unknown): [RecordId, RecordId] | null {
  if (typeof pairKey !== 'string') return null;
  const parts = pairKey.split('|');
  if (parts.length !== 2) return null;
  const [lower, higher] = parts;
  if (!isRecordId(lower) || !isRecordId(higher) || !(lower < higher)) return null;
  return [lower, higher];
}

const KNOWN_OUTCOMES: ReadonlySet<string> = new Set<string>(SIGNAL_OUTCOME_CODES);

/** The Signal_Outcome of each of the nine signals, exactly once each, or null. */
function outcomesOf(pair: StoredCandidatePair): Record<SignalId, SignalOutcome> | null {
  if (!Array.isArray(pair.signals) || pair.signals.length !== SIGNAL_IDS.length) return null;
  const found = new Map<string, SignalOutcome>();
  for (const result of pair.signals) {
    const signal: unknown = result.signal;
    const outcome: unknown = result.outcome;
    if (typeof signal !== 'string' || !(SIGNAL_IDS as readonly string[]).includes(signal)) {
      return null;
    }
    if (found.has(signal) || typeof outcome !== 'string' || !KNOWN_OUTCOMES.has(outcome)) {
      return null;
    }
    found.set(signal, outcome as SignalOutcome);
  }
  const outcomes: Partial<Record<SignalId, SignalOutcome>> = {};
  for (const signal of SIGNAL_IDS) {
    const outcome = found.get(signal);
    if (outcome === undefined) return null;
    outcomes[signal] = outcome;
  }
  return outcomes as Record<SignalId, SignalOutcome>;
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isIsoUtc(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_UTC.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/** Creates the ReviewService for one tab. */
export function createReviewService(deps: ReviewServiceDependencies): ReviewService {
  async function submitDisposition(submission: DispositionSubmission): Promise<ReviewOutcome> {
    // The entered values, kept for the form whatever happens; never stored unless committed.
    const form: DispositionForm = {
      disposition: submission.form.disposition,
      reviewerIdentity: submission.form.reviewerIdentity,
      rationale: submission.form.rationale,
    };
    const checked = checkDispositionForm(form);
    if (checked.kind === 'incomplete') {
      return { kind: 'incomplete', missing: checked.missing, message: checked.message, form };
    }
    if (checked.kind === 'privacy-refused') {
      return { kind: 'privacy-refused', matches: checked.matches, message: checked.message, form };
    }
    const accepted = new Set<string>(submission.acceptedRedactions ?? []);
    if (checked.redactions.some((r) => !accepted.has(r.field))) {
      return {
        kind: 'redaction-not-accepted',
        redactions: checked.redactions,
        message: copy.reviewRedactionNotAccepted,
        form,
      };
    }
    const readOnly = writerRefusal(deps.writer);
    if (readOnly !== null) {
      return {
        kind: 'refused',
        reason: 'not-writer',
        readOnlyReason: readOnly,
        message: copy.readOnlyExplanation,
        form,
      };
    }
    const runId: unknown = submission.target.runId;
    const recordIds = pairKeyIds(submission.target.pairKey);
    if (!isIdentifier('run', runId) || recordIds === null) {
      return { kind: 'evidence-unavailable', message: copy.reviewEvidenceUnavailable, form };
    }
    const pairKey: PairKey = `${recordIds[0]}|${recordIds[1]}`;
    // validateDispositionForm passed, so the disposition is one of the three values.
    const disposition = form.disposition as DecisionEntry['disposition'];
    const stored = checked.stored;
    let evidenceMissing = false;

    const write = await deps.runWrite<DecisionEntry>('review-disposition', async () => {
      const [pair, run, lower, higher] = await Promise.all([
        getCandidatePair(deps.db, runId, pairKey),
        getScreeningRun(deps.db, runId),
        getStoredCase(deps.db, recordIds[0]),
        getStoredCase(deps.db, recordIds[1]),
      ]);
      const outcomes = pair === undefined ? null : outcomesOf(pair);
      if (
        pair === undefined ||
        run === undefined ||
        lower === undefined ||
        higher === undefined ||
        outcomes === null ||
        pair.runId !== runId ||
        pair.pairKey !== pairKey ||
        pair.lowerId !== recordIds[0] ||
        pair.higherId !== recordIds[1] ||
        pair.configurationVersion !== run.configurationVersion ||
        pair.screenerVersion !== run.screenerVersion ||
        pair.normalizationVersion !== run.normalizationVersion
      ) {
        evidenceMissing = true;
        throw new PreparationFailed('unknown');
      }
      const decisionEntryId = deps.ids.next('dec');
      const recordedAt = deps.clock.nowUtc();
      if (!isIdentifier('dec', decisionEntryId) || !isIsoUtc(recordedAt)) {
        throw new PreparationFailed('unknown');
      }
      const entry: DecisionEntry = {
        decisionEntryId,
        pairKey,
        recordIds: [recordIds[0], recordIds[1]],
        caseReferences: [lower.caseReference.text, higher.caseReference.text],
        disposition,
        rationale: stored.rationale,
        reviewerIdentity: stored.reviewerIdentity,
        recordedAt,
        screeningRunId: runId,
        similarityTenths: pair.score.similarityTenths,
        band: pair.band,
        configurationVersion: pair.configurationVersion,
        signalOutcomes: outcomes,
        screenerVersion: pair.screenerVersion,
        normalizationVersion: pair.normalizationVersion,
      };
      return {
        kind: 'review-disposition',
        adds: [{ store: 'decisionEntries', items: [entry] }],
        result: entry,
      };
    });

    if (write.kind === 'committed') {
      return {
        kind: 'committed',
        entry: structuredClone(write.result),
        revision: write.revision,
        notified: write.notified,
        message: copy.reviewSaved,
      };
    }
    if (evidenceMissing) {
      return { kind: 'evidence-unavailable', message: copy.reviewEvidenceUnavailable, form, write };
    }
    const message = write.kind === 'not-writer' ? copy.readOnlyExplanation : write.message;
    return { kind: 'not-saved', message, form, write };
  }

  async function historyForPair(pairKey: PairKey): Promise<DecisionEntry[]> {
    return historyFor(pairKey, await decisionEntriesByPairKey(deps.db, pairKey));
  }

  async function currentDispositionForPair(pairKey: PairKey): Promise<DecisionEntry | undefined> {
    return currentDisposition(await historyForPair(pairKey));
  }

  return Object.freeze({ submitDisposition, historyForPair, currentDispositionForPair });
}
