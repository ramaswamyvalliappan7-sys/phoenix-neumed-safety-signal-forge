// Helpers for the ScreeningService tests (task 9.2). Every value is invented: the baseline
// synthetic case, short case references such as "SYN-0001", and fixed timestamps.
//
// createStubWorker is a TEST stand-in for the screening Web Worker. It runs the real pure
// pipeline (checkStartMessage, then screeningMessages) in this process and delivers the
// messages asynchronously, one per microtask, as structured clones. A test may change the
// message list (drop, repeat, reorder, alter, add), hold delivery at a gate, or report a
// worker error after some messages. On a cancel message it stops at the next message
// boundary with stopped { reason: 'cancelled' } (or ignores it, onCancel: 'ignore'), like the
// production worker src/workers/screening.worker.ts.
//
// createManualTimers replaces setTimeout for the stall and cancel timers: a test reads the
// requested delays and fires a timer itself, so no test waits 2 or 30 real seconds.
import {
  checkStartMessage,
  screeningMessages,
  type ScreeningStartMessage,
  type ScreeningWorkerMessage,
} from '../../src/core/screening/index.ts';
import type { RecordId, StoredCase } from '../../src/core/types.ts';
import {
  createScreeningService,
  type ScreeningService,
  type ScreeningServiceDependencies,
  type ScreeningWorkerPort,
} from '../../src/services/screening-service.ts';
import {
  createRunWrite,
  type PnssfDatabase,
  type RunWriteDependencies,
  type WriterRole,
} from '../../src/storage/index.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
  type SequentialIdGenerator,
} from './fakes.ts';
import { WRITER } from './import.ts';
import { commit } from './storage.ts';
import { storedCase } from './stored-case.ts';

export interface StubWorkerOptions {
  /** Changes the messages the real pipeline produced before delivery. */
  transform?: (messages: unknown[]) => unknown[];
  /** Waits for this promise before delivering message number `holdAt` (0-based). */
  hold?: { at: number; until: Promise<void> };
  /** Reports a worker error after delivering this many messages. */
  errorAfter?: number;
  /** startWorker throws. */
  failToStart?: boolean;
  /** What the stub does with a cancel message; default 'stop'. */
  onCancel?: 'stop' | 'ignore';
}

export interface StubWorker {
  start: () => ScreeningWorkerPort;
  /** Start messages received, as structured clones. */
  readonly received: ScreeningStartMessage[];
  /** Messages delivered to the service, in order. */
  readonly delivered: unknown[];
  readonly terminated: () => number;
  readonly startedCount: () => number;
  /** Cancel messages received. */
  readonly cancels: () => number;
}

function tick(): Promise<void> {
  return new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });
}

export function createStubWorker(options: StubWorkerOptions = {}): StubWorker {
  const received: ScreeningStartMessage[] = [];
  const delivered: unknown[] = [];
  let terminated = 0;
  let started = 0;
  let cancels = 0;
  const start = (): ScreeningWorkerPort => {
    if (options.failToStart === true) throw new Error('The worker could not start.');
    started += 1;
    let onMessage: (data: unknown) => void = () => undefined;
    let onError: () => void = () => undefined;
    let stopped = false;
    let cancelRequested = false;
    const deliver = async (start: ScreeningStartMessage): Promise<void> => {
      let messages: unknown[];
      try {
        const checked = checkStartMessage(start);
        messages = [...screeningMessages(checked)] as ScreeningWorkerMessage[];
      } catch {
        await tick();
        if (!stopped) onError();
        return;
      }
      messages = options.transform?.(messages) ?? messages;
      for (let i = 0; i < messages.length; i += 1) {
        if (options.errorAfter === i) {
          await tick();
          if (!stopped) onError();
          return;
        }
        if (options.hold?.at === i) await options.hold.until;
        await tick();
        if (stopped) return;
        if (cancelRequested && options.onCancel !== 'ignore') {
          const end = { kind: 'stopped', runId: start.runId, reason: 'cancelled' };
          delivered.push(end);
          onMessage(end);
          return;
        }
        const copy = structuredClone(messages[i]);
        delivered.push(copy);
        onMessage(copy);
      }
      if (options.errorAfter !== undefined && options.errorAfter >= messages.length) {
        await tick();
        if (!stopped) onError();
      }
    };
    return {
      postMessage: (message) => {
        const copy = structuredClone(message);
        if (copy.kind === 'cancel') {
          cancels += 1;
          cancelRequested = true;
          return;
        }
        received.push(copy);
        void deliver(copy);
      },
      onMessage: (listener) => {
        onMessage = listener;
      },
      onError: (listener) => {
        onError = listener;
      },
      terminate: () => {
        stopped = true;
        terminated += 1;
      },
    };
  };
  return {
    start,
    received,
    delivered,
    terminated: () => terminated,
    startedCount: () => started,
    cancels: () => cancels,
  };
}

