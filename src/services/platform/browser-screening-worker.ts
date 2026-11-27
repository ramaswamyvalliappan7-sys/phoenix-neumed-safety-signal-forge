// Browser adapter that starts the screening Web Worker (task 9.2; design 5.10).
//
// The worker is a module worker bundled by Vite from src/workers/screening.worker.ts. An
// `error` or `messageerror` event is reported to the ScreeningService, which then fails
// the run without saving anything. Event details are not kept: they could include text.
import type { ScreeningWorkerPort } from '../screening-service.ts';

export function createBrowserScreeningWorker(): ScreeningWorkerPort {
  const worker = new Worker(new URL('../../workers/screening.worker.ts', import.meta.url), {
    type: 'module',
  });
  return {
    postMessage: (message) => {
      worker.postMessage(message);
    },
    onMessage: (listener) => {
      worker.addEventListener('message', (event: MessageEvent<unknown>) => {
        listener(event.data);
      });
    },
    onError: (listener) => {
      worker.addEventListener('error', (event) => {
        event.preventDefault();
        listener();
      });
      worker.addEventListener('messageerror', () => {
        listener();
      });
    },
    terminate: () => {
      worker.terminate();
    },
  };
}
