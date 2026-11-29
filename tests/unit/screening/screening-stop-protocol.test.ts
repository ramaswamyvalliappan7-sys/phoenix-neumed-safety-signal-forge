// @vitest-environment node
// Task 14.1: the run collector's stored-pair limit and `stopped` messages (design 5.10,
// steps 6 and 7, "Bounded memory", "Cancellation"). Records are invented synthetic cases.
import { describe, expect, it } from 'vitest';
import {
  checkStartMessage,
  createRunCollector,
  screeningMessages,
  STORED_PAIR_LIMIT,
  type ScreeningStartMessage,
} from '../../../src/core/screening/index.ts';
import { CFG_VERSION, RUN_A, recId } from '../../support/candidate.ts';
import { cfg } from '../../support/compare-pair.ts';
import { demoCase } from '../../support/screening.ts';

const IDS = [recId(1), recId(2), recId(3)];
const START: ScreeningStartMessage = checkStartMessage({
  kind: 'start',
  runId: RUN_A,
  scope: { kind: 'full', ids: IDS },
  records: IDS.map((id, i) => demoCase(id, `SYN-000${String(i + 1)}`)),
  config: cfg,
  configurationVersion: CFG_VERSION,
  decisionPairKeys: [],
});

function collector(storedPairLimit?: number) {
  return createRunCollector({
    runId: RUN_A,
    scope: START.scope,
    configurationVersion: CFG_VERSION,
    decisionPairKeys: [],
    ...(storedPairLimit === undefined ? {} : { storedPairLimit }),
  });
}

function feed(c: ReturnType<typeof collector>, messages: readonly unknown[]) {
  let state = c.state();
  for (const m of messages) state = c.accept(structuredClone(m));
  return state;
}

const MESSAGES = [...screeningMessages(START)];

describe('run collector: stored-pair limit (task 14.1)', () => {
  it('the three similar records keep three pairs in one candidates message', () => {
    expect(MESSAGES.map((m) => m.kind)).toEqual(['progress', 'candidates', 'done']);
    expect(MESSAGES[2]).toMatchObject({ keptCount: 3 });
  });

  it('accepts a run whose kept pairs reach the limit exactly, and the default is 5,000', () => {
    expect(feed(collector(3), MESSAGES).status).toBe('complete');
    expect(feed(collector(), MESSAGES).status).toBe('complete');
    expect(STORED_PAIR_LIMIT).toBe(5000);
  });

  it('fails with pair-limit as soon as received pairs exceed the limit', () => {
    expect(feed(collector(2), MESSAGES)).toEqual({ status: 'failed', problem: 'pair-limit' });
  });

  it('refuses a limit that is not a positive whole number', () => {
    for (const bad of [0, -1, 2.5, Number.NaN]) expect(() => collector(bad)).toThrow(RangeError);
  });
});

describe('run collector: stopped messages (task 14.1)', () => {
  for (const reason of ['cancelled', 'pair-limit'] as const) {
    it(`stopped/${reason} ends the run as stopped, never complete`, () => {
      const c = collector();
      const state = feed(c, [MESSAGES[0], { kind: 'stopped', runId: RUN_A, reason }]);
      expect(state).toEqual({ status: 'stopped', reason });
      expect(c.accept(structuredClone(MESSAGES[2]))).toEqual({
        status: 'failed',
        problem: 'message-after-done',
      });
    });
  }

  it('a stopped message with another reason or run is refused', () => {
    expect(feed(collector(), [{ kind: 'stopped', runId: RUN_A, reason: 'tired' }])).toEqual({
      status: 'failed',
      problem: 'malformed-message',
    });
    expect(
      feed(collector(), [
        { kind: 'stopped', runId: 'run_00000000-0000-4000-8000-00000000dead', reason: 'cancelled' },
      ]),
    ).toEqual({ status: 'failed', problem: 'other-run' });
  });

  it('a stopped message after done is refused', () => {
    expect(
      feed(collector(), [...MESSAGES, { kind: 'stopped', runId: RUN_A, reason: 'cancelled' }]),
    ).toEqual({ status: 'failed', problem: 'message-after-done' });
  });
});
