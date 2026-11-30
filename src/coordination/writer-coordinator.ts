// WriterCoordinator, basic version (design 8.1; task 8.3; ADS-20.1, ADS-20.2, ADS-20.4,
// ADS-20.15).
//
// On start-up the tab requests the exclusive Web Lock `pnssf-writer` in "if available"
// mode. The tab that receives the lock is the Writer_Tab. Every other tab, and every tab
// where the Web Locks API is missing, the request fails, or IndexedDB is unavailable, is a
// Read_Only_Tab. runWrite (src/storage/run-write.ts) reads role() and readOnlyReason() and
// refuses to run unless this tab is confirmed as the Writer_Tab.
//
// Holding the lock. The Web Locks API releases a lock when the callback's returned promise
// settles. The callback therefore returns an internal promise that stays pending for as
// long as this tab reports 'writer'; stop() resolves it, and only then does the browser
// release the lock. The tab reports 'writer' only between the moment the callback received
// a confirmed exclusive lock and the moment stop() is called or the lock request ends.
// If the request ends while this tab still believes it is the writer (for example, the
// browser ended the lock), the tab becomes read-only at once.
//
// Fail closed. Before start(), while the request is pending, after stop(), and on every
// error, the tab is read-only with a non-null reason. 'lock-request-failed' covers every
// case in which the lock is not, or no longer, confirmed: not yet requested, still pending,
// released by stop(), ended unexpectedly, or a request that threw or rejected. No function
// can make the tab a writer without a lock granted by the lock manager.
//
// Queue and handover (task 18.1; ADS-20.6). When the "if available" request finds the lock
// held, the tab stays read-only (reason 'lock-held-elsewhere') and places one queued request
// for the same lock. When the browser grants it, the tab holds the lock but is NOT the
// Writer_Tab: phase 'offered', role 'read-only', so runWrite refuses every write. Only
// acceptWriterRole() makes it the writer, and only after reloadData() has succeeded; if the
// reload fails the tab stays read-only and keeps the offer. declineWriterRole() releases the
// lock so the next queued tab is offered it; a declining tab does not queue again (it would
// be offered the lock again at once), so it stays read-only until it is reloaded.
// notifyCommitted/onRemoteCommit delegate to the optional StoreChannel and carry only a
// revision number and a write kind.
//
// A stopped coordinator cannot be started again; a new coordinator (a reloaded tab) must
// request the lock.
//
// Limits. Web Locks coordinate only the tabs of one browser profile on one device. The
// Store_Revision check in runWrite is an additional data-integrity safeguard and never
// grants permission to write.
import type { ReadOnlyReason, TabRole, WriteKind } from '../core/types.ts';
import type { WriterRole } from '../storage/run-write.ts';
import { copy } from '../ui/copy.ts';
import type { StoreChannel } from './store-channel.ts';
/** The name of the exclusive Writer_Lock (design 8.1). */
export const WRITER_LOCK_NAME = 'pnssf-writer';
/** The fields of a granted Web Lock (the browser's Lock object) that the coordinator checks. */
export interface GrantedLock {
  readonly name: string;
  readonly mode: string;
}
/**
 * The only lock options the coordinator uses: exclusive without waiting (`ifAvailable`), or
 * queued with an abort signal that stop() uses to leave the queue.
 */
export interface WriterLockOptions {
  mode: 'exclusive';
  ifAvailable?: true;
  signal?: AbortSignal;
}
/** The part of the browser's LockManager (navigator.locks) that the coordinator needs. */
export interface WriterLockManager {
  request(
    name: string,
    options: WriterLockOptions,
    callback: (lock: GrantedLock | null) => unknown,
  ): Promise<unknown>;
}
/**
 * Lifecycle of the coordinator. Only 'writer' allows writes.
 * - 'not-started': start() has not been called.
 * - 'requesting': the lock request is pending.
 * - 'writer': this tab holds the confirmed exclusive lock and may write.
 * - 'offered': the lock was handed to this tab from the queue and awaits the user's
 *   acceptance (task 18.1). The tab is read-only until acceptWriterRole() succeeds.
 * - 'read-only': the lock was not obtained, was declined, or it ended.
 * - 'stopped': stop() was called; any held lock has been released.
 */
