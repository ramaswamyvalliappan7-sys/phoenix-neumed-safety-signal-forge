// Helpers for the ReviewService tests (task 9.3). Every value is invented: the baseline
// synthetic case, short case references such as "SYN-0001", fictional reviewer identities,
// synthetic rationale text, and planted identifier-like strings from the privacy corpus.
//
// The fixture stores invented cases directly (as an earlier committed import would have)
// and then commits one real Screening_Run through the real ScreeningService, so every
// Candidate_Pair a review refers to is real rule output stored by the accepted code.
import type {
  DispositionForm,
  IdGenerator,
  PairKey,
  ScreeningRunId,
  StoredCandidatePair,
  StoredCase,
} from '../../src/core/types.ts';
import {
  createReviewService,
  type ReviewOutcome,
  type ReviewService,
} from '../../src/services/review-service.ts';
import type { ScreeningOutcome } from '../../src/services/screening-service.ts';
import {
  candidatePairsByRunId,
  createRunWrite,
  type PnssfDatabase,
  type RunWrite,
  type WriterRole,
} from '../../src/storage/index.ts';
import { recId } from './candidate.ts';
import {
  createFixedStepClock,
  createSequentialIdGenerator,
  type FixedStepClock,
  type SequentialIdGenerator,
} from './fakes.ts';
import { WRITER } from './import.ts';
import { demoCase, screeningHarness, seedCases } from './screening.ts';

export const T_REVIEW = '2026-11-04T10:00:00.000Z';
export const IDENTITY_A = 'Reviewer A (demo), drug safety physician';
export const RATIONALE_OK = 'Synthetic rationale: dates and products agree; reviewed for practice.';

/** Planted strings from tests/fixtures/privacy-corpus (checked against the screener in tests). */
export const PLANTED = {
  strongIdentity: 'Reviewer at reviewer.demo@example.invalid',
  strongRationale: 'Patient MRN 0000000',
  strongPhone: '+00 000 000 0000',
  weakIdentity: 'Dr Alpha',
  weakIdentityPair: 'Seen by Reviewer Alpha',
  weakRationale: 'Agreed with Mr. Example after review',
  /** A strong and a weak pattern in the same value. */
  strongAndWeak: 'Dr Alpha at reviewer.demo@example.invalid',
} as const;

export function form(extra: Partial<DispositionForm> = {}): DispositionForm {
  return {
    disposition: 'Potential duplicate',
    reviewerIdentity: IDENTITY_A,
    rationale: RATIONALE_OK,
    ...extra,
  };
}

export interface ReviewFixture {
  runId: ScreeningRunId;
  pairs: StoredCandidatePair[];
  pairKeys: PairKey[];
  cases: StoredCase[];
}

/** Stores `count` invented similar cases and commits one full Screening_Run over them. */
export async function reviewFixture(db: PnssfDatabase, count = 3): Promise<ReviewFixture> {
  const cases = Array.from({ length: count }, (_, i) =>
    demoCase(recId(i + 1), `SYN-${String(i + 1).padStart(4, '0')}`),
  );
  await seedCases(db, cases);
  const outcome: ScreeningOutcome = await screeningHarness(db).service.startFullScreeningRun();
  if (outcome.kind !== 'committed') throw new Error(`fixture run not committed: ${outcome.kind}`);
  const runId = outcome.run.screeningRunId;
  const pairs = (await candidatePairsByRunId(db, runId)).sort((a, b) =>
    a.pairKey < b.pairKey ? -1 : a.pairKey > b.pairKey ? 1 : 0,
  );
  if (pairs.length === 0) throw new Error('fixture run stored no Candidate_Pair');
  return { runId, pairs, pairKeys: pairs.map((p) => p.pairKey), cases };
}

export interface ReviewHarness {
  service: ReviewService;
  ids: SequentialIdGenerator;
  clock: FixedStepClock;
  notified: number[];
  runWrite: RunWrite;
}

export function reviewHarness(
  db: PnssfDatabase,
  options: {
    writer?: WriterRole;
    /** Replaces the sequential identifiers (for example to force a duplicate key). */
    ids?: IdGenerator;
    idStart?: number;
    clockStart?: string;
    clockStepMs?: number;
    /** Wraps the real runWrite, for example to hold preparation at a gate. */
    wrap?: (runWrite: RunWrite) => RunWrite;
  } = {},
): ReviewHarness {
  const ids = createSequentialIdGenerator(options.idStart ?? 0x200000);
  const clock = createFixedStepClock(options.clockStart ?? T_REVIEW, options.clockStepMs ?? 1000);
  const writer = options.writer ?? WRITER;
  const notified: number[] = [];
  const base = createRunWrite({
    db,
    writer,
    clock,
    ids: options.ids ?? ids,
    tabSession: 'tab_demo_review',
    onCommitted: (revision) => {
      notified.push(revision);
    },
  });
  const runWrite = options.wrap?.(base) ?? base;
  const service = createReviewService({ db, runWrite, writer, clock, ids: options.ids ?? ids });
  return { service, ids, clock, notified, runWrite };
}

/** Wraps runWrite so that preparation finishes, then waits for `until` before T2. */
export function holdBeforeCommit(until: Promise<void>, reached?: () => void) {
  return (runWrite: RunWrite): RunWrite =>
    (kind, prepare) =>
      runWrite(kind, async (ctx) => {
        const prepared = await prepare(ctx);
        reached?.();
        await until;
        return prepared;
      });
}

export type Committed = Extract<ReviewOutcome, { kind: 'committed' }>;
export function mustCommit(outcome: ReviewOutcome): Committed {
  if (outcome.kind !== 'committed') throw new Error(`expected committed, got ${outcome.kind}`);
  return outcome;
}
