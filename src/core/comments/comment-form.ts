// Reviewer_Comment form logic (task 13.3; design 7, 12.4; INT-5.5, INT-5.8, INT-5.10).
//
// Pure functions only: no storage, UI, clock, or randomness. In plain terms for the
// scientific lead:
// - A Reviewer_Comment is written by a person with a synthetic reviewer name and a role
//   label (glossary, INT-5.5). All three items are required. A missing item is never filled
//   in with an invented name, role, or text.
// - An item is missing when it is empty or consists only of white space (the same rule as
//   the disposition form, isMissingText). Text is checked as given and is not trimmed or
//   changed.
// - Stored comments of one Record_ID are shown oldest first; equal timestamps are ordered by
//   Comment_ID, so the order is the same on every device. No comment is merged, dropped,
//   or replaced.
import { isMissingText } from '../decisions/disposition.ts';
import type { ReviewerComment } from '../types.ts';

/** The three items of the Reviewer_Comment form, in form order. */
export type CommentFormField = 'reviewerName' | 'roleLabel' | 'text';

export const COMMENT_FORM_FIELDS: readonly CommentFormField[] = Object.freeze([
  'reviewerName',
  'roleLabel',
  'text',
]);

/** The values entered in the Reviewer_Comment form (transient form state). */
export interface CommentForm {
  reviewerName: string;
  roleLabel: string;
  text: string;
}

export type CommentFormValidation = { ok: true } | { ok: false; missing: CommentFormField[] };

/**
 * Lists every missing item once, in form order; accepts the form only when the synthetic
 * reviewer name, the role label, and the comment text are all present (INT-5.5, INT-5.8).
 * A value that is not text counts as missing. The form is not changed.
 */
export function validateCommentForm(form: CommentForm): CommentFormValidation {
  const values: Readonly<Record<CommentFormField, unknown>> = {
    reviewerName: form.reviewerName,
    roleLabel: form.roleLabel,
    text: form.text,
  };
  const missing = COMMENT_FORM_FIELDS.filter((field) => isMissingText(values[field]));
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

function recordedAtMs(comment: ReviewerComment): number {
  const text: unknown = comment.recordedAt;
  const ms = typeof text === 'string' ? Date.parse(text) : Number.NaN;
  // A timestamp that cannot be read is placed after every readable one; it is still shown.
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

/**
 * The given comments oldest first: earlier recordedAt first, equal timestamps by Comment_ID
 * ascending (JavaScript string order). Returns a new array of the same, unchanged comments.
 */
export function chronologicalComments(comments: readonly ReviewerComment[]): ReviewerComment[] {
  return comments
    .map((comment) => ({ ms: recordedAtMs(comment), comment }))
    .sort((a, b) => {
      if (a.ms !== b.ms) return a.ms < b.ms ? -1 : 1;
      const x = a.comment.commentId;
      const y = b.comment.commentId;
      return x < y ? -1 : x > y ? 1 : 0;
    })
    .map((timed) => timed.comment);
}
