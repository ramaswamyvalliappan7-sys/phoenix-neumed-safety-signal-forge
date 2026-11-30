// @vitest-environment node
// Task 18.1: StoreSync. A commit message is only a hint: the real Store_Revision is read
// before any view is refreshed, and polling replaces the channel when BroadcastChannel is
// unavailable (design 8.1; ADS-20.3). Time is simulated with fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  POLL_INTERVAL_MS,
  createStoreChannel,
  createStoreSync,
  type FocusTargetLike,
} from '../../../src/coordination/index.ts';
import { createBroadcastHub } from '../../support/broadcast.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function revisionSource(initial: number) {
  const state = { revision: initial, reads: 0, concurrent: 0, maxConcurrent: 0, failing: false };
  const readRevision = async (): Promise<number> => {
    state.reads += 1;
    state.concurrent += 1;
    state.maxConcurrent = Math.max(state.maxConcurrent, state.concurrent);
    await Promise.resolve();
    state.concurrent -= 1;
    if (state.failing) throw new Error('IndexedDB could not be read');
    return state.revision;
  };
  return { state, readRevision };
}

function focusTarget() {
  const listeners = new Set<() => void>();
  const target: FocusTargetLike = {
    addEventListener: (_t, l) => listeners.add(l),
    removeEventListener: (_t, l) => listeners.delete(l),
  };
  return { target, listeners, focus: () => [...listeners].forEach((l) => l()) };
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function twoTabs(initial = 0, isWriter = false) {
  const hub = createBroadcastHub();
  const writerChannel = createStoreChannel(() => hub.open());
  const readerChannel = createStoreChannel(() => hub.open());
  const source = revisionSource(initial);
  const changed = vi.fn();
  const sync = createStoreSync({
    channel: readerChannel,
    readRevision: source.readRevision,
    isWriter: () => isWriter,
    onChanged: changed,
  });
  sync.start();
  return { hub, writerChannel, sync, source, changed };
}

describe('commit hints verify the real Store_Revision first', () => {
  it('refreshes only after reading a higher revision from the store', async () => {
    const { writerChannel, source, changed } = twoTabs(0);
    await settle();
    expect(source.state.reads).toBe(1);
    source.state.revision = 1;
    writerChannel?.postCommit(1, 'import');
    await settle();
    expect(source.state.reads).toBe(2);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(1);
  });

  it('a forged huge revision changes nothing when the store did not change', async () => {
    const { hub, source, changed } = twoTabs(5);
    await settle();
    hub.inject({ type: 'commit', revision: 999999, kind: 'import' });
    await settle();
    expect(source.state.reads).toBe(2);
    expect(changed).not.toHaveBeenCalled();
  });

  it('malformed messages cause no store read and no refresh', async () => {
    const { hub, source, changed } = twoTabs(0);
    await settle();
    hub.inject(null);
    hub.inject({ type: 'commit', revision: -1, kind: 'import' });
    hub.inject({ type: 'commit', revision: 1, kind: 'import', secret: 'x' });
    hub.inject('x');
    await settle();
    expect(source.state.reads).toBe(1);
    expect(changed).not.toHaveBeenCalled();
  });

  it('duplicate hints refresh once; stale hints (older revision) refresh nothing', async () => {
    const { hub, writerChannel, source, changed } = twoTabs(0);
    await settle();
    source.state.revision = 2;
    writerChannel?.postCommit(2, 'import');
    writerChannel?.postCommit(2, 'import');
    await settle();
    expect(changed).toHaveBeenCalledTimes(1);
    hub.inject({ type: 'commit', revision: 1, kind: 'import' });
    await settle();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('a store that cannot be read refreshes nothing and does not throw', async () => {
    const { writerChannel, source, changed } = twoTabs(0);
    await settle();
    source.state.failing = true;
    source.state.revision = 3;
    writerChannel?.postCommit(3, 'import');
    await settle();
    expect(changed).not.toHaveBeenCalled();
    source.state.failing = false;
    writerChannel?.postCommit(3, 'import');
    await settle();
    expect(changed).toHaveBeenCalledWith(3);
  });

  it('overlapping hints never read the store at the same time', async () => {
    const { writerChannel, source } = twoTabs(0);
    await settle();
    source.state.revision = 1;
    for (let i = 0; i < 5; i += 1) writerChannel?.postCommit(1, 'import');
    await settle();
    expect(source.state.maxConcurrent).toBe(1);
  });

  it('the Writer_Tab does not refresh for revisions in the store, and noteCommitted records its own', async () => {
    const { writerChannel, sync, source, changed } = twoTabs(0, true);
    await settle();
    source.state.revision = 1;
    writerChannel?.postCommit(1, 'import');
    await settle();
    expect(changed).not.toHaveBeenCalled();
    sync.noteCommitted(7);
    expect(sync.knownRevision()).toBe(7);
  });

  it('a valid message never changes any role (StoreSync has no access to the role)', async () => {
    const { writerChannel, source } = twoTabs(0);
    await settle();
    source.state.revision = 1;
    writerChannel?.postCommit(1, 'import');
    await settle();
    expect(
      Object.keys(
        createStoreSync({
          channel: null,
          readRevision: source.readRevision,
          isWriter: () => false,
          onChanged: () => undefined,
        }),
      ).sort(),
    ).toEqual(['check', 'dispose', 'knownRevision', 'noteCommitted', 'reload', 'start']);
  });
});

describe('polling fallback without BroadcastChannel', () => {
  it('checks every 10 seconds and on focus, and refreshes when the revision rose', async () => {
    const source = revisionSource(0);
    const changed = vi.fn();
    const focus = focusTarget();
    const sync = createStoreSync({
      channel: null,
      readRevision: source.readRevision,
      isWriter: () => false,
      onChanged: changed,
      focusTarget: focus.target,
    });
    sync.start();
    await settle();
    expect(source.state.reads).toBe(1);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1);
    expect(source.state.reads).toBe(1);
    source.state.revision = 1;
    await vi.advanceTimersByTimeAsync(1);
    expect(source.state.reads).toBe(2);
    expect(changed).toHaveBeenCalledWith(1);
    source.state.revision = 2;
    focus.focus();
    await settle();
    expect(changed).toHaveBeenLastCalledWith(2);
    expect(POLL_INTERVAL_MS).toBe(10_000);
    sync.dispose();
  });

  it('does not poll when a channel is available', async () => {
    const { source, sync } = twoTabs(0);
    await settle();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(source.state.reads).toBe(1);
    sync.dispose();
  });
});

describe('cleanup', () => {
  it('dispose stops the timer, removes the focus listener, and ignores later checks', async () => {
    const source = revisionSource(0);
    const focus = focusTarget();
    const sync = createStoreSync({
      channel: null,
      readRevision: source.readRevision,
      isWriter: () => false,
      onChanged: () => undefined,
      focusTarget: focus.target,
    });
    sync.start();
    await settle();
    expect(focus.listeners.size).toBe(1);
    sync.dispose();
    sync.dispose();
    expect(focus.listeners.size).toBe(0);
    const reads = source.state.reads;
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    await sync.check();
    expect(source.state.reads).toBe(reads);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('dispose unsubscribes from the channel and closes it', async () => {
    const hub = createBroadcastHub();
    const raw = hub.open();
    const source = revisionSource(0);
    const sync = createStoreSync({
      channel: createStoreChannel(() => raw),
      readRevision: source.readRevision,
      isWriter: () => false,
      onChanged: () => undefined,
    });
    sync.start();
    await settle();
    expect(raw.listenerCount()).toBe(2);
    sync.dispose();
    expect(raw.listenerCount()).toBe(0);
    expect(raw.closed).toBe(true);
  });

  it('start is idempotent', async () => {
    const hub = createBroadcastHub();
    const raw = hub.open();
    const source = revisionSource(0);
    const sync = createStoreSync({
      channel: createStoreChannel(() => raw),
      readRevision: source.readRevision,
      isWriter: () => false,
      onChanged: () => undefined,
    });
    sync.start();
    sync.start();
    await settle();
    expect(raw.listenerCount()).toBe(2);
    sync.dispose();
  });
});

describe('reload', () => {
  it('reads the real revision and records it; rejects when the store cannot be read', async () => {
    const source = revisionSource(4);
    const sync = createStoreSync({
      channel: null,
      readRevision: source.readRevision,
      isWriter: () => false,
      onChanged: () => undefined,
    });
    expect(await sync.reload()).toBe(4);
    expect(sync.knownRevision()).toBe(4);
    source.state.failing = true;
    await expect(sync.reload()).rejects.toThrow();
    expect(sync.knownRevision()).toBe(4);
  });
});
