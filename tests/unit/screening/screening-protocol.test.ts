// @vitest-environment node
// Task 9.2: screening worker pipeline and main-thread completeness check (design 5.10;
// ADS-2.6, ADS-2.8). Every record is an invented synthetic case.
import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_MESSAGE_MAX_PAIRS,
  checkStartMessage,
  createRunCollector,
  enumeratePairs,
  screeningMessages,
  type CollectorState,
  type ScreeningCandidatesMessage,
  type ScreeningStartMessage,
  type ScreeningWorkerMessage,
} from '../../../src/core/screening/index.ts';
import { makePairKey } from '../../../src/core/ids.ts';
import type { PairKey, RecordId, ScreeningScope } from '../../../src/core/types.ts';
import { CFG_VERSION, RUN_A, RUN_B, recId, screenPair } from '../../support/candidate.ts';
import { cfg } from '../../support/compare-pair.ts';
import { demoCase } from '../../support/screening.ts';
import { toComparable } from '../../../src/core/screening/index.ts';

const TIMEOUT_MS = 120_000;

function ids(from: number, count: number): RecordId[] {
  return Array.from({ length: count }, (_, i) => recId(from + i));
}

function startFor(
  scope: ScreeningScope,
  variant: (n: number) => 'similar' | 'other' = () => 'similar',
  decisionPairKeys: PairKey[] = [],
): ScreeningStartMessage {
  const all = scope.kind === 'full' ? scope.ids : [...scope.newIds, ...scope.existingIds];
  return checkStartMessage({
    kind: 'start',
    runId: RUN_A,
    scope,
    records: all.map((id, n) => demoCase(id, `SYN-${String(n).padStart(4, '0')}`, variant(n))),
    config: cfg,
    configurationVersion: CFG_VERSION,
    decisionPairKeys,
  });
}

function collect(start: ScreeningStartMessage, messages: readonly unknown[]): CollectorState {
  const collector = createRunCollector({
    runId: start.runId,
    scope: start.scope,
    configurationVersion: start.configurationVersion,
    decisionPairKeys: start.decisionPairKeys,
  });
  let state = collector.state();
  for (const m of messages) state = collector.accept(structuredClone(m));
  return state;
}

const failed = (problem: string) => ({ status: 'failed', problem });

// 33 near-identical records: all 528 pairs are listed, so two candidates messages (500, 28).
const MANY: ScreeningStartMessage = startFor({ kind: 'full', ids: ids(1, 33) });
const MANY_MESSAGES: ScreeningWorkerMessage[] = [...screeningMessages(MANY)];
const candidatesOf = (list: readonly ScreeningWorkerMessage[]) =>
  list.filter((m): m is ScreeningCandidatesMessage => m.kind === 'candidates');

