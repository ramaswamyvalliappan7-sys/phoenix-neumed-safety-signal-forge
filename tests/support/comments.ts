// Helpers for the Reviewer_Comment tests (task 13.3). Every value is invented: the baseline
// synthetic case, short case references such as "SYN-0001", fictional reviewer names and role
// labels, synthetic comment text, and planted identifier-like strings from the privacy corpus
// (tests/fixtures/privacy-corpus; each test checks them against the unchanged screener).
//
// The fixture stores invented cases directly (as an earlier committed import would have),
// including two records that share one Case_Reference, then commits one real Screening_Run
// through the real ScreeningService, one real Decision_Entry through the real ReviewService,
// and invented import and validation rule output, so that every store a comment must leave
// unchanged holds data.
import type { IdGenerator, IsoUtc, RecordId, StoredCase } from '../../src/core/types.ts';
import type { CommentForm } from '../../src/core/comments/index.ts';
import { createCommentReader, type CommentReader } from '../../src/services/comment-reader.ts';
import {
  createCommentService,
  type CommentOutcome,
  type CommentService,
} from '../../src/services/comment-service.ts';
import {
  createRunWrite,
  type PnssfDatabase,
  type RunWrite,
  type WriterRole,
} from '../../src/storage/index.ts';
import { BATCH_1, recId } from './candidate.ts';
import {
  createFixedStepClock,
  createSequentialIdGenerator,
  type FixedStepClock,
  type SequentialIdGenerator,
} from './fakes.ts';
import { WRITER } from './import.ts';
import { RATIONALE_OK, reviewHarness } from './review.ts';
import { demoCase, screeningHarness, seedCases } from './screening.ts';
import { commit, finding, importBatch, importReport, validationRun, valId } from './storage.ts';

export const T_COMMENT: IsoUtc = '2026-11-06T09:30:00.000Z';
export const NAME_OK = 'Reviewer A (demo)';
export const ROLE_OK = 'Drug safety physician (demo)';
export const TEXT_OK =
  'Synthetic note: onset date and product agree with the narrative; checked for practice.';

/** Planted strings from tests/fixtures/privacy-corpus (checked against the screener in tests). */
export const PLANTED_COMMENT = {
  strongEmail: 'Reviewer at reviewer.demo@example.invalid',
  strongMrn: 'Patient MRN 0000000',
  strongPhone: '+00 000 000 0000',
  weakHonorific: 'Dr Alpha',
  weakPair: 'Seen by Reviewer Alpha',
  weakText: 'Agreed with Mr. Example after review',
  /** A strong and a weak pattern in the same value. */
  strongAndWeak: 'Dr Alpha at reviewer.demo@example.invalid',
} as const;

export function commentForm(extra: Partial<CommentForm> = {}): CommentForm {
  return { reviewerName: NAME_OK, roleLabel: ROLE_OK, text: TEXT_OK, ...extra };
}

export interface CommentFixture {
  /** Records 1 to 4; records 1 and 4 share the Case_Reference "SYN-0001". */
  cases: StoredCase[];
  ids: RecordId[];
}

/** Stores four invented cases, one Screening_Run, one Decision_Entry, and rule output. */
export async function commentFixture(db: PnssfDatabase): Promise<CommentFixture> {
  const cases = [
    demoCase(recId(1), 'SYN-0001'),
    demoCase(recId(2), 'SYN-0002'),
    demoCase(recId(3), 'SYN-0003', 'other'),
    demoCase(recId(4), 'SYN-0001'),
  ];
  await seedCases(db, cases);
  const screened = await screeningHarness(db).service.startFullScreeningRun();
  if (screened.kind !== 'committed') throw new Error(`fixture run not committed: ${screened.kind}`);
  const pairs = await db.getAllFromIndex('candidatePairs', 'by_runId', screened.run.screeningRunId);
  const first = pairs.sort((a, b) => (a.pairKey < b.pairKey ? -1 : 1))[0];
  if (first === undefined) throw new Error('fixture run stored no Candidate_Pair');
  const reviewed = await reviewHarness(db).service.submitDisposition({
    target: { runId: screened.run.screeningRunId, pairKey: first.pairKey },
    form: {
      disposition: 'Potential duplicate',
      reviewerIdentity: 'Reviewer B (demo), drug safety physician',
      rationale: RATIONALE_OK,
    },
  });
  if (reviewed.kind !== 'committed') throw new Error(`fixture review not committed`);
  await commit(db, ['batches', 'importReports', 'validationRuns', 'findings'], async (tx) => {
    await tx.objectStore('batches').add(importBatch(BATCH_1, '2026-11-02T14:05:09.123Z'));
    await tx
      .objectStore('importReports')
      .add(importReport('rep_demo_1', '2026-11-02T14:05:09.123Z'));
    await tx
      .objectStore('validationRuns')
      .add(validationRun(valId(1), '2026-11-02T14:05:09.123Z', [recId(1), recId(2), recId(3)]));
    await tx.objectStore('findings').add(finding('fnd_demo_1', recId(1), valId(1), 'BLANK-DOSE'));
    await tx.objectStore('findings').add(finding('fnd_demo_2', null, null, 'DUP-REF'));
  });
  return { cases, ids: cases.map((c) => c.recordId) };
}

export interface CommentHarness {
  service: CommentService;
  reader: CommentReader;
  ids: SequentialIdGenerator;
  clock: FixedStepClock;
  runWrite: RunWrite;
}

export function commentHarness(
  db: PnssfDatabase,
  options: {
    writer?: WriterRole;
    /** Replaces the sequential identifiers (for example to force a duplicate key). */
    ids?: IdGenerator;
    idStart?: number;
    clockStart?: IsoUtc;
    clockStepMs?: number;
    /** Wraps the real runWrite, for example to hold preparation at a gate. */
    wrap?: (runWrite: RunWrite) => RunWrite;
  } = {},
): CommentHarness {
  const ids = createSequentialIdGenerator(options.idStart ?? 0x400000);
  const clock = createFixedStepClock(options.clockStart ?? T_COMMENT, options.clockStepMs ?? 1000);
  const writer = options.writer ?? WRITER;
  const base = createRunWrite({
    db,
    writer,
    clock,
    ids: options.ids ?? ids,
    tabSession: 'tab_demo_comment',
  });
  const runWrite = options.wrap?.(base) ?? base;
  const service = createCommentService({ db, runWrite, writer, clock, ids: options.ids ?? ids });
  const reader = createCommentReader({ openDatabase: () => Promise.resolve(db) });
  return { service, reader, ids, clock, runWrite };
}

export type CommittedComment = Extract<CommentOutcome, { kind: 'committed' }>;
export function mustCommitComment(outcome: CommentOutcome): CommittedComment {
  if (outcome.kind !== 'committed') throw new Error(`expected committed, got ${outcome.kind}`);
  return outcome;
}
