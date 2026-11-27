// @vitest-environment node
// Task 9.2: final progress before done, and zero-pair completion (design 5.10, steps 3,
// 4, 6, and 7; design 14, E6). Every record is the invented baseline case with its own
// Record_ID and invented case reference.
//
// Checked for every non-empty run (1, 1,999, 2,000, 2,001, and 2,016 expected pairs):
// - the worker pipeline sends one progress message per chunk of 2,000 pairs plus one for
//   the last, partial chunk, so the final progress message reports evaluated === expected;
// - that final progress message comes before every candidates message and before done,
//   and no progress message follows it;
// - the main-thread completeness check accepts the complete message list and refuses the
//   same list with only the final progress message removed.
// Zero-pair runs are checked separately: no progress or candidates message, only done
// with zero counts, accepted by the completeness check.
import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_MESSAGE_MAX_PAIRS,
  SCREENING_CHUNK_PAIRS,
  checkStartMessage,
  createRunCollector,
  expectedPairCount,
  screeningMessages,
  type CollectorState,
  type ScreeningCandidatesMessage,
  type ScreeningDoneMessage,
  type ScreeningProgressMessage,
  type ScreeningWorkerMessage,
} from '../../../src/core/screening/index.ts';
import type { RecordId, ScreeningScope, StoredCase } from '../../../src/core/types.ts';
import { CFG_VERSION, RUN_A, recId } from '../../support/candidate.ts';
import { cfg } from '../../support/compare-pair.ts';
import { storedCase } from '../../support/stored-case.ts';

const TIMEOUT_MS = 120_000;
const BASE: StoredCase = storedCase();

function caseFor(id: RecordId, n: number): StoredCase {
  return {
    ...BASE,
    recordId: id,
    caseReference: { ...BASE.caseReference, text: `SYN-${String(n).padStart(4, '0')}` },
  };
}

function scopeIds(scope: ScreeningScope): RecordId[] {
  return scope.kind === 'full' ? scope.ids : [...scope.newIds, ...scope.existingIds];
}

function messagesOf(scope: ScreeningScope): ScreeningWorkerMessage[] {
  const start = checkStartMessage({
    kind: 'start',
    runId: RUN_A,
    scope,
    records: scopeIds(scope).map((id, n) => caseFor(id, n)),
    config: cfg,
    configurationVersion: CFG_VERSION,
    decisionPairKeys: [],
  });
  return [...screeningMessages(start)];
}

function collect(scope: ScreeningScope, messages: readonly unknown[]): CollectorState {
  const collector = createRunCollector({
    runId: RUN_A,
    scope,
    configurationVersion: CFG_VERSION,
    decisionPairKeys: [],
  });
  let state = collector.state();
  for (const message of messages) state = collector.accept(structuredClone(message));
  return state;
}

/** One new record and `existing` stored records: expectedPairCount = existing. */
function batchOf(existing: number): ScreeningScope {
  return {
    kind: 'batch',
    newIds: [recId(1)],
    existingIds: Array.from({ length: existing }, (_, i) => recId(i + 2)),
  };
}

function fullOf(n: number): ScreeningScope {
  return { kind: 'full', ids: Array.from({ length: n }, (_, i) => recId(i + 1)) };
}

/** Expected progress counts, written independently: 2000, 4000, ..., then expected. */
function chunkEnds(expected: number): number[] {
  const ends: number[] = [];
  for (let end = 2000; end < expected; end += 2000) ends.push(end);
  ends.push(expected);
  return ends;
}

const isProgress = (m: ScreeningWorkerMessage): m is ScreeningProgressMessage =>
  m.kind === 'progress';
const isCandidates = (m: ScreeningWorkerMessage): m is ScreeningCandidatesMessage =>
  m.kind === 'candidates';
const isDone = (m: ScreeningWorkerMessage): m is ScreeningDoneMessage => m.kind === 'done';

const NON_EMPTY: readonly { name: string; scope: ScreeningScope; expected: number }[] = [
  { name: '1 pair (full scope of 2 records)', scope: fullOf(2), expected: 1 },
  { name: '1,999 pairs (1 new record, 1,999 existing)', scope: batchOf(1999), expected: 1999 },
  { name: '2,000 pairs (1 new record, 2,000 existing)', scope: batchOf(2000), expected: 2000 },
  { name: '2,001 pairs (1 new record, 2,001 existing)', scope: batchOf(2001), expected: 2001 },
  { name: '2,016 pairs (full scope of 64 records)', scope: fullOf(64), expected: 2016 },
];

