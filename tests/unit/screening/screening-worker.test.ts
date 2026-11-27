// @vitest-environment node
// Task 9.2: the production screening worker module (src/workers/screening.worker.ts),
// driven through a simulated worker scope, and its import boundary (design 5.10).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkStartMessage, screeningMessages } from '../../../src/core/screening/index.ts';
import { attachScreeningWorker } from '../../../src/workers/screening.worker.ts';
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

  it('posts exactly the pipeline messages and uses no storage, network, or clock', () => {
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
    attachScreeningWorker(w.scope);
    w.send(START);
    const expected = [...screeningMessages(checkStartMessage(structuredClone(START)))];
    expect(w.posted).toEqual(expected);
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
    attachScreeningWorker(w.scope);
    w.send(START);
    const count = w.posted.length;
    expect(() => {
      w.send(START);
    }).toThrow(/already run/);
    expect(w.posted).toHaveLength(count);
  });
});

describe('screening worker import boundary (design 5.10)', () => {
  const source = readFileSync(path.join(root, 'src/workers/screening.worker.ts'), 'utf8');

  it('imports only the pure core', () => {
    const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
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
