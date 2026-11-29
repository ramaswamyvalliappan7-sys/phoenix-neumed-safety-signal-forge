// @vitest-environment node
// Tasks 9.2 and 14.1: the production screening worker module (src/workers/screening.worker.ts),
// driven through a simulated worker scope, and its import boundary (design 5.10). Task 14.1:
// cooperative cancellation at the next message boundary, the stored-pair limit, and late errors.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkStartMessage, screeningMessages } from '../../../src/core/screening/index.ts';
import {
  attachScreeningWorker,
  type ScreeningWorkerHooks,
} from '../../../src/workers/screening.worker.ts';
import { CFG_VERSION, RUN_A, recId } from '../../support/candidate.ts';
import { cfg } from '../../support/compare-pair.ts';
import { demoCase } from '../../support/screening.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function simulatedScope() {
  const posted: unknown[] = [];
  let listener: ((event: { data: unknown }) => void) | undefined;
  return {
    posted,
    scope: {
      postMessage: (m: unknown) => {
        posted.push(structuredClone(m));
      },
      addEventListener: (_type: 'message', l: (event: { data: unknown }) => void) => {
        listener = l;
      },
    },
    send: (data: unknown) => {
      if (listener === undefined) throw new Error('no listener');
      listener({ data: structuredClone(data) });
    },
  };
}