describe('final progress before done for every non-empty run (task 9.2; design 5.10)', () => {
  it('uses the documented chunk and message sizes', () => {
    expect(SCREENING_CHUNK_PAIRS).toBe(2000);
    expect(CANDIDATE_MESSAGE_MAX_PAIRS).toBe(500);
  });

  for (const { name, scope, expected } of NON_EMPTY) {
    it(
      `${name}: final progress reports every pair before candidates and done`,
      () => {
        expect(expectedPairCount(scope)).toBe(expected);
        const messages = messagesOf(scope);

        const progress = messages.filter(isProgress);
        expect(progress.map((m) => m.evaluated)).toEqual(chunkEnds(expected));
        expect(progress.every((m) => m.expected === expected && m.runId === RUN_A)).toBe(true);

        const finalIndex = messages.findLastIndex(isProgress);
        expect(finalIndex).toBeGreaterThanOrEqual(0);
        expect(messages[finalIndex]).toEqual({
          kind: 'progress',
          runId: RUN_A,
          evaluated: expected,
          expected,
        });
        // Every message after the final progress is a candidates message or done.
        expect(messages.slice(finalIndex + 1).some(isProgress)).toBe(false);
        expect(messages.slice(0, finalIndex).some((m) => !isProgress(m))).toBe(false);

        const dones = messages.filter(isDone);
        expect(dones).toHaveLength(1);
        expect(messages.at(-1)).toBe(dones[0]);
        expect(finalIndex).toBeLessThan(messages.length - 1);

        const candidates = messages.filter(isCandidates);
        expect(candidates.map((m) => m.sequence)).toEqual(candidates.map((_, i) => i));
        expect(candidates.every((m) => m.pairs.length >= 1 && m.pairs.length <= 500)).toBe(true);
        const kept = candidates.reduce((sum, m) => sum + m.pairs.length, 0);
        expect(dones[0]).toEqual({
          kind: 'done',
          runId: RUN_A,
          evaluated: expected,
          expected,
          keptCount: kept,
          messageCount: candidates.length,
        });

        const accepted = collect(scope, messages);
        expect(accepted.status).toBe('complete');
        if (accepted.status === 'complete') {
          expect(accepted.evaluated).toBe(expected);
          expect(accepted.expected).toBe(expected);
          expect(accepted.pairs).toHaveLength(kept);
        }

        // The same messages without the final progress message are refused.
        const withoutFinal = messages.filter((_, i) => i !== finalIndex);
        expect(collect(scope, withoutFinal)).toEqual({
          status: 'failed',
          problem: 'count-mismatch',
        });
      },
      TIMEOUT_MS,
    );
  }
});

const ZERO: readonly { name: string; scope: ScreeningScope }[] = [
  { name: 'full scope of 0 records', scope: fullOf(0) },
  { name: 'full scope of 1 record', scope: fullOf(1) },
  { name: 'batch scope of 1 new record and no existing record', scope: batchOf(0) },
];

describe('zero-pair completion (task 9.2; design 5.10 and Data Models)', () => {
  for (const { name, scope } of ZERO) {
    it(`${name}: only done with zero counts, accepted as complete`, () => {
      expect(expectedPairCount(scope)).toBe(0);
      const messages = messagesOf(scope);
      expect(messages).toEqual([
        { kind: 'done', runId: RUN_A, evaluated: 0, expected: 0, keptCount: 0, messageCount: 0 },
      ]);
      expect(collect(scope, messages)).toEqual({
        status: 'complete',
        pairs: [],
        evaluated: 0,
        expected: 0,
      });
    });

    it(`${name}: refuses a progress message or a done message claiming a comparison`, () => {
      const done = { kind: 'done', runId: RUN_A, evaluated: 0, expected: 0 };
      const counts = { keptCount: 0, messageCount: 0 };
      expect(
        collect(scope, [{ kind: 'progress', runId: RUN_A, evaluated: 0, expected: 0 }]),
      ).toEqual({ status: 'failed', problem: 'progress-inconsistent' });
      expect(
        collect(scope, [{ kind: 'progress', runId: RUN_A, evaluated: 1, expected: 0 }]),
      ).toEqual({ status: 'failed', problem: 'progress-inconsistent' });
      expect(collect(scope, [{ ...done, ...counts, evaluated: 1, expected: 1 }])).toEqual({
        status: 'failed',
        problem: 'count-mismatch',
      });
      expect(collect(scope, [{ ...done, ...counts, keptCount: 1 }])).toEqual({
        status: 'failed',
        problem: 'count-mismatch',
      });
      expect(collect(scope, [{ ...done, ...counts, messageCount: 1 }])).toEqual({
        status: 'failed',
        problem: 'count-mismatch',
      });
    });
  }
});
