// Screening Web Worker (task 9.2; design 5.10, "Where the work runs").
//
// Imports only the pure deterministic core. The worker receives one start message from
// the main thread, checks it, and posts every message of screeningMessages: progress
// after each chunk of 2,000 pairs (and after the last, partial chunk), candidates
// messages of at most 500 kept pairs with consecutive sequence numbers, and done.
//
// The worker never opens IndexedDB, uses the network, reads or changes the writer role,
// generates identifiers, reads the clock, records a Review_Disposition, uses
// localStorage or sessionStorage, changes a stored case, or calls any AI service. It
// saves nothing: the main thread checks completeness and commits through runWrite.
//
// An exception (for example a refused start message, or a detailed result that differs
// from its fast result) is not caught, so the main thread receives an `error` event and
// fails the run without saving anything. One worker runs one Screening_Run; a second
// start message is refused.
import { checkStartMessage, screeningMessages } from '../core/screening/index.ts';

/** The part of the dedicated worker global scope that this worker uses. */
export interface ScreeningWorkerScope {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export function attachScreeningWorker(scope: ScreeningWorkerScope): void {
  let started = false;
  scope.addEventListener('message', (event) => {
    if (started) throw new Error('This screening worker has already run one Screening_Run.');
    started = true;
    const start = checkStartMessage(event.data);
    for (const message of screeningMessages(start)) scope.postMessage(message);
  });
}

// Attach only inside a real worker global scope, never in a page or in Node.js tests.
if ('WorkerGlobalScope' in globalThis) {
  attachScreeningWorker(globalThis as unknown as ScreeningWorkerScope);
}