export interface ManualTimers {
  schedule: (callback: () => void, ms: number) => () => void;
  /** Delays of the timers that are still pending, in start order. */
  pending: () => number[];
  /** Fires the earliest pending timer with this delay; false when there is none. */
  fire: (ms: number) => boolean;
}

export function createManualTimers(): ManualTimers {
  const timers: { ms: number; callback: () => void; live: boolean }[] = [];
  return {
    schedule: (callback, ms) => {
      const timer = { ms, callback, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    pending: () => timers.filter((t) => t.live).map((t) => t.ms),
    fire: (ms) => {
      const timer = timers.find((t) => t.live && t.ms === ms);
      if (timer === undefined) return false;
      timer.live = false;
      timer.callback();
      return true;
    },
  };
}

export const T_SCREEN = '2026-11-03T09:00:00.000Z';

export interface ScreeningHarness {
  service: ScreeningService;
  worker: StubWorker;
  ids: SequentialIdGenerator;
  notified: number[];
}

export function screeningHarness(
  db: PnssfDatabase,
  options: {
    writer?: WriterRole;
    worker?: StubWorker;
    runWrite?: Partial<RunWriteDependencies>;
    service?: Partial<ScreeningServiceDependencies>;
    idStart?: number;
  } = {},
): ScreeningHarness {
  const ids = createSequentialIdGenerator(options.idStart ?? 0x100000);
  const clock = createFixedStepClock(T_SCREEN, 1000);
  const writer = options.writer ?? WRITER;
  const worker = options.worker ?? createStubWorker();
  const notified: number[] = [];
  const runWrite = createRunWrite({
    db,
    writer,
    clock,
    ids,
    tabSession: 'tab_demo_1',
    onCommitted: (revision) => {
      notified.push(revision);
    },
    ...options.runWrite,
  });
  const service = createScreeningService({
    db,
    runWrite,
    writer,
    clock,
    ids,
    hasher: createRecordingHasher(),
    startWorker: worker.start,
    ...options.service,
  });
  return { service, worker, ids, notified };
}

const BASE: StoredCase = storedCase();
/** An invented case that differs from the baseline in products, events, patient, and dates. */
const OTHER: StoredCase = storedCase({
  patient_age: '70',
  patient_sex: 'male',
  suspect_1_name: 'Pellidone',
  suspect_1_start_date: '2025-07-01',
  suspect_1_stop_date: '2025-07-09',
  event_1_term: 'nausea',
  event_1_onset_date: '2025-07-03',
  receipt_date: '2025-07-20',
  narrative: 'Synthetic note: nausea reported after pellidone.',
});

/** The baseline case ('similar') or the differing case ('other') with its own identity. */
export function demoCase(
  id: RecordId,
  reference: string,
  variant: 'similar' | 'other' = 'similar',
  batchId: StoredCase['batchId'] = 'bat_00000000-0000-4000-8000-0000000000c1',
): StoredCase {
  const base = variant === 'similar' ? BASE : OTHER;
  const c: StoredCase = structuredClone({
    ...base,
    recordId: id,
    caseReference: { ...base.caseReference, text: reference },
  });
  delete c.batchId;
  if (batchId !== undefined) c.batchId = batchId;
  return c;
}

/** Test harness: stores cases directly (as an earlier committed import would have). */
export async function seedCases(db: PnssfDatabase, cases: readonly StoredCase[]): Promise<void> {
  await commit(db, ['cases'], async (tx) => {
    for (const c of cases) await tx.objectStore('cases').add(c);
  });
}