export type CoordinatorPhase =
  'not-started' | 'requesting' | 'writer' | 'offered' | 'read-only' | 'stopped';
/** The role reported when start-up finished (or stop() ended a pending start-up). */
export interface StartOutcome {
  role: TabRole;
  reason: ReadOnlyReason | null;
}
export interface WriterCoordinator extends WriterRole {
  role(): TabRole;
  /** null only while this tab is the Writer_Tab. */
  readOnlyReason(): ReadOnlyReason | null;
  phase(): CoordinatorPhase;
  /**
   * Requests the lock once. Resolves as soon as the lock manager has answered; it does not
   * wait for the lock to be released. Repeated calls return the same promise.
   */
  start(): Promise<StartOutcome>;
  /** Makes the tab read-only at once and releases the lock if held. Safe to call repeatedly. */
  stop(): void;
  /**
   * Calls `listener` with the current role after every change of phase, role, or read-only
   * reason (design 8.1, onRoleChange; used by the status bar, task 11.1). Returns a function
   * that removes the listener. Listeners only observe: they cannot grant or change the role,
   * and an error thrown by a listener is ignored so that it cannot affect the lock.
   */
  onRoleChange(listener: (role: TabRole) => void): () => void;
  /** True while the lock was passed to this tab and awaits the user's acceptance. */
  offerAvailable(): boolean;
  /**
   * Reloads the stored data, then makes this tab the Writer_Tab. Rejects, leaving the tab
   * read-only (offer still open), when no offer is open, the reload fails, or the lock was
   * lost, declined, or stopped meanwhile.
   */
  acceptWriterRole(): Promise<void>;
  /** Releases the offered lock so that the next queued tab receives the offer. */
  declineWriterRole(): void;
  /** Tells the other tabs that a Write_Operation committed (revision and kind only). */
  notifyCommitted(revision: number, kind: WriteKind): void;
  /** Calls `callback` for each commit announced by another tab. Returns an unsubscribe. */
  onRemoteCommit(callback: (revision: number, kind: WriteKind) => void): () => void;
}
export interface WriterCoordinatorOptions {
  /** The lock manager, normally browserWriterLockManager(); null or undefined when missing. */
  locks: WriterLockManager | null | undefined;
  /** false when IndexedDB is unavailable; the lock is then not requested. */
  indexedDbAvailable?: boolean;
  /**
   * Reloads the stored data of every view. acceptWriterRole() calls it before the tab may
   * write; it must reject when the data cannot be read. Without it a handover cannot be
   * accepted (fail closed).
   */
  reloadData?: () => Promise<void>;
  /** The cross-tab channel for commit notifications; optional. */
  channel?: StoreChannel | null;
}
/**
 * Returns navigator.locks when it exists and has a request function, otherwise null.
 * Presence alone grants nothing: only a lock granted by request() makes a Writer_Tab.
 */
