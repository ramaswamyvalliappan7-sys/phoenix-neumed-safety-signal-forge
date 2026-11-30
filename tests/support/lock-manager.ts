// Simulated Web Locks lock managers for the WriterCoordinator tests (task 8.3).
//
// createSimulatedLockManager models one browser profile: every coordinator given the same
// manager is a tab of that profile. It implements exclusive locks with "if available"
// semantics the way the Web Locks API defines them: the callback runs asynchronously, gets
// null when the lock is held, and the lock is held until the callback's returned promise
// settles. Requests without ifAvailable are refused, because task 8.3 must never wait.
// createManualLockManager lets a test decide when and how a single request is answered.
import type {
  GrantedLock,
  WriterLockManager,
  WriterLockOptions,
} from '../../src/coordination/index.ts';
export interface RecordedRequest {
  name: string;
  options: WriterLockOptions;
}
export interface SimulatedLockManager extends WriterLockManager {
  readonly requests: RecordedRequest[];
  isHeld(name: string): boolean;
  /** Ends a held lock from outside (as when a browser ends it); its request rejects. */
  endHeldLock(name: string): void;
}
export function createSimulatedLockManager(): SimulatedLockManager {
  const held = new Map<string, (error: Error) => void>();
  const waiting = new Map<string, Array<() => void>>();
  const requests: RecordedRequest[] = [];
  // Runs the holder of the lock; when it ends, the next queued request is granted.
  async function hold(name: string, callback: (lock: GrantedLock | null) => unknown) {
    let end: (error: Error) => void = () => undefined;
    const ended = new Promise<never>((_resolve, reject) => {
      end = reject;
    });
    held.set(name, end);
    try {
      const lock: GrantedLock = { name, mode: 'exclusive' };
      return await Promise.race([Promise.resolve(callback(lock)), ended]);
    } finally {
      held.delete(name);
      waiting.get(name)?.shift()?.();
    }
  }
  return {
    requests,
    isHeld: (name) => held.has(name),
    endHeldLock: (name) => {
      held.get(name)?.(new Error('The lock was ended by the simulated browser.'));
    },
    async request(name, options, callback) {
      requests.push({ name, options: { ...options } });
      if (options.mode !== 'exclusive') {
        throw new Error('This simulation supports only exclusive requests.');
      }
      await Promise.resolve();
      if (!held.has(name)) return hold(name, callback);
      if (options.ifAvailable === true) return callback(null);
      // Queued request (task 18.1): granted in order when the holder ends, or removed when
      // its abort signal fires (the browser then rejects it with an AbortError).
      return new Promise<unknown>((resolve, reject) => {
        const queue = waiting.get(name) ?? [];
        waiting.set(name, queue);
        const turn = (): void => {
          options.signal?.removeEventListener('abort', onAbort);
          hold(name, callback).then(resolve, reject);
        };
        const onAbort = (): void => {
          const at = queue.indexOf(turn);
          if (at >= 0) queue.splice(at, 1);
          reject(new DOMException('The lock request was aborted.', 'AbortError'));
        };
        if (options.signal?.aborted === true) return onAbort();
        queue.push(turn);
        options.signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
  };
}
export interface ManualLockManager extends WriterLockManager {
  readonly calls: number;
  /** Calls the pending callback with `lock` and returns what the callback returned. */
  answer(lock: GrantedLock | null): unknown;
  /** Settles the pending request: resolve (true) or reject (false). */
  finish(ok: boolean): void;
}
export function createManualLockManager(): ManualLockManager {
  let callback: ((lock: GrantedLock | null) => unknown) | null = null;
  let settle: ((ok: boolean) => void) | null = null;
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    request(_name, _options, cb) {
      calls += 1;
      callback = cb;
      return new Promise<unknown>((resolve, reject) => {
        settle = (ok) => {
          if (ok) resolve(undefined);
          else reject(new Error('The simulated lock request failed.'));
        };
      });
    },
    answer(lock) {
      if (callback === null) throw new Error('no pending request');
      return callback(lock);
    },
    finish(ok) {
      if (settle === null) throw new Error('no pending request');
      settle(ok);
    },
  };
}
/** Lets every queued promise callback run (a few macrotask-free turns). */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}
