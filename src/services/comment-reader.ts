// Read-only access to stored Reviewer_Comments for the Case detail view (task 13.3; design
// 12.4; INT-3.10, INT-5.1, INT-5.10).
//
// It only reads the reviewerComments store, through its by_recordId index, so it works in a
// Writer_Tab and in a Read_Only_Tab and never asks for writer access. It returns exactly the
// comments attached to the given Record_ID, never comments found through a Case_Reference,
// so records that share a Case_Reference keep their own comments. Comments are returned
// unchanged, oldest first, equal timestamps by Comment_ID.
import { chronologicalComments } from '../core/comments/index.ts';
import { isRecordId } from '../core/ids.ts';
import type { ReviewerComment } from '../core/types.ts';
import { reviewerCommentsByRecordId } from '../storage/reviewer-comments.ts';
import type { PnssfDatabase } from '../storage/schema.ts';

export interface CommentReader {
  /** The stored comments of exactly this Record_ID, oldest first; [] for any other text. */
  commentsForRecord(recordId: string): Promise<ReviewerComment[]>;
}

export function createCommentReader(deps: {
  openDatabase: () => Promise<PnssfDatabase>;
}): CommentReader {
  return Object.freeze({
    async commentsForRecord(recordId: string): Promise<ReviewerComment[]> {
      // Text that is not a Record_ID cannot have comments; storage is not opened for it.
      if (!isRecordId(recordId)) return [];
      const db = await deps.openDatabase();
      const stored = await reviewerCommentsByRecordId(db, recordId);
      return chronologicalComments(stored.filter((c) => c.recordId === recordId));
    },
  });
}
