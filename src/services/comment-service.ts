// CommentService: stores one Reviewer_Comment for one stored case, committed through runWrite
// (task 13.3; design 2, 8.2, 12.4, Error Handling; INT-2.4, INT-2.11, INT-3.10, INT-5.5 to
// INT-5.10).
//
// In plain terms for the scientific lead:
// - A Reviewer_Comment is a person's free-text note about one stored record. It is labelled
//   "Human comment" and is not a final medical assessment. This service never writes,
//   suggests, or completes a comment, a reviewer name, or a role label.
// - Steps of one submission, in this order; any refusal stores nothing:
//   1. The form is checked with validateCommentForm: the synthetic reviewer name, the role
//      label, and the comment text are each required; empty or white-space-only text counts
//      as missing. No operation marker is written and the Store_Revision does not change.
//   2. The three texts are screened with the accepted screenValue, the same rules as imported
//      values (INT-2.11). A strong match anywhere refuses the whole submission; the result
//      names only the field and the pattern category (INT-5.9). A weak (name-like) match is
//      stored only as "[REDACTED]", and only after the person accepted the redaction of that
//      field (the accepted review-form confirmation of design 2). Accepting a redaction never
//      overrides a strong match.
//   3. This tab must be the Writer_Tab (checked here, and again by runWrite before T1 and
//      immediately before T2).
//   4. runWrite('reviewer-comment'): in preparation, outside every write transaction, the
//      stored case is read by Record_ID; the Comment_ID is taken from the IdGenerator and the
//      time from the Clock. T2 adds exactly this one comment with add() and touches only
//      reviewerComments, meta, and operations (design 8.2 store scopes).
// - Every outcome that did not save returns the entered form values unchanged, so the form
//   keeps them. They are transient state of this tab: never stored, logged, or placed in an
//   outcome field other than `form`. Outcomes carry reason codes, field names, and category
//   names only; the page turns them into fixed text.
// - Nothing here changes a stored case, Normalized_Value, Finding, ValidationRun,
//   Import_Report, Screening_Run, Candidate_Pair, Decision_Entry, earlier comment, or the
//   reserved AI_Suggestion and Human_Decision stores (INT-3.10, INT-5.7).
//
// Limits. Privacy screening is pattern-based: it can miss personal information and can flag
// harmless text, and passing it does not make text anonymous. Only synthetic comments may be
// entered.
import {
  COMMENT_FORM_FIELDS,
  validateCommentForm,
  type CommentForm,
  type CommentFormField,
} from '../core/comments/index.ts';
import { isIdentifier, isRecordId } from '../core/ids.ts';
import { screenValue, type PrivacyCategory } from '../core/privacy/screen.ts';
import type {
  Clock,
  IdGenerator,
  ReadOnlyReason,
  RecordId,
  ReviewerComment,
  WriteResult,
} from '../core/types.ts';
import { PreparationFailed, type RunWrite, type WriterRole } from '../storage/run-write.ts';
import type { PnssfDatabase } from '../storage/schema.ts';
import { getStoredCase } from '../storage/source-data.ts';

/** A strong match, described by field and category only (never by the matched text). */
export interface CommentStrongMatch {
  field: CommentFormField;
  category: PrivacyCategory;
}

/** Result of checking a comment form before saving (usable while the person types). */
export type CommentFormCheck =
  | { kind: 'incomplete'; missing: CommentFormField[] }
  | { kind: 'privacy-refused'; matches: CommentStrongMatch[] }
  | {
      kind: 'ready';
      /** Fields that would be stored as "[REDACTED]"; empty when nothing matched. */
      redactions: CommentFormField[];
      /** Exactly the texts that would be stored. */
      stored: CommentForm;
    };

/**
 * Checks a comment form without storing anything: missing items first, then privacy
 * screening of all three texts. The form is not changed; matched text never appears in the
 * result (only in `stored`, and only when nothing matched for that field).
 */
export function checkCommentForm(form: CommentForm): CommentFormCheck {
  const valid = validateCommentForm(form);
  if (!valid.ok) return { kind: 'incomplete', missing: [...valid.missing] };
  const strong: CommentStrongMatch[] = [];
  const redactions: CommentFormField[] = [];
  const stored: CommentForm = {
    reviewerName: form.reviewerName,
    roleLabel: form.roleLabel,
    text: form.text,
  };
  for (const field of COMMENT_FORM_FIELDS) {
    const screened = screenValue(field, form[field]);
    for (const match of screened.matches) {
      if (match.strength === 'strong') strong.push({ field, category: match.category });
    }
    if (screened.redacted && screened.matches.every((m) => m.strength === 'weak')) {
      redactions.push(field);
    }
    stored[field] = screened.value;
  }
  if (strong.length > 0) return { kind: 'privacy-refused', matches: strong };
  return { kind: 'ready', redactions, stored };
}

