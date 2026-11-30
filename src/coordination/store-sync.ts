// StoreSync: learns that another tab changed the Local_Store and asks the interface to
// reload (design 8.1; task 18.1; ADS-20.3).
//
// A BroadcastChannel message is only a hint. Its revision number is never trusted and never
// changes this tab's role: every hint (and every poll) triggers a read of the real
// Store_Revision from IndexedDB, and views are refreshed only when that revision is higher
// than the last revision this tab knows. Malformed, duplicate, stale, or forged messages
// therefore cause at most one harmless read. A Writer_Tab never refreshes for revisions it
// wrote itself (noteCommitted).
//
// Without BroadcastChannel the same check runs when the window gains focus and every 10
// seconds. Checks never overlap; a hint that arrives during a check runs one more check.
import type { StoreChannel } from './store-channel.ts';

export const POLL_INTERVAL_MS = 10_000;

export interface FocusTargetLike {
  addEventListener(type: 'focus', listener: () => void): void;
  removeEventListener(type: 'focus', listener: () => void): void;
}

export interface StoreSyncOptions {
  /** null when BroadcastChannel is unavailable: the tab then polls. */
  channel: StoreChannel | null;
  /** Reads the real Store_Revision from IndexedDB; rejects when it cannot be read. */
  readRevision: () => Promise<number>;
  /** True while this tab is the confirmed Writer_Tab. */
  isWriter: () => boolean;
  /** Called when the stored data changed in another tab. */
  onChanged: (revision: number) => void;
  focusTarget?: FocusTargetLike | null;
}

export interface StoreSync {
  start(): void;
  /** Runs one check now. Never rejects. */
  check(): Promise<void>;
  /** Reads the real Store_Revision and records it as known. Rejects when it cannot be read. */
  reload(): Promise<number>;
  /** Records a revision committed by this tab, so that it is not reported as remote. */
  noteCommitted(revision: number): void;
  knownRevision(): number | null;
  /** Removes every listener and timer and closes the channel. Safe to call twice. */
  dispose(): void;
}

export function createStoreSync(options: StoreSyncOptions): StoreSync {
  let known: number | null = null;
  let disposed = false;
  let started = false;
  let inFlight: Promise<void> | null = null;
  let again = false;
  const cleanups: Array<() => void> = [];

  const run = async (): Promise<void> => {
    try {
      const actual = await options.readRevision();
      if (disposed || !Number.isSafeInteger(actual) || actual < 0) return;
      if (known === null) {
        known = actual;
        return;
      }
      if (actual <= known) return;
      known = actual;
      if (!options.isWriter()) options.onChanged(actual);
    } catch {
      // The store could not be read: nothing is refreshed and nothing is granted.
    }
  };

  const check = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (inFlight !== null) {
      again = true;
      return inFlight;
    }
    const attempt = run().finally(() => {
      inFlight = null;
      if (again && !disposed) {
        again = false;
        void check();
      }
    });
    inFlight = attempt;
    return attempt;
  };

  return Object.freeze({
    start: () => {
      if (started || disposed) return;
      started = true;
      void check();
      const { channel } = options;
      if (channel !== null) {
        cleanups.push(channel.onCommit(() => void check()));
        cleanups.push(
          channel.onScreeningProgress((state) => {
            if (state === 'ended') void check();
          }),
        );
        return;
      }
      const onFocus = (): void => void check();
      const target = options.focusTarget ?? null;
      if (target !== null) {
        target.addEventListener('focus', onFocus);
        cleanups.push(() => target.removeEventListener('focus', onFocus));
      }
      const timer = setInterval(() => void check(), POLL_INTERVAL_MS);
      cleanups.push(() => clearInterval(timer));
    },
    check,
    reload: async () => {
      const actual = await options.readRevision();
      if (!Number.isSafeInteger(actual) || actual < 0) {
        throw new Error('The stored revision could not be read.');
      }
      known = actual;
      return actual;
    },
    noteCommitted: (revision) => {
      if (Number.isSafeInteger(revision) && (known === null || revision > known)) known = revision;
    },
    knownRevision: () => known,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const cleanup of cleanups.splice(0)) cleanup();
      options.channel?.close();
    },
  } satisfies StoreSync);
}
