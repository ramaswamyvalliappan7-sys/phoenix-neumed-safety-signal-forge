// StoreChannel: cross-tab notifications over the BroadcastChannel `pnssf-store`
// (design 8.1; task 18.1; ADS-20.3).
//
// Privacy. A message carries only a revision number and a write kind (commit), or a state
// word and two whole numbers (screening progress). It never carries case data, identifiers,
// file names, text, or comments. Incoming messages are untrusted hints: anything that does
// not match one of the shapes below exactly is ignored, and a valid message never changes
// a tab's role (see store-sync.ts, which verifies the real Store_Revision).
//
// BroadcastChannel never delivers a message to the tab that sent it. Without
// BroadcastChannel, createStoreChannel returns null and tabs use revision polling.
import type { WriteKind } from '../core/types.ts';

/** The BroadcastChannel name (design 8.1). */
export const STORE_CHANNEL_NAME = 'pnssf-store';

const WRITE_KINDS: readonly string[] = [
  'import',
  'import-report',
  'validation-run',
  'screening-run',
  'review-disposition',
  'reviewer-comment',
  'backup-restore',
  'backup-replace',
];

export type ScreeningProgressState = 'running' | 'ended';

export type StoreMessage =
  | { type: 'commit'; revision: number; kind: WriteKind }
  | {
      type: 'screening-progress';
      state: ScreeningProgressState;
      evaluated: number;
      expected: number;
    };

/** The part of the browser's BroadcastChannel that the StoreChannel needs. */
export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  close(): void;
}

export interface StoreChannel {
  postCommit(revision: number, kind: WriteKind): void;
  postScreeningProgress(state: ScreeningProgressState, evaluated: number, expected: number): void;
  onCommit(callback: (revision: number, kind: WriteKind) => void): () => void;
  onScreeningProgress(
    callback: (state: ScreeningProgressState, evaluated: number, expected: number) => void,
  ): () => void;
  close(): void;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Returns the message when it has exactly one of the allowed shapes, otherwise null. */
export function parseStoreMessage(data: unknown): StoreMessage | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const m = data as Record<string, unknown>;
  const keys = Object.keys(m).sort().join(',');
  if (m.type === 'commit') {
    if (keys !== 'kind,revision,type') return null;
    if (!isCount(m.revision) || typeof m.kind !== 'string' || !WRITE_KINDS.includes(m.kind)) {
      return null;
    }
    return { type: 'commit', revision: m.revision, kind: m.kind as WriteKind };
  }
  if (m.type === 'screening-progress') {
    if (keys !== 'evaluated,expected,state,type') return null;
    if (m.state !== 'running' && m.state !== 'ended') return null;
    if (!isCount(m.evaluated) || !isCount(m.expected)) return null;
    return {
      type: 'screening-progress',
      state: m.state,
      evaluated: m.evaluated,
      expected: m.expected,
    };
  }
  return null;
}

/** The browser's BroadcastChannel for `pnssf-store`, or null when it is not available. */
export function openBrowserBroadcastChannel(): BroadcastChannelLike | null {
  try {
    if (typeof BroadcastChannel !== 'function') return null;
    return new BroadcastChannel(STORE_CHANNEL_NAME) as unknown as BroadcastChannelLike;
  } catch {
    return null;
  }
}

/** Wraps a channel; returns null when no channel is available. */
export function createStoreChannel(
  open: () => BroadcastChannelLike | null = openBrowserBroadcastChannel,
): StoreChannel | null {
  let channel: BroadcastChannelLike | null;
  try {
    channel = open();
  } catch {
    channel = null;
  }
  if (channel === null) return null;
  const live = channel;
  const post = (message: StoreMessage): void => {
    try {
      live.postMessage(message);
    } catch {
      // A failed notification never affects a committed write; other tabs poll or reload.
    }
  };
  const subscribe = (handle: (message: StoreMessage) => void): (() => void) => {
    const listener = (event: { data: unknown }): void => {
      const message = parseStoreMessage(event.data);
      if (message === null) return;
      try {
        handle(message);
      } catch {
        // A failing listener must not affect other listeners.
      }
    };
    live.addEventListener('message', listener);
    return () => live.removeEventListener('message', listener);
  };
  const result: StoreChannel = {
    postCommit: (revision, kind) => post({ type: 'commit', revision, kind }),
    postScreeningProgress: (state, evaluated, expected) =>
      post({ type: 'screening-progress', state, evaluated, expected }),
    onCommit: (callback) =>
      subscribe((m) => {
        if (m.type === 'commit') callback(m.revision, m.kind);
      }),
    onScreeningProgress: (callback) =>
      subscribe((m) => {
        if (m.type === 'screening-progress') callback(m.state, m.evaluated, m.expected);
      }),
    close: () => {
      try {
        live.close();
      } catch {
        // Closing twice is harmless.
      }
    },
  };
  return Object.freeze(result);
}
