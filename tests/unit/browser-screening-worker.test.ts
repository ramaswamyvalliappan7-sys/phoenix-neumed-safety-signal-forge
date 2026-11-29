// Task 14.1: the browser adapter of the screening Web Worker reports both `error` and
// `messageerror` events to the ScreeningService, and keeps no event details (design 5.10).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserScreeningWorker } from '../../src/services/platform/browser-screening-worker.ts';

class FakeWorker {
  static last: FakeWorker | undefined;
  readonly listeners = new Map<string, ((event: Event) => void)[]>();
  readonly posted: unknown[] = [];
  terminated = 0;
  constructor() {
    FakeWorker.last = this;
  }
  addEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  postMessage(message: unknown) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated += 1;
  }
  dispatch(type: string, event: Event) {
    for (const l of this.listeners.get(type) ?? []) l(event);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('browser screening worker adapter (task 14.1)', () => {
  it('reports error and messageerror events, prevents the default error report, and forwards cancel', () => {
    vi.stubGlobal('Worker', FakeWorker);
    const port = createBrowserScreeningWorker();
    const worker = FakeWorker.last as FakeWorker;
    const errors: number[] = [];
    port.onError(() => errors.push(1));
    const error = new Event('error', { cancelable: true });
    worker.dispatch('error', error);
    expect(error.defaultPrevented).toBe(true);
    worker.dispatch('messageerror', new Event('messageerror'));
    expect(errors).toHaveLength(2);
    port.postMessage({ kind: 'cancel' });
    expect(worker.posted).toEqual([{ kind: 'cancel' }]);
    port.terminate();
    expect(worker.terminated).toBe(1);
  });
});
