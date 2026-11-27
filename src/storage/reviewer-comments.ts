// Reviewer_Comment repository (task 8.1). Comments are free text by a person about one
// case. They are kept in their own `reviewerComments` store, apart from Source_Data, Rule_Output,
// and Review_Dispositions (INT-3.10). A comment is never a Decision_Entry.
// The only write is add(); there is no edit or delete function.
import type { CommentId, RecordId, ReviewerComment } from '../core/types.ts';
import type { PnssfDatabase, PnssfWriteTransaction } from './schema.ts';

export async function addReviewerComment(
  tx: PnssfWriteTransaction,
  comment: ReviewerComment,
): Promise<void> {
  await tx.objectStore('reviewerComments').add(comment);
}

export function getReviewerComment(
  db: PnssfDatabase,
  commentId: CommentId,
): Promise<ReviewerComment | undefined> {
  return db.get('reviewerComments', commentId);
}

export function reviewerCommentsByRecordId(
  db: PnssfDatabase,
  recordId: RecordId,
): Promise<ReviewerComment[]> {
  return db.getAllFromIndex('reviewerComments', 'by_recordId', recordId);
}
