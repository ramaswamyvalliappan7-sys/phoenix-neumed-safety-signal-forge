// Persistent-storage status and request (design 8.4; ADS-15.13, ADS-15.17; task 18.4).
//
// At start-up observe() only READS navigator.storage.persisted(); it never calls persist().
// The browser is asked to make storage persistent once per application session, and only
// after a Write_Operation has been confirmed as committed (runWrite calls onCommitted only
// after T2 completed, so a stale, refused, failed, cancelled, or aborted write never reaches
// noteCommitted). The first commit waits for the start-up check, so persisted() is read once
// and the two paths cannot race into duplicate requests or contradictory statuses. The answer
// is kept in memory only. Nothing is written to IndexedDB, no operation marker is added, and
// the Store_Revision is not touched.
//
// A persistent answer is a browser setting. It is never a guarantee that the data survives.

export type PersistenceStatus =
  'not-checked' | 'persistent' | 'not-persistent' | 'refused' | 'unavailable' | 'check-failed';

/** The part of navigator.storage that is used. Either method may be missing. */
export interface StorageManagerLike {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

export interface PersistenceMonitor {
  status(): PersistenceStatus;
  subscribe(listener: () => void): () => void;
  /** Start-up: reads persisted() only. Safe to call more than once. Never throws. */
  observe(): void;
  /** Call after a confirmed commit. Asks the browser at most once per session. Never throws. */
  noteCommitted(): void;
}

function browserStorage(): StorageManagerLike | null {
  try {
    return (globalThis.navigator?.storage as StorageManagerLike | undefined) ?? null;
  } catch {
    return null;
  }
}

/** True when the status calls for the "browser storage may be removed" warning. */
export function persistenceWarningNeeded(status: PersistenceStatus): boolean {
  return status !== 'not-checked' && status !== 'persistent';
}

export function createPersistenceMonitor(
  storage: StorageManagerLike | null = browserStorage(),
): PersistenceMonitor {
  let current: PersistenceStatus = storage === null ? 'unavailable' : 'not-checked';
  let observation: Promise<void> | null = null;
  let requested = false;
  const listeners = new Set<() => void>();
  const set = (next: PersistenceStatus): void => {
    if (next === current) return;
    current = next;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A failing listener must not affect the others.
      }
    }
  };

  const readPersisted = async (store: StorageManagerLike): Promise<void> => {
    try {
      if (typeof store.persisted === 'function') {
        set((await store.persisted()) === true ? 'persistent' : 'not-persistent');
      } else if (typeof store.persist !== 'function') {
        set('unavailable');
      }
    } catch {
      set('check-failed');
    }
  };

  const observe = (): Promise<void> => {
    if (storage === null) return Promise.resolve();
    observation ??= readPersisted(storage);
    return observation;
  };

  const request = async (store: StorageManagerLike): Promise<void> => {
    await observe();
    if (current === 'persistent') return;
    try {
      if (typeof store.persist !== 'function') {
        set('unavailable');
        return;
      }
      set((await store.persist()) === true ? 'persistent' : 'refused');
    } catch {
      set('check-failed');
    }
  };

  return Object.freeze({
    status: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    observe: () => {
      void observe();
    },
    noteCommitted: () => {
      if (requested || storage === null) return;
      requested = true;
      void request(storage);
    },
  } satisfies PersistenceMonitor);
}