describe('screening worker pipeline (design 5.10)', () => {
  it('compares every expected pair and splits many kept pairs into numbered messages', () => {
    const candidates = candidatesOf(MANY_MESSAGES);
    expect(candidates.map((m) => [m.sequence, m.pairs.length])).toEqual([
      [0, 500],
      [1, 28],
    ]);
    expect(candidates.every((m) => m.pairs.length <= CANDIDATE_MESSAGE_MAX_PAIRS)).toBe(true);
    const keys = candidates.flatMap((m) => m.pairs.map((p) => p.pairKey));
    const enumerated = [...enumeratePairs(MANY.scope)].map(([a, b]) => makePairKey(a, b));
    expect(keys).toEqual(enumerated); // every pair kept, in enumeration order
    expect(MANY_MESSAGES.at(-1)).toEqual({
      kind: 'done',
      runId: RUN_A,
      evaluated: 528,
      expected: 528,
      keptCount: 528,
      messageCount: 2,
    });
    expect(collect(MANY, MANY_MESSAGES).status).toBe('complete');
  });

  it('handles empty candidate output: no candidates message, keptCount 0', () => {
    // A similar and a differing record with different references: not listed.
    const start = startFor({ kind: 'full', ids: ids(1, 2) }, (n) =>
      n === 0 ? 'similar' : 'other',
    );
    const messages = [...screeningMessages(start)];
    expect(candidatesOf(messages)).toEqual([]);
    expect(messages).toEqual([
      { kind: 'progress', runId: RUN_A, evaluated: 1, expected: 1 },
      { kind: 'done', runId: RUN_A, evaluated: 1, expected: 1, keptCount: 0, messageCount: 0 },
    ]);
    expect(collect(start, messages).status).toBe('complete');
  });
  it('keeps an unlisted pair as a decision snapshot only when its Pair_Key has decisions', () => {
    const scope: ScreeningScope = { kind: 'full', ids: ids(1, 2) };
    const key = makePairKey(recId(1), recId(2));
    const start = startFor(scope, (n) => (n === 0 ? 'similar' : 'other'), [key]);
    const pairs = candidatesOf([...screeningMessages(start)]).flatMap((m) => m.pairs);
    expect(pairs.map((p) => [p.pairKey, p.kind, p.listed])).toEqual([
      [key, 'decision-snapshot', false],
    ]);
  });

  it('builds the same detailed pair as the approved pure chain (fast/detailed agreement)', () => {
    const scope: ScreeningScope = { kind: 'batch', newIds: ids(1, 2), existingIds: ids(3, 2) };
    const start = startFor(scope, (n) => (n % 2 === 0 ? 'similar' : 'other'));
    const byId = new Map(start.records.map((c) => [c.recordId, toComparable(c, cfg)]));
    for (const p of candidatesOf([...screeningMessages(start)]).flatMap((m) => m.pairs)) {
      const a = byId.get(p.lowerId);
      const b = byId.get(p.higherId);
      if (a === undefined || b === undefined) throw new Error('unknown record');
      const reference: Partial<ReturnType<typeof screenPair>> = screenPair(a, b, cfg, RUN_A);
      delete reference.runFinishedAt;
      expect({ ...p, kind: undefined }).toEqual({ ...reference, kind: undefined });
    }
  });

  it('is deterministic: the same start message gives identical messages', () => {
    expect([...screeningMessages(MANY)]).toEqual(MANY_MESSAGES);
  });

  it('refuses malformed start messages with text that contains no Source_Data', () => {
    const good = { ...MANY } as Record<string, unknown>;
    const bad: unknown[] = [
      null,
      { ...good, kind: 'go' },
      { ...good, runId: 'run_1' },
      { ...good, scope: { kind: 'full', ids: [recId(1), recId(1)] } },
      { ...good, records: MANY.records.slice(1) },
      { ...good, records: [...MANY.records.slice(1), MANY.records[1]] },
      { ...good, config: { ...cfg, recordLimit: 1 } },
      { ...good, configurationVersion: 'cfg_x' },
      { ...good, decisionPairKeys: [1] },
    ];
    for (const input of bad) {
      expect(() => checkStartMessage(input)).toThrow(
        /^The screening start message was refused|more than once/,
      );
    }
    try {
      checkStartMessage({ ...good, records: MANY.records.slice(1) });
    } catch (error) {
      expect(String(error)).not.toContain('SYN-');
      expect(String(error)).not.toContain('Zentravir');
    }
  });
});