export interface CommentSubmission {
  /** The Record_ID of the case detail view the comment was written on. */
  recordId: string;
  form: CommentForm;
  /**
   * Fields whose weak-match notice the person has seen and whose redaction to "[REDACTED]"
   * they accepted. Every redacted field must be listed; a strong match is refused whatever
   * is listed here.
   */
  acceptedRedactions?: readonly CommentFormField[];
}

type NotCommitted = Exclude<WriteResult<ReviewerComment>, { kind: 'committed' }>;

/** Outcome of one submission. Every outcome except 'committed' stored nothing. */
export type CommentOutcome =
  | { kind: 'committed'; comment: ReviewerComment; revision: number; notified: boolean }
  | { kind: 'incomplete'; missing: CommentFormField[]; form: CommentForm }
  | { kind: 'privacy-refused'; matches: CommentStrongMatch[]; form: CommentForm }
  | { kind: 'redaction-not-accepted'; redactions: CommentFormField[]; form: CommentForm }
  | { kind: 'refused'; reason: 'not-writer'; readOnlyReason: ReadOnlyReason; form: CommentForm }
  /** The Record_ID is not well formed or no case with it is stored. */
  | { kind: 'case-unavailable'; form: CommentForm; write?: NotCommitted }
  /** Stale_Write, storage abort, lost writer role, or another preparation failure. */
  | { kind: 'not-saved'; form: CommentForm; write: NotCommitted };

export interface CommentServiceDependencies {
  /** Read access to the Local_Store; the one write goes through runWrite. */
  db: PnssfDatabase;
  /** runWrite created with this tab's WriterCoordinator (design 8.1, 8.2). */
  runWrite: RunWrite;
  /** The same writer role runWrite uses; checked before any marker is written. */
  writer: WriterRole;
  clock: Clock;
  ids: IdGenerator;
}

export interface CommentService {
  /** Stores one Reviewer_Comment for one stored case, or stores nothing. */
  submitComment(submission: CommentSubmission): Promise<CommentOutcome>;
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

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function isIsoUtc(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_UTC.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/** Creates the CommentService for one tab. */
export function createCommentService(deps: CommentServiceDependencies): CommentService {
  async function submitComment(submission: CommentSubmission): Promise<CommentOutcome> {
    // The entered values, kept for the form whatever happens; never stored unless committed.
    const form: CommentForm = {
      reviewerName: submission.form.reviewerName,
      roleLabel: submission.form.roleLabel,
      text: submission.form.text,
    };
    const checked = checkCommentForm(form);
    if (checked.kind === 'incomplete') {
      return { kind: 'incomplete', missing: checked.missing, form };
    }
    if (checked.kind === 'privacy-refused') {
      return { kind: 'privacy-refused', matches: checked.matches, form };
    }
    const accepted = new Set<string>(submission.acceptedRedactions ?? []);
    if (checked.redactions.some((field) => !accepted.has(field))) {
      return { kind: 'redaction-not-accepted', redactions: checked.redactions, form };
    }
    const readOnly = writerRefusal(deps.writer);
    if (readOnly !== null) {
      return { kind: 'refused', reason: 'not-writer', readOnlyReason: readOnly, form };
    }
    const target: unknown = submission.recordId;
    if (!isRecordId(target)) return { kind: 'case-unavailable', form };
    const recordId: RecordId = target;
    const stored = checked.stored;
    const redacted = checked.redactions.length > 0;
    let caseMissing = false;

    const write = await deps.runWrite<ReviewerComment>('reviewer-comment', async () => {
      const record = await getStoredCase(deps.db, recordId);
      if (record === undefined || record.recordId !== recordId) {
        caseMissing = true;
        throw new PreparationFailed('unknown');
      }
      const commentId = deps.ids.next('com');
      const recordedAt = deps.clock.nowUtc();
      if (!isIdentifier('com', commentId) || !isIsoUtc(recordedAt)) {
        throw new PreparationFailed('unknown');
      }
      const comment: ReviewerComment = {
        commentId,
        recordId,
        reviewerName: stored.reviewerName,
        roleLabel: stored.roleLabel,
        text: stored.text,
        redacted,
        recordedAt,
        label: 'Human comment',
      };
      return {
        kind: 'reviewer-comment',
        adds: [{ store: 'reviewerComments', items: [comment] }],
        result: comment,
      };
    });

    if (write.kind === 'committed') {
      return {
        kind: 'committed',
        comment: structuredClone(write.result),
        revision: write.revision,
        notified: write.notified,
      };
    }
    if (caseMissing) return { kind: 'case-unavailable', form, write };
    return { kind: 'not-saved', form, write };
  }

  return Object.freeze({ submitComment });
}
