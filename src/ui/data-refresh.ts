// DataRefresh: the interface-side record of "the stored data changed in another tab"
// (task 18.1; ADS-20.3, ADS-20.6). It holds a view version that the app shell uses as a React
// key (a new version remounts the pages, which then read the Local_Store again), a pending
// flag for a change that has been seen but not yet applied, and the one-line text of a
// screening run in another tab. It never stores case data and grants no write access.
export interface DataRefresh {
  /** Changes whenever the pending flag, the version, or the screening text changes. */
  snapshot(): string;
  subscribe(listener: () => void): () => void;
  /** A change in another tab was seen; the views are not reloaded yet. */
  markChanged(): void;
  /** Records that a pending change is held back because unsaved text would be lost. */
  holdBack(kept: boolean): void;
  /** Reloads the views now (new version) and clears the pending and kept flags. */
  apply(): void;
  /** Text about a screening run in another tab, or null to clear it. */
  setScreening(text: string | null): void;
}

export interface DataRefreshState {
  version: number;
  pending: boolean;
  kept: boolean;
  screening: string;
}

export function parseDataRefreshSnapshot(snapshot: string): DataRefreshState {
  const [version = '0', pending = '0', kept = '0', ...rest] = snapshot.split('|');
  return {
    version: Number(version),
    pending: pending === '1',
    kept: kept === '1',
    screening: rest.join('|'),
  };
}

export function createDataRefresh(): DataRefresh {
  let version = 0;
  let pending = false;
  let kept = false;
  let screening = '';
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return Object.freeze({
    snapshot: () => `${version}|${pending ? 1 : 0}|${kept ? 1 : 0}|${screening}`,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    markChanged: () => {
      if (pending) return;
      pending = true;
      changed();
    },
    holdBack: (value: boolean) => {
      if (kept === value) return;
      kept = value;
      changed();
    },
    apply: () => {
      version += 1;
      pending = false;
      kept = false;
      changed();
    },
    setScreening: (text: string | null) => {
      const next = text ?? '';
      if (next === screening) return;
      screening = next;
      changed();
    },
  } satisfies DataRefresh);
}

/**
 * True when a text area in the page content holds text that has not been saved (a review
 * rationale or a comment being written). Reloading the views would remove that text, so the
 * interface asks first (ADS-20.10).
 */
export function hasUnsavedText(root: ParentNode = document): boolean {
  for (const field of root.querySelectorAll('main textarea')) {
    if ((field as HTMLTextAreaElement).value.trim() !== '') return true;
  }
  return false;
}