export function browserWriterLockManager(): WriterLockManager | null {
  try {
    const nav: unknown = globalThis.navigator;
    if (typeof nav !== 'object' || nav === null) return null;
    const locks: unknown = (nav as { locks?: unknown }).locks;
    if (typeof locks !== 'object' || locks === null) return null;
    if (typeof (locks as { request?: unknown }).request !== 'function') return null;
    return locks as WriterLockManager;
  } catch {
    return null;
  }
}
type RequestFn = WriterLockManager['request'];
/** The lock manager's request function, or null when it is missing or cannot be read. */
function requestFunction(locks: WriterLockManager | null | undefined): RequestFn | null {
  try {
    if (typeof locks !== 'object' || locks === null) return null;
    const request: unknown = locks.request;
    if (typeof request !== 'function') return null;
    return (name, options, callback) => (request as RequestFn).call(locks, name, options, callback);
  } catch {
    return null;
  }
}
/** A granted lock counts only if it is the exclusive pnssf-writer lock. */
function isWriterLock(lock: unknown): boolean {
  if (typeof lock !== 'object' || lock === null) return false;
  try {
    const { name, mode } = lock as { name?: unknown; mode?: unknown };
    return name === WRITER_LOCK_NAME && mode === 'exclusive';
  } catch {
    return false;
  }
}
export function createWriterCoordinator(options: WriterCoordinatorOptions): WriterCoordinator {
  let phase: CoordinatorPhase = 'not-started';
  let reason: ReadOnlyReason = 'lock-request-failed';
  let releaseLock: (() => void) | null = null;
  let finishStartup: (() => void) | null = null;
  let startup: Promise<StartOutcome> | null = null;
  let queued = false;
  let abortQueued: (() => void) | null = null;
  let accepting: Promise<void> | null = null;
  const listeners = new Set<(role: TabRole) => void>();
  let notifiedState = `${phase}|${reason}`;
  // Tells the listeners about a change of phase or reason; repeated states are not reported.
  const notify = (): void => {
    const state = `${phase}|${reason}`;
    if (state === notifiedState) return;
    notifiedState = state;
    const role: TabRole = phase === 'writer' ? 'writer' : 'read-only';
    for (const listener of [...listeners]) {
      try {
        listener(role);
      } catch {
        // A failing listener must not affect the lock or the other listeners.
      }
    }
  };
  const outcome = (): StartOutcome =>
    phase === 'writer' ? { role: 'writer', reason: null } : { role: 'read-only', reason };
  const toReadOnly = (why: ReadOnlyReason): void => {
    if (phase === 'stopped') return;
    phase = 'read-only';
    reason = why;
    notify();
  };
  // Places the one queued request for the lock (ADS-20.6). The tab stays read-only until the
  // browser grants it, and then only 'offered': the user must accept before any write.
  function queueForHandover(request: RequestFn): void {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const finished = (): void => {
      queued = false;
      abortQueued = null;
      // The request ended: an offered or held lock no longer exists.
      if (phase === 'offered' || phase === 'writer') {
        releaseLock = null;
        toReadOnly('lock-request-failed');
      }
    };
    const granted = (lock: GrantedLock | null): unknown => {
      // Stopped or no longer waiting: return at once so that the lock is released.
      if (!queued || phase !== 'read-only' || !isWriterLock(lock)) return undefined;
      const held = new Promise<void>((resolveHeld) => {
        releaseLock = resolveHeld;
      });
      phase = 'offered';
      reason = 'lock-request-failed';
      notify();
      return held;
    };
    let pending: unknown;
    try {
      queued = true;
      abortQueued = () => controller?.abort();
      const lockOptions: WriterLockOptions =
        controller === null
          ? { mode: 'exclusive' }
          : { mode: 'exclusive', signal: controller.signal };
      pending = request(WRITER_LOCK_NAME, lockOptions, granted);
    } catch {
      // The tab stays read-only without a queued request; reloading it asks again.
      queued = false;
      abortQueued = null;
      return;
    }
    Promise.resolve(pending).then(finished, finished);
  }
  function acquire(): Promise<StartOutcome> {
    if (options.indexedDbAvailable === false) {
      toReadOnly('no-indexeddb');
      return Promise.resolve(outcome());
    }
    const request = requestFunction(options.locks);
    if (request === null) {
      toReadOnly('no-web-locks');
      return Promise.resolve(outcome());
    }
    phase = 'requesting';
    notify();
    return new Promise<StartOutcome>((resolveStartup) => {
      let reported = false;
      const report = (): void => {
        if (reported) return;
        reported = true;
        finishStartup = null;
        resolveStartup(outcome());
      };
      finishStartup = report;
      const granted = (lock: GrantedLock | null): unknown => {
        // Stopped meanwhile, or called a second time: return at once so any lock is released.
        if (phase !== 'requesting') {
          report();
          return undefined;
        }
        if (lock === null) {
          toReadOnly('lock-held-elsewhere');
          queueForHandover(request);
          report();
          return undefined;
        }
        if (!isWriterLock(lock)) {
          toReadOnly('lock-request-failed');
          report();
          return undefined;
        }
        // Pending until stop(); it never rejects, so it cannot cause an unhandled rejection.
        const held = new Promise<void>((resolveHeld) => {
          releaseLock = resolveHeld;
        });
        phase = 'writer';
        notify();
        report();
        return held;
      };
      // The request has finished, so this tab no longer holds the lock.
      const ended = (): void => {
        if (phase === 'writer' || phase === 'requesting') {
          releaseLock = null;
          toReadOnly('lock-request-failed');
        }
        report();
      };
      let pending: unknown;
      try {
        pending = request(WRITER_LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, granted);
      } catch {
        toReadOnly('lock-request-failed');
        report();
        return;
      }
      Promise.resolve(pending).then(ended, ended);
    });
  }
  const coordinator: WriterCoordinator = {
    role: () => (phase === 'writer' ? 'writer' : 'read-only'),
    readOnlyReason: () => (phase === 'writer' ? null : reason),
    phase: () => phase,
    start: () => {
      if (startup === null) {
        startup = phase === 'stopped' ? Promise.resolve(outcome()) : acquire();
      }
      return startup;
    },
    stop: () => {
      if (phase === 'stopped') return;
      if (phase !== 'read-only') reason = 'lock-request-failed';
      phase = 'stopped';
      const leaveQueue = abortQueued;
      abortQueued = null;
      queued = false;
      if (leaveQueue !== null) leaveQueue();
      const release = releaseLock;
      releaseLock = null;
      if (release !== null) release();
      const finish = finishStartup;
      if (finish !== null) finish();
      notify();
    },
    onRoleChange: (listener) => {
      const entry = (role: TabRole): void => listener(role);
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    offerAvailable: () => phase === 'offered',
    acceptWriterRole: () => {
      if (phase !== 'offered') {
        return Promise.reject(new Error('No offer to enable editing is open in this tab.'));
      }
      if (accepting !== null) return accepting;
      const reload = options.reloadData;
      const attempt = (async (): Promise<void> => {
        if (typeof reload !== 'function') {
          throw new Error('The stored data cannot be reloaded, so editing is not enabled.');
        }
        await reload();
        // Declined, stopped, or lost during the reload: the tab must not become writable.
        if (phase !== 'offered') {
          throw new Error('The offer to enable editing ended before the data was reloaded.');
        }
        phase = 'writer';
        notify();
      })();
      const guarded = attempt.finally(() => {
        accepting = null;
      });
      accepting = guarded;
      return guarded;
    },
    declineWriterRole: () => {
      if (phase !== 'offered') return;
      phase = 'read-only';
      reason = 'lock-request-failed';
      const release = releaseLock;
      releaseLock = null;
      if (release !== null) release();
      notify();
    },
    notifyCommitted: (revision, kind) => {
      try {
        options.channel?.postCommit(revision, kind);
      } catch {
        // A failed notification never affects a committed write.
      }
    },
    onRemoteCommit: (callback) => options.channel?.onCommit(callback) ?? (() => undefined),
  };
  return Object.freeze(coordinator);
}
/** The read-only status text that a view shows for this tab. */
export interface ReadOnlyNotice {
  status: string;
  explanation: string;
}
/**
 * The "Read-only in this tab" notice, or null when this tab is confirmed as the
 * Writer_Tab. Fails closed: anything other than a confirmed writer gives the notice.
 */
export function readOnlyNotice(writer: WriterRole): ReadOnlyNotice | null {
  try {
    if (writer.role() === 'writer' && writer.readOnlyReason() === null) return null;
  } catch {
    // Treated as read-only below.
  }
  return { status: copy.readOnlyStatus, explanation: copy.readOnlyExplanation };
}