describe(
  'main-thread completeness check refuses incomplete or inconsistent runs',
  () => {
    const [p0, p1] = candidatesOf(MANY_MESSAGES) as [
      ScreeningCandidatesMessage,
      ScreeningCandidatesMessage,
    ];
    const progress = MANY_MESSAGES.filter((m) => m.kind === 'progress');
    const done = MANY_MESSAGES.at(-1) as ScreeningWorkerMessage;
    const cases: [string, unknown[], string][] = [
      ['duplicate candidates message', [...progress, p0, p0, p1, done], 'sequence-gap'],
      ['missing candidates message', [...progress, p1, done], 'sequence-gap'],
      ['missing last candidates message', [...progress, p0, done], 'count-mismatch'],
      ['out-of-order candidates messages', [...progress, p1, p0, done], 'sequence-gap'],
      [
        'incorrect evaluated count',
        [...progress, p0, p1, { ...done, evaluated: 527 }],
        'count-mismatch',
      ],
      [
        'incorrect expected count',
        [...progress, p0, p1, { ...done, expected: 529, evaluated: 529 }],
        'count-mismatch',
      ],
      ['incorrect keptCount', [...progress, p0, p1, { ...done, keptCount: 527 }], 'count-mismatch'],
      [
        'incorrect messageCount',
        [...progress, p0, p1, { ...done, messageCount: 3 }],
        'count-mismatch',
      ],
      ['message of another run', [...progress, { ...p0, runId: RUN_B }], 'other-run'],
      ['malformed message', [...progress, 'done'], 'malformed-message'],
      ['unknown message kind', [{ kind: 'finished', runId: RUN_A }], 'malformed-message'],
      ['message after done', [...MANY_MESSAGES, done], 'message-after-done'],
      ['progress beyond expected', [{ ...progress[0], evaluated: 529 }], 'progress-inconsistent'],
      ['progress going backwards', [...progress, ...progress], 'progress-inconsistent'],
      ['progress with wrong expected', [{ ...progress[0], expected: 1 }], 'progress-inconsistent'],
      ['empty candidates message', [...progress, { ...p0, pairs: [] }], 'malformed-message'],
      [
        'candidates message above 500 pairs',
        [...progress, { ...p0, pairs: [...p0.pairs, p1.pairs[0]] }],
        'oversized-message',
      ],
      [
        'repeated pair',
        [...progress, { ...p0, pairs: [...p0.pairs.slice(0, 499), p0.pairs[0]] }],
        'pair-repeated',
      ],
      [
        'pair with another run identifier',
        [...progress, { ...p0, pairs: [{ ...p0.pairs[0], runId: RUN_B }] }],
        'pair-provenance',
      ],
      [
        'pair with another configuration version',
        [
          ...progress,
          { ...p0, pairs: [{ ...p0.pairs[0], configurationVersion: 'cfg_fedcba9876543210' }] },
        ],
        'pair-provenance',
      ],
      [
        'pair with runFinishedAt',
        [...progress, { ...p0, pairs: [{ ...p0.pairs[0], runFinishedAt: 'x' }] }],
        'pair-malformed',
      ],
      [
        'pair with wrong Pair_Key',
        [...progress, { ...p0, pairs: [{ ...p0.pairs[0], pairKey: 'x|y' }] }],
        'pair-malformed',
      ],
      [
        'pair outside the scope',
        [
          ...progress,
          {
            ...p0,
            pairs: [
              {
                ...p0.pairs[0],
                higherId: recId(99),
                pairKey: `${p0.pairs[0]?.lowerId ?? ''}|${recId(99)}`,
              },
            ],
          },
        ],
        'pair-outside-scope',
      ],
      [
        'unlisted pair kept as candidate',
        [...progress, { ...p0, pairs: [{ ...p0.pairs[0], listed: false }] }],
        'pair-kind',
      ],
      [
        'snapshot without decision',
        [
          ...progress,
          { ...p0, pairs: [{ ...p0.pairs[0], kind: 'decision-snapshot', listed: false }] },
        ],
        'pair-kind',
      ],
      ['done without any progress', [p0, p1, done], 'count-mismatch'],
    ];
    for (const [name, messages, problem] of cases) {
      it(`refuses: ${name}`, () => {
        expect(collect(MANY, messages)).toEqual(failed(problem));
      });
    }

    it('never recovers after a failure', () => {
      const collector = createRunCollector({
        runId: RUN_A,
        scope: MANY.scope,
        configurationVersion: CFG_VERSION,
        decisionPairKeys: [],
      });
      collector.accept({ kind: 'nonsense', runId: RUN_A });
      for (const m of MANY_MESSAGES) collector.accept(structuredClone(m));
      expect(collector.state()).toEqual(failed('malformed-message'));
    });

    it('refuses a batch-scope pair of two existing records', () => {
      const scope: ScreeningScope = { kind: 'batch', newIds: ids(1, 1), existingIds: ids(2, 2) };
      const start = startFor(scope);
      const messages = [...screeningMessages(start)];
      const c = candidatesOf(messages)[0] as ScreeningCandidatesMessage;
      const template = c.pairs[0];
      if (template === undefined) throw new Error('expected a kept pair');
      const forged = {
        ...template,
        lowerId: recId(2),
        higherId: recId(3),
        pairKey: makePairKey(recId(2), recId(3)),
      };
      expect(
        collect(start, [
          ...messages.filter((m) => m.kind === 'progress'),
          { ...c, pairs: [forged] },
        ]),
      ).toEqual(failed('pair-outside-scope'));
    });

    it('refuses to create a collector for a malformed run identifier or repeated scope', () => {
      expect(() =>
        createRunCollector({
          runId: 'run_x',
          scope: MANY.scope,
          configurationVersion: CFG_VERSION,
          decisionPairKeys: [],
        }),
      ).toThrow(TypeError);
      expect(() =>
        createRunCollector({
          runId: RUN_A,
          scope: { kind: 'full', ids: [recId(1), recId(1)] },
          configurationVersion: CFG_VERSION,
          decisionPairKeys: [],
        }),
      ).toThrow(RangeError);
    });
  },
  TIMEOUT_MS,
);
