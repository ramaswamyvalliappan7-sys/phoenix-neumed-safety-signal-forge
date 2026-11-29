// Screening Web Worker (task 9.2; design 5.10, "Where the work runs").
//
// Imports only the pure deterministic core. The worker receives one start message from
// the main thread, checks it, and posts every message of screeningMessages: progress
// after each chunk of 2,000 pairs (and after the last, partial chunk), candidates
// messages of at most 500 kept pairs with consecutive sequence numbers, and done; or
// stopped when the run is cancelled or would keep more than the stored-pair limit.
//
// The worker never opens IndexedDB, uses the network, reads or changes the writer role,
// generates identifiers, reads the clock, records a Review_Disposition, uses
// localStorage or sessionStorage, changes a stored case, or calls any AI service. It
// saves nothing: the main thread checks completeness and commits through runWrite.
//
// An exception in the start message check or in the first chunk (for example a refused
// start message) is thrown from the message listener, so the main thread receives an
// `error` event and fails the run without saving anything. An exception later in the run
// (for example a detailed result that differs from its fast result) is re-thrown from a
// timer callback for the same reason. One worker runs one Screening_Run; a second start
// message is refused.
//
// Cancellation (task 14.1; design 5.10): after every progress or candidates message the
// worker pauses for one macrotask so that a `cancel` message from the main thread can
// arrive. At that chunk boundary it posts stopped { reason: 'cancelled' } and ends. The
// main thread terminates the worker if it has not stopped within 2 seconds.
import {
  checkStartMessage,
  screeningMessages,
  type ScreeningWorkerMessage,
} from '../core/screening/index.ts';

/** The part of the dedicated worker global scope that this worker uses. */
export interface ScreeningWorkerScope {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

/** Scheduling used between chunks and for late errors; replaced only in tests. */
export interface ScreeningWorkerHooks {
  /** Lets queued messages (a cancel) arrive; defaults to one macrotask. */
  pause?: () => Promise<void>;
  /** Reports a late exception as an uncaught error (an `error` event in the main thread). */
  raise?: (error: unknown) => void;
}

function nextMacrotask(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function raiseUncaught(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

function isCancel(data: unknown): boolean {
  return (
    typeof data === 'object' && data !== null && (data as { kind?: unknown }).kind === 'cancel'
  );
}

function ends(message: ScreeningWorkerMessage): boolean {
  return message.kind === 'done' || message.kind === 'stopped';
}

export function attachScreeningWorker(
  scope: ScreeningWorkerScope,
  hooks: ScreeningWorkerHooks = {},
): void {
  const pause = hooks.pause ?? nextMacrotask;
  const raise = hooks.raise ?? raiseUncaught;
  let started = false;
  let cancelled = false;

  async function continueRun(
    messages: Generator<ScreeningWorkerMessage, void, undefined>,
    runId: string,
  ): Promise<void> {
    for (;;) {
      await pause();
      if (cancelled) {
        messages.return(undefined);
        scope.postMessage({ kind: 'stopped', runId, reason: 'cancelled' });
        return;
      }
      const next = messages.next();
      if (next.done === true) return;
      scope.postMessage(next.value);
      if (ends(next.value)) return;
    }
  }

  scope.addEventListener('message', (event) => {
    if (isCancel(event.data)) {
      cancelled = true;
      return;
    }
    if (started) throw new Error('This screening worker has already run one Screening_Run.');
    started = true;
    const start = checkStartMessage(event.data);
    const messages = screeningMessages(start);
    const first = messages.next();
    if (first.done === true) return;
    scope.postMessage(first.value);
    if (ends(first.value)) return;
    continueRun(messages, start.runId).catch(raise);
  });
}
// Attach only inside a real worker global scope, never in a page or in Node.js tests.
if ('WorkerGlobalScope' in globalThis) {
  attachScreeningWorker(globalThis as unknown as ScreeningWorkerScope);
}