const START = {
  kind: 'start',
  runId: RUN_A,
  scope: { kind: 'full', ids: [recId(1), recId(2), recId(3)] },
  records: [1, 2, 3].map((n) => demoCase(recId(n), `SYN-000${String(n)}`)),
  config: cfg,
  configurationVersion: CFG_VERSION,
  decisionPairKeys: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('screening worker module (task 9.2)', () => {
  it('does not attach itself outside a worker global scope', () => {
    expect('WorkerGlobalScope' in globalThis).toBe(false);
  });

  it('posts exactly the pipeline messages and uses no storage, network, or clock', async () => {
    const trap = () => {
      throw new Error('The worker used a forbidden browser API.');
    };
    const forbidden = new Proxy({}, { get: trap });
    vi.stubGlobal('indexedDB', forbidden);
    vi.stubGlobal('localStorage', forbidden);
    vi.stubGlobal('sessionStorage', forbidden);
    vi.stubGlobal('fetch', trap);
    const dateNow = vi.spyOn(Date, 'now');
    const random = vi.spyOn(Math, 'random');
    const w = simulatedScope();
    attachScreeningWorker(w.scope, IMMEDIATE);
    w.send(START);
    const expected = [...screeningMessages(checkStartMessage(structuredClone(START)))];
    await vi.waitFor(() => {
      expect(w.posted).toEqual(expected);
    });
    expect(w.posted.map((m) => (m as { kind: string }).kind)).toEqual([
      'progress',
      'candidates',
      'done',
    ]);
    expect(dateNow).not.toHaveBeenCalled();
    expect(random).not.toHaveBeenCalled();
  });

  it('throws (an error event in the browser) for a malformed start message and posts nothing', () => {
    const w = simulatedScope();
    attachScreeningWorker(w.scope);
    expect(() => {
      w.send({ ...START, records: [] });
    }).toThrow(/refused/);
    expect(w.posted).toEqual([]);
  });

  it('runs one Screening_Run per worker', () => {
    const w = simulatedScope();
    attachScreeningWorker(w.scope, { pause: () => new Promise<void>(() => undefined) });
    w.send(START);
    const count = w.posted.length;
    expect(() => {
      w.send(START);
    }).toThrow(/already run/);
    expect(w.posted).toHaveLength(count);
  });
});

/** Hooks that resume at once: messages arrive one microtask apart. */
const IMMEDIATE: ScreeningWorkerHooks = { pause: () => Promise.resolve() };

/** Hooks that hold the worker at each pause until the test releases it. */
function steppedHooks() {
  const waiting: (() => void)[] = [];
  const raised: unknown[] = [];
  const hooks: ScreeningWorkerHooks = {
    pause: () =>
      new Promise<void>((resolve) => {
        waiting.push(resolve);
      }),
    raise: (error) => {
      raised.push(error);
    },
  };
  return {
    hooks,
    raised,
    waiting: () => waiting.length,
    step: async () => {
      waiting.shift()?.();
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    },
  };
}

/** A full scope of n invented records with similar content, so most pairs are kept. */
function startOf(n: number, extra: Record<string, unknown> = {}) {
  const ids = Array.from({ length: n }, (_, i) => recId(i + 1));
  return {
    ...START,
    scope: { kind: 'full', ids },
    records: ids.map((id, i) => demoCase(id, `SYN-${String(i + 1).padStart(4, '0')}`)),
    ...extra,
  };
}

describe('screening worker cancellation, stored-pair limit, and late errors (task 14.1)', () => {
  it('a cancel message stops the run at the next message boundary with stopped/cancelled', async () => {
    const w = simulatedScope();
    const t = steppedHooks();
    attachScreeningWorker(w.scope, t.hooks);
    // 70 records: 2,415 pairs, so two progress messages before any candidates message.
    w.send(startOf(70));
    expect(w.posted.map((m) => (m as { kind: string }).kind)).toEqual(['progress']);
    w.send({ kind: 'cancel' });
    await t.step();
    expect(w.posted.map((m) => (m as { kind: string }).kind)).toEqual(['progress', 'stopped']);
    expect(w.posted.at(-1)).toEqual({ kind: 'stopped', runId: RUN_A, reason: 'cancelled' });
    expect(t.waiting()).toBe(0);
    expect(t.raised).toEqual([]);
  }, 60_000);

  it('a cancel during the candidates messages also stops at the next boundary', async () => {
    const w = simulatedScope();
    const t = steppedHooks();
    attachScreeningWorker(w.scope, t.hooks);
    w.send(START);
    await t.step(); // progress -> candidates
    expect(w.posted.map((m) => (m as { kind: string }).kind)).toEqual(['progress', 'candidates']);
    w.send({ kind: 'cancel' });
    await t.step();
    expect(w.posted.map((m) => (m as { kind: string }).kind)).toEqual([
      'progress',
      'candidates',
      'stopped',
    ]);
  });

  it('a cancel before any start message, or after done, posts nothing', async () => {
    const w = simulatedScope();
    attachScreeningWorker(w.scope, IMMEDIATE);
    w.send({ kind: 'cancel' });
    expect(w.posted).toEqual([]);
    const v = simulatedScope();
    attachScreeningWorker(v.scope, IMMEDIATE);
    v.send(START);
    await vi.waitFor(() => {
      expect(v.posted.at(-1)).toMatchObject({ kind: 'done' });
    });
    v.send({ kind: 'cancel' });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(v.posted.at(-1)).toMatchObject({ kind: 'done' });
  });

  it('stops with stopped/pair-limit when more pairs would be kept than the limit', async () => {
    const w = simulatedScope();
    attachScreeningWorker(w.scope, IMMEDIATE);
    // Three similar records give three listed pairs; a limit of 2 is exceeded at the third.
    w.send(startOf(3, { storedPairLimit: 2 }));
    await vi.waitFor(() => {
      expect(w.posted.at(-1)).toEqual({ kind: 'stopped', runId: RUN_A, reason: 'pair-limit' });
    });
    expect(w.posted).toHaveLength(1);
    const exact = simulatedScope();
    attachScreeningWorker(exact.scope, IMMEDIATE);
    exact.send(startOf(3, { storedPairLimit: 3 }));
    await vi.waitFor(() => {
      expect(exact.posted.at(-1)).toMatchObject({ kind: 'done', keptCount: 3 });
    });
  });

  it('refuses a stored-pair limit that is not a positive whole number', () => {
    for (const storedPairLimit of [0, -1, 1.5, '5000', Number.NaN]) {
      const w = simulatedScope();
      attachScreeningWorker(w.scope, IMMEDIATE);
      expect(() => {
        w.send(startOf(2, { storedPairLimit }));
      }).toThrow(/stored-pair limit/);
      expect(w.posted).toEqual([]);
    }
  });

  it('an exception after the first message is raised as an uncaught error', async () => {
    const w = simulatedScope();
    const t = steppedHooks();
    attachScreeningWorker(w.scope, t.hooks);
    w.send(START);
    w.scope.postMessage = () => {
      throw new Error('simulated failure');
    };
    await t.step();
    expect(t.raised).toHaveLength(1);
  });
});

describe('screening worker import boundary (design 5.10)', () => {
  const source = readFileSync(path.join(root, 'src/workers/screening.worker.ts'), 'utf8');

  it('imports only the pure core', () => {
    const imports = [...source.matchAll(/^import [^;]*? from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports).toEqual(['../core/screening/index.ts']);
  });

  it('contains no storage, network, clock, identifier, or AI access', () => {
    const code = source
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(
      /indexedDB|idb|localStorage|sessionStorage|fetch|XMLHttpRequest|WebSocket|Date|crypto|randomUUID|runWrite|storage|services|navigator|BroadcastChannel/,
    );
  });
});
